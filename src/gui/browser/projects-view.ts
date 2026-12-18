import type { SessionInfo } from '@opencode/client';
import { activityTime } from '../../host/session-info.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { projectAvatar } from './avatar.js';
import type { ProjectEntry, SessionStatus } from './projects.js';
import { dot, relativeAge, runningMark } from './row.js';

// The browser's Projects view: every machine's projects in one list, a project of another machine
// marked with its name, each with its running and waiting sessions under it as the session rows
// list their pull requests, and the selected project's preview.

/** The size of a row's counts and ages, the session rows' time. */
const META = 11;

/** What a project's row does on the user's input. */
export interface ProjectRowActions {
  /** Scopes the browser to the project. */
  open(): void;
  hover(entered: boolean): void;
  /** Opens one of the project's sessions. */
  session(session: SessionInfo): void;
}

/** A project's machine after its folder: the server icon and the machine's name, muted. */
export function machineMark(key: string, name: string): UiNode {
  return ui.row({ key, gap: 3, align: 'center', shrink: true, minW: 0, help: name }, [
    ui.icon('server', { size: 12, color: 'icon-weak' }),
    ui.text(name, { size: 12, color: 'text-muted', truncate: true, noWrap: true, shrink: true })
  ]);
}

/** The spinner of a running session, or the dot of one that waits or is unread. */
function statusMark(win: Win, key: string, status: SessionStatus): UiNode | null {
  if (status === 'running') return runningMark(win, key);
  if (status === undefined) return null;
  return dot(key, win.t(status === 'waiting' ? 'browser.waiting' : 'browser.unread'));
}

/** A session's line under its project, or in the project's preview. */
function sessionLine(
  win: Win,
  key: string,
  session: SessionInfo,
  status: SessionStatus,
  now: number,
  open: () => void
): UiNode {
  const title = session.title || win.t('browser.untitled');
  return ui.row(
    {
      key,
      role: 'button',
      label: title,
      w: 'full',
      h: 22,
      gap: 6,
      align: 'center',
      radius: 4,
      px: 4,
      hover: 'surface-hover',
      cursor: 'pointer',
      onPress: open
    },
    [
      statusMark(win, 'status', status),
      ui.text(title, {
        key: 'title',
        size: 12,
        color: 'text-weak',
        truncate: true,
        noWrap: true,
        shrink: true,
        grow: 1
      }),
      ui.text(relativeAge(win, activityTime(session), now), {
        key: 'age',
        size: META,
        color: 'text-muted',
        tabular: true,
        noWrap: true
      })
    ]
  );
}

/** What {@link projectRow} draws. */
export interface ProjectRowInput {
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
export function projectRow(win: Win, input: ProjectRowInput): UiNode {
  const { project } = input;
  const active = win.t('browser.projects.active', { count: project.active });
  const head: UiNode[] = [
    projectAvatar('avatar', project.look),
    ui.row({ key: 'text', gap: 6, align: 'center', grow: 1, shrink: true, minW: 0 }, [
      // The name keeps its width, up to a cap, and the folder gives way first. A text does not
      // hold its width in a row of its own, so a box around it does.
      ui.row({ key: 'name', maxW: 320, align: 'center', shrink: false }, [
        ui.text(project.look.name, {
          key: 'title',
          size: 13,
          weight: 440,
          color: 'text-base',
          truncate: true,
          noWrap: true,
          shrink: true
        })
      ]),
      ui.text(project.place, {
        key: 'place',
        size: 13,
        color: 'text-faint',
        truncate: true,
        noWrap: true,
        shrink: true,
        grow: 1,
        dir: 'ltr'
      }),
      project.machine === undefined ? null : machineMark('machine', project.machine)
    ]),
    ui.text(active, { key: 'active', size: META, color: 'text-muted', noWrap: true })
  ];
  if (project.running > 0) {
    const running = win.t('browser.projects.running', { count: project.running });
    head.push(
      ui.row(
        { key: 'running', gap: 4, align: 'center', role: 'img', label: running, help: running },
        [
          ui.loader({ size: 12 }),
          ui.text(String(project.running), { size: META, color: 'text-muted', tabular: true })
        ]
      )
    );
  }
  const lines =
    project.busy.length === 0
      ? null
      : ui.col(
          { key: 'busy', w: 'full', pl: 20, pb: 4, gap: 0 },
          project.busy.map((item) =>
            sessionLine(win, `busy:${item.session.id}`, item.session, item.status, input.now, () =>
              input.actions.session(item.session)
            )
          )
        );
  return ui.col(
    {
      key: input.key,
      role: 'button',
      label: project.look.name,
      selected: input.selected,
      w: 'full',
      pl: 8,
      pr: 6,
      radius: 6,
      ...(input.selected ? { fill: 'surface-hover' as const } : {}),
      hover: 'surface-hover',
      hoverTransition: 'instant',
      onPress: input.actions.open,
      onHover: (event) => input.actions.hover(event.entered === true)
    },
    [ui.row({ key: 'head', w: 'full', h: 32, gap: 8, align: 'center' }, head), lines]
  );
}

/** What {@link projectPreview} draws. */
export interface ProjectPreviewInput {
  readonly project: ProjectEntry | undefined;
  /** The machine's name, when the app lists more than one. */
  readonly machine: string | undefined;
  readonly now: number;
  readonly open: (session: SessionInfo) => void;
}

/** The selected project: its path, machine and counts, and its most recent sessions. */
export function projectPreview(win: Win, input: ProjectPreviewInput): UiNode {
  const { project } = input;
  if (project === undefined) {
    return ui.col({ key: 'preview', w: 'full', h: 'full', center: true }, [
      ui.text(win.t('browser.empty.projects'), { size: 13, color: 'text-weak' })
    ]);
  }
  const items: string[] = [];
  if (input.machine !== undefined) items.push(input.machine);
  items.push(win.t('browser.projects.active', { count: project.active }));
  if (project.running > 0) {
    items.push(win.t('browser.projects.running', { count: project.running }));
  }
  const status = new Map(project.busy.map((item) => [item.session.id, item.status]));
  return ui.col({ key: 'preview', w: 'full', h: 'full', gap: 16, pt: 6, minH: 0 }, [
    ui.row({ key: 'preview:head', w: 'full', gap: 8, align: 'center' }, [
      projectAvatar('preview:avatar', project.look, 20),
      ui.text(project.look.name, {
        key: 'preview:title',
        size: 13,
        weight: 530,
        color: 'text-base',
        wrap: true,
        grow: 1,
        shrink: true
      })
    ]),
    ui.col({ key: 'preview:context', w: 'full', gap: 4 }, [
      ui.text(project.look.root, {
        key: 'root',
        w: 'full',
        size: 12,
        color: 'text-weak',
        wrap: true,
        selectable: true,
        dir: 'ltr'
      }),
      ui.row(
        { key: 'counts', w: 'full', gap: 12, wrap: true, align: 'center' },
        items.map((text, index) =>
          ui.text(text, { key: `item:${index}`, size: 12, color: 'text-weak', noWrap: true })
        )
      )
    ]),
    ui.col({ key: 'preview:recent', w: 'full', gap: 4, minH: 0, shrink: true }, [
      ui.text(win.t('browser.projects.recent'), {
        key: 'preview:recent:title',
        size: 13,
        weight: 'medium',
        color: 'text-muted',
        noWrap: true
      }),
      project.recent.length === 0
        ? ui.text(win.t('browser.empty.active'), { key: 'none', size: 12, color: 'text-weak' })
        : ui.col(
            { key: 'preview:recent:list', w: 'full', scrollY: true, shrink: true, minH: 0 },
            project.recent.map((session) =>
              sessionLine(
                win,
                `recent:${session.id}`,
                session,
                status.get(session.id),
                input.now,
                () => input.open(session)
              )
            )
          )
    ])
  ]);
}
