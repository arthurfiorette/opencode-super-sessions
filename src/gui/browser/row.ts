import type { SessionInfo } from '@opencode/client';
import type { ProjectLook } from '../../host/gui.js';
import { activityTime } from '../../host/session-info.js';
import type { PullRow } from '../../page/state.js';
import { refKey, refNumber } from '../../refs/keys.js';
import type { Ref } from '../../refs/ref.js';
import { rowRefs, type ShownLink, workLinks } from '../../refs/summary.js';
import type { SessionRefView } from '../../rpc.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import { type RefLineOptions, refLine, workLinkLine } from '../ref-view.js';
import { projectAvatar } from './avatar.js';
import { rowHover } from './look.js';

// The browser's rows: a session with its pull request, issue and link lines, and a pull request
// of the Pull requests view, drawn as the app's session search draws its rows
// (packages/desktop/features/switcher/src/view/entry_row.rs at v2.6.4): 6 pt corners, 8 and 6 in,
// the hover fill on the selected row, the project's tile and the 13 pt title with its faint
// description, and the 11 pt muted age at the end. A row is the app's option node, whose
// selected state draws no fill of its own, so the selected row keeps the app's hover overlay.

/**
 * Issue and link lines a row lists before the rest fold into `N more`, as the TUI's rows do
 * (`ISSUE_LINES` in src/page/row.ts, which loads OpenTUI and so stays out of the bundle).
 */
const ISSUE_LINES = 5;

/** The size of a row's age, slot and `+N`, the session search's time (`COMPACT_TIME_STYLE`). */
const META = 11;

/** The height of a row's title line: the session search's 32 pt row (`COMPACT_ROW_H`). */
export const TITLE_LINE = 32;

/** The project tile before a row's title, and the gap after it, which the detail lines clear. */
const TILE = 16;
const TILE_GAP = 8;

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
 * packages/desktop/crates/opencode-ui/src/dialog.rs:178 at v2.6.4): 12 pt faint text on an 18 pt
 * line, 10 above it and 8 in. A group after another keeps 4 more above, as the old list did.
 */
export function groupHeader(key: string, text: string, first = true): UiNode {
  return ui.row(
    { key, w: 'full', h: first ? 30 : 34, px: 8, pt: first ? 10 : 14, pb: 2, align: 'center' },
    [
      ui.text(text, {
        size: 12,
        lineHeight: 18,
        tracking: 0.05,
        color: 'text-faint',
        noWrap: true,
        truncate: true
      })
    ]
  );
}

/**
 * The mark of a running session at a row's end, in place of its age: the app's dot grid in the
 * warning color, pulsing, as the old activity ring drew it. `ui.loader` takes no color, and its
 * gray ring is hard to spot beside the ages.
 */
export function runningMark(win: Win, key: string, size = 14): UiNode {
  const label = win.t('browser.running');
  return ui.row(
    { key, role: 'img', label, help: label, w: size, h: 16, center: true, loop: 'blink:1.2:0.35' },
    [ui.icon('dot-grid', { size, color: 'status-warning' })]
  );
}

/** The 6 pt dot at a row's end while the session waits on the user or is unread. */
export function dot(key: string, label: string): UiNode {
  return ui.row({ key, role: 'img', label, help: label, w: 16, h: 16, center: true }, [
    ui.box({ w: 6, h: 6, radius: 3, fill: 'text-chrome' })
  ]);
}

/**
 * A row's hover button as the old rows drew theirs: 20 points square with 4-point corners and a
 * 16-point muted icon, the hover overlay under the pointer. `ui.iconButton` stops at 24.
 */
export function smallButton(
  key: string,
  icon: string,
  label: string,
  run: () => void,
  pressed = false
): UiNode {
  return ui.row(
    {
      key,
      role: 'button',
      label,
      w: 20,
      h: 20,
      radius: 4,
      center: true,
      ...(pressed ? { fill: 'surface-press' as const } : {}),
      hover: 'surface-hover',
      onPress: run
    },
    [ui.icon(icon, { size: 16, color: pressed ? 'icon-base' : 'icon-weak' })]
  );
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
  const button = smallButton(key, icon, label, run, pressed);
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
  /** The session's project, whose tile leads the row. */
  readonly project: ProjectLook;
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

/** The faint `+N` after a line. */
function extra(key: string, count: number): UiNode | null {
  if (count <= 0) return null;
  return ui.text(`+${count}`, {
    key,
    size: META,
    tracking: 0.05,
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
  content: (armed: boolean) => UiNode,
  after: UiNode | null,
  input: Pick<SessionRowInput, 'armed' | 'actions'>
): UiNode {
  return ui.row(
    {
      key,
      gap: 8,
      align: 'center',
      shrink: true,
      h: 16,
      onHover: (event) => input.actions.hoverLine(key, event.entered === true)
    },
    [content(input.armed === key), after]
  );
}

/**
 * How a detail line draws its ref: the sidebar's 11 pt secondary text with the faint title, the
 * glyph at 12, and once armed the line's own press, the title underlined and its tooltip shown.
 */
function lineLook(armed: boolean): RefLineOptions {
  return {
    link: armed,
    underline: armed,
    tip: armed,
    textSize: 11,
    glyphSize: 12,
    weight: 400,
    titleColor: 'text-faint'
  };
}

/**
 * The detail lines under a session's title, by the TUI's rule ({@link rowLines}): pull requests
 * with their badges and check counts, then issues and links, with the `+N` of the refs left out.
 * Nothing when the session tracks nothing.
 */
function detailLines(win: Win, view: View, input: SessionRowInput): UiNode | null {
  const refs = input.refs;
  if (refs === undefined) return null;
  const lines = rowLines(refs);
  if (lines.empty) return null;
  const scope = `${input.key}:line`;
  const options = (armed: boolean): RefLineOptions => ({
    sessionID: input.linkSession,
    scope,
    ...lineLook(armed)
  });
  const nodes: UiNode[] = lines.prs.map((ref, index) =>
    detailLine(
      `${scope}:${refKey(ref)}`,
      (armed) => refLine(win, view, ref, refs.states[refKey(ref)], options(armed)),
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
          (armed) =>
            refLine(win, view, item.ref, refs.states[refKey(item.ref)], {
              ...options(armed),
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
          (armed) => workLinkLine(win, view, item.link, options(armed)),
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
        lineHeight: 16,
        color: 'text-faint'
      })
    );
  }
  // Under the title, past the project tile.
  return ui.col({ key: `${scope}s`, gap: 2, pl: TILE + TILE_GAP, pb: 8, mt: -6 }, nodes);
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
 * The fill of a list row: the app's hover overlay on the selected row, half of it under the
 * pointer on another, as the old list drew them.
 */
export function rowFill(view: View, selected: boolean) {
  // A hover fill paints over the fill, and the selected row keeps one overlay under the pointer.
  return selected ? { fill: 'surface-hover' as const } : { hover: rowHover(view) };
}

/**
 * One session as the app's session search lists it: the project's tile, the title and its faint
 * description, the hover buttons, the pin, the age at the end or the running mark while it runs,
 * and the dot while it waits or is unread. Under it the detail lines. A press opens the session,
 * and resting the pointer on the row selects it.
 */
export function sessionRow(win: Win, view: View, input: SessionRowInput): UiNode {
  const { session } = input;
  const title = session.title || win.t('browser.untitled');
  const then = activityTime(session);
  const head: UiNode[] = [
    projectAvatar('project', input.project, TILE),
    ui.row({ key: 'text', gap: 6, align: 'center', grow: 1, shrink: true, minW: 0 }, [
      ui.text(title, {
        key: 'title',
        size: 13,
        weight: 440,
        tracking: -0.04,
        color: 'text-chrome',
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
            tracking: -0.04,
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
        tracking: 0.05,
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
  return ui.option(
    {
      key: input.key,
      role: 'button',
      label: title,
      selected: input.selected,
      w: 'full',
      pl: 8,
      pr: 6,
      radius: 6,
      ...rowFill(view, input.selected),
      hoverTransition: 'instant',
      hoverGroup: true,
      onPress: input.actions.open,
      onHover: (event) => input.actions.hover(event.entered === true)
    },
    [
      ui.row({ key: 'head', w: 'full', h: TITLE_LINE, gap: TILE_GAP, align: 'center' }, head),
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
 * src/page/row.ts): its state, number, badges and title at the row title's size and strength,
 * and the number of sessions that worked on it. A press opens its newest session; the pull
 * request's page opens from the line once the pointer rested on it.
 */
export function pullRow(win: Win, view: View, input: PullRowInput): UiNode {
  const { pull } = input;
  const line = `${input.key}:line`;
  const armed = input.armed === line;
  return ui.option(
    {
      key: input.key,
      role: 'button',
      label: `${refNumber(pull.ref)} ${pull.state?.title ?? ''}`.trim(),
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
    [
      ui.row({ key: 'head', w: 'full', h: TITLE_LINE, gap: 8, align: 'center' }, [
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
              link: armed,
              underline: armed,
              scope: line,
              textSize: 13,
              glyphSize: 16,
              titleColor: 'text-chrome'
            })
          ]
        ),
        ui.text(win.t('browser.sessions', { count: pull.sessions.length }), {
          key: 'count',
          size: META,
          tracking: 0.05,
          color: 'text-muted',
          tabular: true,
          noWrap: true
        })
      ])
    ]
  );
}
