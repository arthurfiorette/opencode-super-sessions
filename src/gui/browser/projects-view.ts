import type { SessionInfo } from '@opencode/client';
import { ROW_IMAGES } from '../../host/gui.js';
import { activityTime } from '../../host/session-info.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { projectAvatar } from './avatar.js';
import type { ProjectEntry, SessionStatus } from './projects.js';
import { dot, relativeAge, rowFill, runningMark } from './row.js';

// The browser's Projects view: every machine's projects in one list, a project of another machine
// marked with its name, each with its running and waiting sessions under it as the session rows
// list their pull requests, and the selected project's preview.

/** The size of a row's counts and ages, the session rows' time. */
const META = 11;

/** What a project's row does on the user's input. */
interface ProjectRowActions {
  /** Scopes the browser to the project. */
  open(): void;
  hover(entered: boolean): void;
  /** Opens one of the project's sessions. */
  session(session: SessionInfo): void;
}

/** A project's machine after its folder: the server icon and the machine's name, muted. */
function machineMark(key: string, name: string): UiNode {
  return ui.row({ key, gap: 3, align: 'center', shrink: true, minW: 0, help: name }, [
    ui.icon('server', { size: 12, color: 'icon-weak' }),
    ui.text(name, { size: 12, color: 'text-muted', truncate: true, noWrap: true, shrink: true })
  ]);
}

/** The spinner of a running session, or the dot of one that waits or is unread. */
function statusMark(win: Win, key: string, status: SessionStatus): UiNode | null {
  if (status === 'running') return runningMark(win, key, 12);
  if (status === undefined) return null;
  return dot(key, win.t(status === 'waiting' ? 'browser.waiting' : 'browser.unread'));
}

/** How a session's line draws its title. */
interface LineLook {
  readonly size: number;
  readonly color: Color;
}

/** Under a project's row: the old rows' 11-point faint detail line. */
const ROW_LINE: LineLook = { size: 11, color: 'text-faint' };
/** In the project's preview: the old Work list's 13-point base text. */
const PREVIEW_LINE: LineLook = { size: 13, color: 'text-chrome' };

/**
 * A session's line under its project, or in the project's preview: its mark, the title, which
 * turns to the base text under the pointer, and the age.
 */
function sessionLine(
  win: Win,
  key: string,
  session: SessionInfo,
  status: SessionStatus,
  now: number,
  open: () => void,
  look: LineLook = ROW_LINE
): UiNode {
  const title = session.title || win.t('browser.untitled');
  return ui.row(
    {
      key,
      role: 'button',
      label: title,
      w: 'full',
      h: look.size + 5,
      gap: 8,
      align: 'center',
      cursor: 'pointer',
      hoverGroup: true,
      onPress: open
    },
    [
      statusMark(win, 'status', status),
      ui.text(title, {
        key: 'title',
        size: look.size,
        weight: look.size > 11 ? 440 : 400,
        color: look.color,
        hoverGroupColor: 'text-chrome',
        truncate: true,
        noWrap: true,
        shrink: true,
        grow: 1
      }),
      ui.text(relativeAge(win, activityTime(session), now), {
        key: 'age',
        size: META,
        tracking: 0.05,
        color: 'text-muted',
        tabular: true,
        noWrap: true
      })
    ]
  );
}

/** What {@link projectRow} draws. */
interface ProjectRowInput {
  readonly key: string;
  readonly project: ProjectEntry;
  readonly selected: boolean;
  readonly now: number;
  readonly actions: ProjectRowActions;
}

/**
 * A project: its avatar, name and folder, its machine, its active and running sessions at the
 * end, and its running and waiting sessions under it. A press scopes the browser to it; a press
 * on a session opens that session.
 */
export function projectRow(win: Win, view: View, input: ProjectRowInput): UiNode {
  const { project } = input;
  const active = win.t('browser.projects.active', { count: project.active });
  const head: UiNode[] = [
    projectAvatar('avatar', project.look, 16, ROW_IMAGES),
    ui.row({ key: 'text', gap: 6, align: 'center', grow: 1, shrink: true, minW: 0 }, [
      // The name keeps its width, up to a cap, and the folder gives way first. A text does not
      // hold its width in a row of its own, so a box around it does.
      ui.row({ key: 'name', maxW: 320, align: 'center', shrink: false }, [
        ui.text(project.look.name, {
          key: 'title',
          size: 13,
          weight: 440,
          tracking: -0.04,
          color: 'text-chrome',
          truncate: true,
          noWrap: true,
          shrink: true
        })
      ]),
      ui.text(project.place, {
        key: 'place',
        size: 13,
        weight: 440,
        tracking: -0.04,
        color: 'text-faint',
        truncate: true,
        noWrap: true,
        shrink: true,
        grow: 1,
        dir: 'ltr'
      }),
      project.machine === undefined ? null : machineMark('machine', project.machine)
    ]),
    ui.text(active, {
      key: 'active',
      size: META,
      tracking: 0.05,
      color: 'text-muted',
      noWrap: true
    })
  ];
  if (project.running > 0) {
    const running = win.t('browser.projects.running', { count: project.running });
    head.push(
      ui.row(
        { key: 'running', gap: 4, align: 'center', role: 'img', label: running, help: running },
        [
          runningMark(win, 'spinner', 12),
          ui.text(String(project.running), {
            size: META,
            tracking: 0.05,
            color: 'text-muted',
            tabular: true
          })
        ]
      )
    );
  }
  const lines =
    project.busy.length === 0
      ? null
      : ui.col(
          // Under the name, past the 16-point tile and its 8-point gap.
          { key: 'busy', w: 'full', pl: 24, pb: 8, mt: -6, gap: 2 },
          project.busy.map((item) =>
            sessionLine(win, `busy:${item.session.id}`, item.session, item.status, input.now, () =>
              input.actions.session(item.session)
            )
          )
        );
  return ui.option(
    {
      key: input.key,
      role: 'button',
      label: project.look.name,
      selected: input.selected,
      w: 'full',
      pl: 8,
      pr: 6,
      radius: 6,
      ...rowFill(view, input.selected),
      hoverTransition: 'instant',
      onPress: input.actions.open,
      onHover: (event) => input.actions.hover(event.entered === true)
    },
    [ui.row({ key: 'head', w: 'full', h: 32, gap: 8, align: 'center' }, head), lines]
  );
}

/** What {@link projectPreview} draws. */
interface ProjectPreviewInput {
  readonly project: ProjectEntry | undefined;
  /** The machine's name, when the app lists more than one. */
  readonly machine: string | undefined;
  readonly now: number;
  readonly open: (session: SessionInfo) => void;
}

/**
 * The selected project, as the session preview lays out: the name, its path, machine and counts
 * in the Settings rows' muted description, and its most recent sessions under a faint heading.
 */
export function projectPreview(win: Win, input: ProjectPreviewInput): UiNode {
  const { project } = input;
  if (project === undefined) {
    return ui.col({ key: 'preview', w: 'full', h: 'full', center: true }, [
      ui.text(win.t('browser.empty.projects'), { size: 13, color: 'text-muted' })
    ]);
  }
  const items: string[] = [];
  if (input.machine !== undefined) items.push(input.machine);
  items.push(win.t('browser.projects.active', { count: project.active }));
  if (project.running > 0) {
    items.push(win.t('browser.projects.running', { count: project.running }));
  }
  return ui.col({ key: 'preview', w: 'full', h: 'full', gap: 16, py: 4, minH: 0 }, [
    ui.text(project.look.name, {
      key: 'preview:title',
      w: 'full',
      size: 13,
      weight: 530,
      tracking: -0.04,
      color: 'text-chrome',
      wrap: true
    }),
    // The path wraps on lines of its own, as the old context line wrapped it, the counts after.
    ui.col({ key: 'preview:context', w: 'full', gap: 2 }, [
      ui.text(project.look.root, {
        key: 'root',
        w: 'full',
        size: 13,
        weight: 440,
        color: 'text-muted',
        wrap: true,
        selectable: true
      }),
      ui.row(
        { key: 'counts', w: 'full', gap: 12, wrap: true, align: 'center' },
        items.map((text, index) =>
          ui.text(text, {
            key: `item:${index}`,
            size: 13,
            weight: 440,
            color: 'text-muted',
            tabular: true,
            noWrap: true
          })
        )
      )
    ]),
    ui.col({ key: 'preview:recent', w: 'full', gap: 6, minH: 0, shrink: true }, [
      ui.text(win.t('browser.projects.recent'), {
        key: 'preview:recent:title',
        size: 12,
        weight: 500,
        color: 'text-faint',
        noWrap: true
      }),
      project.recent.length === 0
        ? ui.text(win.t('browser.empty.active'), { key: 'none', size: 12, color: 'text-muted' })
        : ui.col(
            { key: 'preview:recent:list', w: 'full', gap: 4, scrollY: true, shrink: true, minH: 0 },
            project.recent.map((session) =>
              sessionLine(
                win,
                `recent:${session.id}`,
                session,
                undefined,
                input.now,
                () => input.open(session),
                PREVIEW_LINE
              )
            )
          )
    ])
  ]);
}
