import type { SessionInfo } from '@opencode/client';
import { activityTime } from '../../host/session-info.js';
import type { PullRow } from '../../page/state.js';
import { refKey, refNumber } from '../../refs/keys.js';
import type { Ref } from '../../refs/ref.js';
import { rowRefs, type ShownLink, workLinks } from '../../refs/summary.js';
import type { SessionRefView } from '../../rpc.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import { refLine, workLinkLine } from '../ref-view.js';

// The browser's rows: a session with its pull request, issue and link lines, and a pull request
// of the Pull requests view, drawn as the app's session search draws its rows
// (packages/desktop/features/switcher/src/view/entry_row.rs at v2.6.4): 6 pt corners, 8 and 6 in,
// the hover fill on the selected row, the 13 pt title with its faint description, and the 11 pt
// muted age at the end.

/**
 * Issue and link lines a row lists before the rest fold into `N more`, as the TUI's rows do
 * (`ISSUE_LINES` in src/page/row.ts, which loads OpenTUI and so stays out of the bundle).
 */
const ISSUE_LINES = 5;

/** The size of a row's age, slot and `+N`, the session search's time (`COMPACT_TIME_STYLE`). */
const META = 11;

/** The height of a row's title line: the session search's 32 pt row (`COMPACT_ROW_H`). */
export const TITLE_LINE = 32;

/** A line under a session's title after its pull requests: an issue or a work link. */
type ItemLine = { kind: 'ref'; ref: Ref } | { kind: 'link'; link: ShownLink };

/** What a row draws under its title; see {@link rowLines}. */
export interface RowLines {
  readonly prs: readonly Ref[];
  readonly items: readonly ItemLine[];
  /** The refs the row leaves out, as `+N` after the first line. */
  readonly extra: number;
  /** The issue and link lines folded into `N more`. */
  readonly hidden: number;
  readonly empty: boolean;
}

/**
 * What a row draws under its title, by the TUI's rule (`rowDetails` in src/page/row.ts): the
 * shown pull requests, then issues and work links one per line up to {@link ISSUE_LINES}. The
 * `+N` of refs the row leaves out ends the first pull request line, or the first issue line when
 * there is none.
 */
export function rowLines(view: SessionRefView): RowLines {
  const summary = rowRefs(view);
  const items: ItemLine[] = [
    ...summary.issues.map((ref): ItemLine => ({ kind: 'ref', ref })),
    ...workLinks(view).map((link): ItemLine => ({ kind: 'link', link }))
  ];
  const shown = items.slice(0, ISSUE_LINES);
  return {
    prs: summary.prs,
    items: shown,
    extra: summary.extra,
    hidden: items.length - shown.length,
    empty: summary.prs.length === 0 && shown.length === 0
  };
}

/**
 * A time as the app's session search writes it (`relative_time` in
 * packages/desktop/features/switcher/src/view/parts.rs:97 at v2.6.4): "Just now" under a minute,
 * then `5m ago`, `3h ago` and `2d ago`, and from a week on the date, with the year only when it
 * is not this year's.
 */
export function relativeAge(win: Win, then: number, now: number): string {
  const seconds = Math.floor((now - then) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (seconds < 60) return win.t('time.justNow');
  if (minutes < 60) return win.t('time.minutes', { count: minutes });
  if (hours < 24) return win.t('time.hours', { count: hours });
  if (days < 7) return win.t('time.days', { count: days });
  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return win.services.I18n.Date(then, sameYear ? 'monthDay' : 'monthDayYear');
}

/** Days back from today that a day group reads as its weekday, before the date takes over. */
const WEEKDAY_DAYS = 6;

/**
 * The header of the day that starts at `day` (local midnight), seen at `now`: Today, Yesterday,
 * the weekday within {@link WEEKDAY_DAYS} days, then the short weekday and date, with the year
 * only when it is not this year's. The app's `I18n` names no weekday, so the catalog does.
 */
export function dayName(win: Win, day: number, now: number): string {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const date = new Date(day);
  // Calendar days apart, rounded so a daylight saving change does not split a day.
  const back = Math.round((today.getTime() - day) / 86_400_000);
  if (back <= 0) return win.t('browser.group.Today');
  if (back === 1) return win.t('browser.group.Yesterday');
  const weekday = date.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  if (back <= WEEKDAY_DAYS) return win.t(`browser.weekday.${weekday}`);
  const sameYear = date.getFullYear() === today.getFullYear();
  return win.t('browser.day', {
    weekday: win.t(`browser.weekday.short.${weekday}`),
    date: win.services.I18n.Date(day, sameYear ? 'monthDay' : 'monthDayYear')
  });
}

/** The groups the catalog names; another title, such as a day's, is kept as it is. */
const NAMED_GROUPS = ['Today', 'Yesterday', 'Running', 'In messages', 'Pinned'] as const;

/**
 * A group header's text: a day group by {@link dayName}, a named group from the catalog, any
 * other title as it is.
 */
export function groupName(win: Win, title: string, day: number | undefined, now: number): string {
  if (day !== undefined) return dayName(win, day, now);
  const named = NAMED_GROUPS.find((name) => name === title);
  return named === undefined ? title : win.t(`browser.group.${named}`);
}

/**
 * A group header, as the session search draws its sections (`compact_group_heading` in
 * packages/desktop/crates/opencode-ui/src/dialog.rs:178 at v2.6.4): 12 pt faint text, 10 above it
 * and 8 in.
 */
export function groupHeader(key: string, text: string): UiNode {
  return ui.row({ key, w: 'full', h: 30, px: 8, pt: 10, pb: 2, align: 'center' }, [
    ui.text(text, { size: 12, color: 'text-faint', noWrap: true, truncate: true })
  ]);
}

/** The mark of a running session at a row's end, in place of its age. */
export function runningMark(win: Win, key: string): UiNode {
  const label = win.t('browser.running');
  return ui.row(
    { key, role: 'img', label, help: label, w: 14, h: 16, center: true },
    // The app's spinner, as its session list draws a running session. It takes no color.
    [ui.loader({ size: 12 })]
  );
}

/** The 6 pt dot at a row's end while the session waits on the user or is unread. */
export function dot(key: string, label: string): UiNode {
  return ui.row({ key, role: 'img', label, help: label, w: 16, h: 16, center: true }, [
    ui.box({ w: 6, h: 6, radius: 3, fill: 'text-base' })
  ]);
}

/** A row's hover button with its tooltip: what it does, and its key when the browser has one. */
function rowButton(
  key: string,
  icon: string,
  label: string,
  chord: string | undefined,
  run: () => void,
  pressed?: boolean
): UiNode {
  const button = ui.iconButton({
    key,
    icon,
    label,
    size: 'small',
    ...(pressed === undefined ? {} : { pressed }),
    onPress: run
  });
  if (chord === undefined) {
    return ui.tooltip({ key: `${key}:tip`, side: 'top' }, [button, label]);
  }
  return ui.tooltip({ key: `${key}:tip`, side: 'top' }, [
    button,
    ui.row({ gap: 6, align: 'center' }, [ui.text(label, { size: 12 }), ui.keybind({ keys: chord })])
  ]);
}

/** The `alt` chords a row's buttons name in their tooltips. */
export interface RowChords {
  readonly pin: string;
  readonly archive: string;
  readonly done: string;
}

/** What a row does on the user's input. */
export interface RowActions {
  /** A press on the row outside its buttons and armed lines. */
  open(event: UiEvent): void;
  /** The pointer entered (true) or left (false) the row. */
  hover(entered: boolean): void;
  /** The pointer entered or left one of the row's lines, by the line's key. */
  hoverLine(line: string, entered: boolean): void;
  pin(): void;
  archive(): void;
  done(): void;
}

/** What {@link sessionRow} draws. */
export interface SessionRowInput {
  /** The row's key, unique in the list. */
  readonly key: string;
  readonly session: SessionInfo;
  readonly refs: SessionRefView | undefined;
  readonly selected: boolean;
  readonly running: boolean;
  /** What the session waits on the user for, if anything. */
  readonly waiting: 'permission' | 'question' | undefined;
  readonly unread: boolean;
  readonly now: number;
  /** The session is pinned: a small filled pin before the age. */
  readonly pinned: boolean;
  /** The pin's slot, 1 to 9, which the Pinned group shows after the pin. */
  readonly slot: number | undefined;
  /**
   * The faint text after the title: the project in a list of every project, then the machine of
   * a session on another server.
   */
  readonly description: string | undefined;
  /** The session is in Done now, by the rule or the user's mark. */
  readonly done: boolean;
  /** Its server runs no server plugin, so there is no Done mark to set. */
  readonly missing: boolean;
  /** The key of the line the pointer rested on, whose page a press opens. */
  readonly armed: string | undefined;
  /** The open session a ref's Shift click opens it beside. */
  readonly linkSession: string | undefined;
  /** The keys that do what the buttons do; undefined where the browser has none (macOS). */
  readonly chords: RowChords | undefined;
  readonly actions: RowActions;
}

/** The muted `+N` after a line. */
function extra(key: string, count: number): UiNode | null {
  if (count <= 0) return null;
  return ui.text(`+${count}`, {
    key,
    size: META,
    color: 'text-faint',
    tabular: true,
    noWrap: true
  });
}

/**
 * One detail line, which belongs to the row's press until the pointer rested on it; then a press
 * opens its page. A pointer crossing the list on its way to a row would otherwise open a page.
 */
function detailLine(
  key: string,
  content: (link: boolean) => UiNode,
  after: UiNode | null,
  input: Pick<SessionRowInput, 'armed' | 'actions'>
): UiNode {
  return ui.row(
    {
      key,
      gap: 6,
      align: 'center',
      shrink: true,
      h: 18,
      onHover: (event) => input.actions.hoverLine(key, event.entered === true)
    },
    [content(input.armed === key), after]
  );
}

/**
 * The detail lines under a session's title, by the TUI's rule ({@link rowLines}): pull requests,
 * then issues and links, with the `+N` of the refs left out. Nothing when the session tracks
 * nothing.
 */
function detailLines(win: Win, view: View, input: SessionRowInput): UiNode | null {
  const refs = input.refs;
  if (refs === undefined) return null;
  const lines = rowLines(refs);
  if (lines.empty) return null;
  const scope = `${input.key}:line`;
  const options = (link: boolean) => ({
    sessionID: input.linkSession,
    link,
    scope,
    counts: false
  });
  const nodes: UiNode[] = lines.prs.map((ref, index) =>
    detailLine(
      `${scope}:${refKey(ref)}`,
      (link) => refLine(win, view, ref, refs.states[refKey(ref)], options(link)),
      index === 0 ? extra(`${scope}:extra`, lines.extra) : null,
      input
    )
  );
  lines.items.forEach((item, index) => {
    const after =
      index === 0 && lines.prs.length === 0 ? extra(`${scope}:extra`, lines.extra) : null;
    if (item.kind === 'ref') {
      nodes.push(
        detailLine(
          `${scope}:${refKey(item.ref)}`,
          (link) =>
            refLine(win, view, item.ref, refs.states[refKey(item.ref)], {
              ...options(link),
              badged: false
            }),
          after,
          input
        )
      );
    } else {
      nodes.push(
        detailLine(
          `${scope}:${item.link.url}`,
          (link) =>
            workLinkLine(win, view, item.link, { sessionID: input.linkSession, link, scope }),
          after,
          input
        )
      );
    }
  });
  if (lines.hidden > 0) {
    nodes.push(
      ui.text(win.t('browser.more', { count: lines.hidden }), {
        key: `${scope}:more`,
        size: META,
        color: 'text-faint'
      })
    );
  }
  // Under the title, past the avatar's place.
  return ui.col({ key: `${scope}s`, gap: 2, pl: 0, pb: 8, mt: -6 }, nodes);
}

/**
 * The hover buttons of a session row: pin or unpin, archive or restore, and Done while not
 * archived on a server with the server plugin. They show while the pointer is on the row and on
 * the selected row.
 */
function rowButtons(win: Win, input: SessionRowInput): UiNode {
  const { session, chords, actions } = input;
  const archived = session.time.archived !== undefined;
  const buttons: UiNode[] = [
    rowButton(
      `${input.key}:pin`,
      octicon(input.pinned ? 'pin-slash' : 'pin'),
      win.t(input.pinned ? 'browser.unpin' : 'browser.pin'),
      chords?.pin,
      actions.pin
    ),
    rowButton(
      `${input.key}:archive`,
      archived ? 'outline-undo' : 'archive',
      win.t(archived ? 'browser.restore' : 'browser.archive'),
      chords?.archive,
      actions.archive
    )
  ];
  if (!archived && !input.missing) {
    buttons.push(
      rowButton(
        `${input.key}:done`,
        'circle-check',
        win.t(input.done ? 'browser.markNotDone' : 'browser.markDone'),
        chords?.done,
        actions.done,
        input.done
      )
    );
  }
  return ui.row(
    {
      key: `${input.key}:buttons`,
      gap: 0,
      align: 'center',
      ...(input.selected ? {} : { revealOnHover: true })
    },
    buttons
  );
}

/**
 * One session as the app's session search lists it: the title and its faint description, the
 * hover buttons, the pin, the age at the end or the running mark while it runs, and the dot while
 * it waits or is unread. Under it the detail lines. A press opens the session, and resting the
 * pointer on the row selects it.
 */
export function sessionRow(win: Win, view: View, input: SessionRowInput): UiNode {
  const { session } = input;
  const title = session.title || win.t('browser.untitled');
  const then = activityTime(session);
  const head: UiNode[] = [
    ui.row({ key: 'text', gap: 6, align: 'center', grow: 1, shrink: true, minW: 0 }, [
      ui.text(title, {
        key: 'title',
        size: 13,
        weight: 440,
        color: 'text-base',
        truncate: true,
        noWrap: true,
        shrink: input.description === undefined,
        ...(input.description === undefined ? {} : { maxW: 520 })
      }),
      input.description === undefined
        ? null
        : ui.text(input.description, {
            key: 'description',
            size: 13,
            weight: 440,
            color: 'text-faint',
            truncate: true,
            noWrap: true,
            shrink: true,
            grow: 1
          })
    ]),
    rowButtons(win, input)
  ];
  if (input.pinned) {
    const label = win.t('browser.pinned');
    const slot = input.slot !== undefined && input.slot <= 9 ? input.slot : undefined;
    head.push(
      ui.row({ key: 'pinned', role: 'img', label, help: label, gap: 2, align: 'center' }, [
        ui.icon(octicon('pin-fill'), { size: 12, color: 'icon-weak' }),
        slot === undefined
          ? null
          : ui.text(String(slot), { size: META, color: 'text-faint', tabular: true })
      ])
    );
  }
  if (input.running && input.waiting === undefined) head.push(runningMark(win, 'running'));
  else {
    head.push(
      ui.text(relativeAge(win, then, input.now), {
        key: 'age',
        size: META,
        color: 'text-muted',
        tabular: true,
        noWrap: true,
        help: win.services.I18n.Date(then, 'monthDayYearTime')
      })
    );
  }
  if (input.waiting !== undefined) {
    head.push(dot('waiting', win.t(`browser.waiting.${input.waiting}`)));
  } else if (input.unread) {
    head.push(dot('unread', win.t('browser.unread')));
  }
  return ui.col(
    {
      key: input.key,
      role: 'button',
      label: title,
      selected: input.selected,
      w: 'full',
      pl: 8,
      pr: 6,
      radius: 6,
      ...(input.selected ? { fill: 'surface-hover' as const } : {}),
      hover: 'surface-hover',
      hoverTransition: 'instant',
      hoverGroup: true,
      onPress: input.actions.open,
      onHover: (event) => input.actions.hover(event.entered === true)
    },
    [
      ui.row({ key: 'head', w: 'full', h: TITLE_LINE, gap: 8, align: 'center' }, head),
      detailLines(win, view, input)
    ]
  );
}

/** What {@link pullRow} draws. */
export interface PullRowInput {
  readonly key: string;
  readonly pull: PullRow;
  readonly selected: boolean;
  readonly armed: string | undefined;
  readonly linkSession: string | undefined;
  readonly actions: Pick<RowActions, 'open' | 'hover' | 'hoverLine'>;
}

/**
 * A pull request of the Pull requests view in one line, as in the TUI (`pullLine` in
 * src/page/row.ts): its state, number, badges and title, and the number of sessions that worked
 * on it. A press opens its newest session; the pull request's page opens from the line once the
 * pointer rested on it.
 */
export function pullRow(win: Win, view: View, input: PullRowInput): UiNode {
  const { pull } = input;
  const line = `${input.key}:line`;
  return ui.row(
    {
      key: input.key,
      role: 'button',
      label: `${refNumber(pull.ref)} ${pull.state?.title ?? ''}`.trim(),
      selected: input.selected,
      w: 'full',
      h: TITLE_LINE,
      pl: 8,
      pr: 6,
      gap: 8,
      align: 'center',
      radius: 6,
      ...(input.selected ? { fill: 'surface-hover' as const } : {}),
      hover: 'surface-hover',
      hoverTransition: 'instant',
      onPress: input.actions.open,
      onHover: (event) => input.actions.hover(event.entered === true)
    },
    [
      ui.row(
        {
          key: line,
          grow: 1,
          shrink: true,
          minW: 0,
          onHover: (event) => input.actions.hoverLine(line, event.entered === true)
        },
        [
          refLine(win, view, pull.ref, pull.state, {
            sessionID: input.linkSession,
            link: input.armed === line,
            scope: line
          })
        ]
      ),
      ui.text(win.t('browser.sessions', { count: pull.sessions.length }), {
        key: 'count',
        size: META,
        color: 'text-muted',
        tabular: true,
        noWrap: true
      })
    ]
  );
}
