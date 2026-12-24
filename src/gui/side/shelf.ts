import {
  keybindStrokes,
  listEndRow,
  type ProjectLook,
  projectLook,
  ROW_IMAGES
} from '../../host/gui.js';
import { activityMark } from '../activity-mark.js';
import { projectAvatar } from '../browser/avatar.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import type { Placement } from './order.js';
import type { Section } from './section.js';
import { type ShelfEntry, shelfAge } from './working.js';

// What the Pinned and Working sections share, drawn as the old Desktop GUI's shelves
// (`.ss-working` in side/side.css of plugin 0.14.1): 7 points under a muted rule across the tab,
// a 24-point header with the label, its count while collapsed and the triangle, then the rows,
// 54 points each, scrolling on their own once the tab gives the section less than all of them.
// The first shelf of the tab's lower pane draws no rule, since the divider's rule is above it.
// The shelves fill their pane, so a shelf with more rows than fit ends on whatever part of a row
// is there, as any scrolled list does.

/** A section of the side tab under Work, as tall as the tab lets it be. */
export interface Shelf extends Omit<Section, 'render'> {
  /**
   * The section's height with every row shown, in points, as of its last render's data; 0 while
   * it is left out.
   */
  height(): number;
  /** The section's height within `cap` points that shows whole rows; see {@link shelfFit}. */
  fit(cap: number): number;
  /**
   * Draws the section, which grows with its pane up to its whole height and scrolls its rows
   * below that. `height` is what it gets of the pane as last reported, for the place of its rows.
   */
  render(view: View, props: PanelProps, height: number): UiNode | null;
}

/** The rule's band above the header: the rule's point and the space under it. */
const RULE = 1;
const RULE_PAD = 6;
/** The header's height, and the space between it and the rows. */
const HEAD = 24;
const HEAD_GAP = 8;
/** A row, the space between rows, and the space under the last one. */
const ROW = 54;
const ROW_GAP = 2;
const BOTTOM = 8;
/** The line a section shows with no rows, and the space under it. */
const NOTE = 16;

/**
 * The height of a shelf: its header, then `rows` rows or, with none, `note` lines. A collapsed
 * header keeps under it the space the rule's band keeps above it, apart from the pane's edge or
 * the next rule.
 */
export function shelfHeight(collapsed: boolean, rows: number, note: boolean): number {
  const head = RULE + RULE_PAD + HEAD;
  if (collapsed) return head + RULE_PAD;
  if (rows === 0) return note ? head + HEAD_GAP + NOTE + BOTTOM : head + RULE_PAD;
  return head + HEAD_GAP + rows * ROW + (rows - 1) * ROW_GAP + BOTTOM;
}

/**
 * The tallest height of a shelf within `cap` points that shows a whole number of its rows, and at
 * least one row, else its whole height when it shows no rows. The pane opens at such a height
 * until the user drags it.
 */
export function shelfFit(cap: number, collapsed: boolean, rows: number, note: boolean): number {
  let shown = collapsed ? 0 : rows;
  while (shown > 1 && shelfHeight(false, shown, note) > cap) shown--;
  return shelfHeight(collapsed, shown, note);
}

/**
 * The most each shelf may take of a pane `height` points tall: the pane hands its height out in
 * equal shares until a shelf has all it needs, so a short shelf shows whole and the others share
 * what it leaves. The app's layout does the same with what {@link shelf} asks of it, and does it
 * for every frame of a drag, where the plugin hears of the height every 32 points (`SPLIT_PANE`).
 */
export function shelfCaps(height: number, needs: readonly number[]): number[] {
  const caps = needs.map(() => 0);
  let left = Math.max(0, height);
  let claimants = needs.length;
  const order = needs.map((need, index) => ({ need, index })).sort((a, b) => a.need - b.need);
  for (const { need, index } of order) {
    const give = Math.min(need, left / claimants);
    caps[index] = give;
    left -= give;
    claimants--;
  }
  return caps;
}

/** What a shelf's header shows and does. */
interface ShelfHeaderInput {
  readonly key: string;
  readonly label: string;
  /** The rows, counted after the label while collapsed. */
  readonly count: number;
  readonly collapsed: boolean;
  readonly toggle: () => void;
  /** Drawn at the header's end, such as "All sessions…". */
  readonly end?: UiNode | undefined;
  /** Draws the rule above the header; without it the rule's band stays empty. */
  readonly ruled: boolean;
}

/** The height of the list in a shelf `height` points tall; the inverse of {@link shelfHeight}. */
export function shelfList(height: number): number {
  return Math.max(0, height - (RULE + RULE_PAD + HEAD) - HEAD_GAP - BOTTOM);
}

/** Where a shelf's list stands for the routed session. */
export interface ShelfPlace {
  /** Moves when the routed session does: the list is drawn anew, at its top. */
  readonly epoch: number;
  /** The row the list brings into view; undefined leaves the list where it is. */
  readonly reveal: number | undefined;
}

/**
 * Where a shelf's list stood, kept from session to session. The app draws each session's tab on
 * its own, so a session the user opens from a row shows the list at its top and the row may be
 * out of view. A plugin moves a list only by naming a row to bring into view (`listEndRow` in
 * src/host/gui.ts). So each switch draws the list anew on the row that stood at its bottom, to
 * the nearest row, moved just enough to show the session's own row.
 */
export interface ShelfScroll {
  /**
   * The list's place for the routed session `routed`, whose row is `current` of `count`, -1
   * when it has none, in a list `height` points tall.
   */
  place(routed: string | undefined, current: number, count: number, height: number): ShelfPlace;
  /**
   * Hears how far the list is scrolled and how far it can be, in points, as the list reports
   * them (`event.y` and `event.maxY` of its `onScroll`).
   */
  scrolled(offset: number, most: number | undefined): void;
}

/** Creates a shelf's scroll memory. Call it once per shelf in setup. */
export function createShelfScroll(): ShelfScroll {
  const pitch = ROW + ROW_GAP;
  let session: string | undefined;
  let epoch = 0;
  let offset = 0;
  // Whether the list still keeps the session's own row in view: from the switch until the user
  // scrolls the list, which then stays where the user left it.
  let owed = false;
  let made: { count: number; height: number; reveal: number | undefined } | undefined;
  return {
    place(routed, current, count, height) {
      const switched = routed !== session;
      if (switched) {
        session = routed;
        epoch++;
        owed = true;
        made = undefined;
      }
      // Worked out again as the list's height or rows change, not only on a switch: the app first
      // draws a session's tab at a height that may not be the tab's. Not once the user scrolled:
      // a new row to show would then move the list under a drag of the divider.
      if (made === undefined || (owed && (made.count !== count || made.height !== height))) {
        // The rows that show whole at the list's top, and the last one that does where it stands.
        const shown = Math.floor((height + ROW_GAP) / pitch);
        const last = Math.floor((offset + height + ROW_GAP) / pitch) - 1;
        // A list drawn anew goes to the nearest row; one that stands names a row it shows, which
        // moves nothing. At its top, neither may move it off a row that is cut at its end.
        const end =
          switched && offset > 0 ? listEndRow({ offset, pitch, gap: ROW_GAP, height }) : last;
        const kept = Math.max(shown - 1, Math.min(end, count - 1));
        const own = owed ? current : -1;
        const row = own === -1 ? kept : Math.max(own, Math.min(kept, own + shown - 1));
        made = { count, height, reveal: row >= 0 && row < count ? row : undefined };
      }
      return { epoch, reveal: made.reveal };
    },
    scrolled(points, most) {
      offset = points;
      if (!owed || made?.reveal === undefined) return;
      // The list's own move to the row it was handed lands the row on its bottom or its top edge;
      // any other offset is the user's. The list's height is the app's, which may be ahead of
      // the height the place was made for.
      const end = most ?? made.count * pitch - ROW_GAP - made.height;
      const edges = [end - (made.count - 1 - made.reveal) * pitch, made.reveal * pitch];
      const limit = most ?? Number.POSITIVE_INFINITY;
      owed = edges.some((edge) => Math.abs(points - Math.max(0, Math.min(limit, edge))) <= 1);
    }
  };
}

/** The rows of a shelf, which the app builds as they scroll into view. */
export interface ShelfRows {
  readonly count: number;
  /** Changes when any row does. */
  readonly version: string;
  /** Builds row `index`, from 0. */
  readonly row: (index: number) => UiNode;
  /** Where the list stands, and what hears how far it is scrolled. */
  readonly place: ShelfPlace;
  readonly scrolled: ShelfScroll['scrolled'];
}

/**
 * A shelf: the rule across the tab when `ruled`, the header, whose press collapses or expands the
 * section, and under it the rows or a note. It grows with its pane from `least` to the `natural`
 * height that shows them all, and scrolls them below that. The rows are the app's virtual list, the one scroll a plugin can
 * place (see {@link ShelfScroll}).
 */
export function shelf(
  view: View,
  header: ShelfHeaderInput,
  body: ShelfRows | UiNode | undefined,
  size: { readonly least: number; readonly natural: number }
): UiNode {
  const head = ui.row({ key: `${header.key}:head`, w: 'full', gap: 6, align: 'center', px: 8 }, [
    ui.row(
      {
        key: `${header.key}:toggle`,
        role: 'button',
        label: header.label,
        grow: 1,
        shrink: true,
        minW: 0,
        h: HEAD,
        px: 8,
        gap: 6,
        align: 'center',
        radius: 6,
        // The old header only brightened its text under the pointer.
        hoverGroup: true,
        onPress: view.Handler(header.toggle)
      },
      [
        ui.text(header.label, {
          size: 13,
          weight: 500,
          lineHeight: 16,
          color: 'text-muted',
          hoverGroupColor: 'text-chrome',
          truncate: true,
          shrink: true
        }),
        header.collapsed && header.count > 0
          ? ui.text(String(header.count), {
              key: `${header.key}:count`,
              size: 13,
              weight: 440,
              lineHeight: 16,
              color: 'text-faint',
              tabular: true,
              noWrap: true
            })
          : null,
        // The triangle points down while open and turns a quarter while collapsed.
        ui.box(
          {
            key: `${header.key}:caret`,
            w: 14,
            h: 14,
            center: true,
            rotate: header.collapsed ? -90 : 0
          },
          [
            ui.icon('fill-triangle-down', {
              size: 14,
              color: 'text-muted',
              hoverGroupColor: 'text-chrome'
            })
          ]
        )
      ]
    ),
    header.end ?? null
  ]);
  const children: UiNode[] = [head];
  if (!header.collapsed && body !== undefined) {
    children.push(
      'row' in body
        ? ui.virtualList({
            // A new key draws the list anew, which then honors `scrollToIndex`.
            key: `${header.key}:rows:${body.place.epoch}`,
            role: 'list',
            label: header.label,
            w: 'full',
            grow: 1,
            shrink: true,
            minH: 0,
            gap: ROW_GAP,
            px: 8,
            count: body.count,
            estimatedRowHeight: ROW,
            version: body.version,
            renderRow: body.row,
            onScroll: view.Handler((event) => {
              if (typeof event.y === 'number') body.scrolled(event.y, event.maxY);
            }),
            ...(body.place.reveal === undefined ? {} : { scrollToIndex: body.place.reveal })
          })
        : ui.col({ key: `${header.key}:rows`, w: 'full', px: 8, pb: BOTTOM }, [body])
    );
  }
  return ui.frame(
    {
      key: header.key,
      role: 'group',
      label: header.label,
      direction: 'col',
      w: 'full',
      // From nothing, in equal shares, each up to its whole height: what `shelfCaps` works out.
      h: 0,
      grow: 1,
      shrink: false,
      minH: size.least,
      maxH: size.natural,
      gap: HEAD_GAP,
      ...(header.ruled
        ? { pt: RULE_PAD, border: 'border-weak', borderSides: [RULE, 0, 0, 0] }
        : { pt: RULE + RULE_PAD }),
      // A header alone keeps the space under it that `shelfHeight` counts. The space under the
      // rows is the shelf's, not the list's, so the list is as tall as whole rows and a row the
      // list brings to an edge starts or ends on it.
      ...(children.length === 1
        ? { pb: RULE_PAD }
        : body !== undefined && 'row' in body
          ? { pb: BOTTOM }
          : {})
    },
    children
  );
}

/** The faint line a shelf shows with nothing to list. */
export function shelfNote(key: string, text: string): UiNode {
  return ui.text(text, {
    key,
    size: 13,
    lineHeight: NOTE,
    color: 'text-faint',
    // Under the rows' own inset, level with the header's label.
    px: 8
  });
}

/** What a shelf row draws besides its session. */
interface ShelfRowInput {
  readonly entry: ShelfEntry;
  /** The routed session's row. */
  readonly current: boolean;
  readonly project: ProjectLook | undefined;
  /** The machine's name for a session of another machine, else undefined. */
  readonly machine: string | undefined;
  readonly now: number;
  readonly open: () => void;
  /** Drawn at the end of the title line, such as a pin's key. */
  readonly hint?: UiNode | undefined;
  /** The button over the row's end while it is hovered: pin or unpin. */
  readonly action: { readonly icon: string; readonly label: string; readonly run: () => void };
  /** Hears the row of the same `group` dropped on this one, by its key. */
  readonly drag: {
    readonly group: string;
    readonly drop: (dragged: string, placement: Placement) => void;
  };
}

/** Whether a session runs in a worktree of its project: its directory is not the project's root. */
function inWorktree(root: string, directory: string): boolean {
  const comparable = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '');
  return comparable(root) !== comparable(directory);
}

/**
 * The marker before a row's age: a 7-point dot in the warning color while it waits, the activity
 * mark while it runs, a dot in the accent color while it is unread, else nothing. The tooltip says
 * which.
 */
function marker(win: Win, entry: ShelfEntry): UiNode | null {
  const status = { key: 'status', h: 16, center: true, role: 'img' } as const;
  const dot = (label: string, fill: Color) =>
    ui.box({ ...status, label, help: label }, [ui.box({ w: 7, h: 7, radius: 3.5, fill })]);
  if (entry.waiting !== undefined) {
    return dot(win.t(`browser.waiting.${entry.waiting}`), 'status-warning');
  }
  if (entry.attention === 'running') {
    const label = win.t('browser.running');
    return ui.box({ ...status, label, help: label }, [activityMark()]);
  }
  if (entry.attention === 'unread') return dot(win.t('browser.unread'), 'accent');
  return null;
}

/**
 * The side of the square that drags a row. The row as a whole cannot: a `ui.dragItem` takes the
 * pointer from a button around it and takes no press of its own, and a button inside one lets no
 * drag start (tried in OpenCode Desktop 2.6.7).
 */
const HANDLE = 24;

/** The pin or unpin button's size, and its glyph's. */
const BUTTON = 20;
const BUTTON_GLYPH = 16;

/**
 * A session as the old shelves drew it, on two 16-point lines 6 apart: the project's tile and the
 * title, then the key hint; under the title the project and the worktree icon, then the marker
 * and the age. Another machine's session shows the server icon in the inset under the tile. A
 * press anywhere else opens the session; the pin or unpin button shows over the age while the row
 * is hovered, beside the row's own press, and so does the grip over the tile, which drags the row
 * within its shelf.
 */
export function shelfRow(win: Win, view: View, input: ShelfRowInput): UiNode {
  const { entry } = input;
  const title = entry.title || win.t('browser.untitled');
  // Before its projects are read a session's folder names it, as the old rows did.
  const look = input.project ?? projectLook({ id: entry.projectID ?? '', root: entry.directory });
  const place: UiNode[] = [
    ui.text(look.name, {
      key: 'project',
      size: 13,
      lineHeight: 16,
      color: 'text-muted',
      truncate: true,
      shrink: true,
      dir: 'auto'
    })
  ];
  if (input.project !== undefined && inWorktree(input.project.root, entry.directory)) {
    place.push(
      ui.icon('outline-worktree', {
        key: 'worktree',
        size: 16,
        color: 'icon-weak',
        help: entry.directory
      })
    );
  }
  const age = shelfAge(entry.at, input.now, {
    now: win.t('side.age.now'),
    minutes: (count) => win.t('side.age.minutes', { count }),
    hours: (count) => win.t('side.age.hours', { count }),
    days: (count) => win.t('side.age.days', { count })
  });
  const detail: UiNode[] = [];
  if (input.machine !== undefined) {
    detail.push(
      ui.icon('server', {
        key: 'machine',
        size: 16,
        color: 'icon-weak',
        role: 'img',
        label: input.machine,
        help: input.machine,
        pin: { left: 0, top: 0 }
      })
    );
  }
  detail.push(
    ui.row({ key: 'where', grow: 1, shrink: true, minW: 0, gap: 8, align: 'center' }, place),
    ui.row({ key: 'end', gap: 6, align: 'center' }, [
      marker(win, entry),
      ui.text(age, {
        key: 'age',
        size: 12,
        lineHeight: 16,
        color: 'text-faint',
        tabular: true,
        noWrap: true
      })
    ])
  );
  const { group, drop } = input.drag;
  const row = ui.col(
    {
      key: 'row',
      role: 'button',
      label: title,
      selected: input.current,
      w: 'full',
      h: ROW,
      pad: 8,
      gap: 6,
      radius: 6,
      // The old current row took the pressed overlay, which `surface-selected` is not in light.
      ...(input.current ? { fill: 'surface-press' } : { hover: 'surface-hover' }),
      hoverTransition: 'instant',
      onPress: view.Handler(input.open)
    },
    [
      ui.row({ key: 'line1', w: 'full', h: 16, gap: 8, align: 'center' }, [
        projectAvatar('avatar', look, 16, ROW_IMAGES),
        ui.text(title, {
          key: 'title',
          size: 13,
          weight: 500,
          lineHeight: 16,
          color: 'text-chrome',
          truncate: true,
          grow: 1,
          shrink: true,
          dir: 'auto'
        }),
        input.hint ?? null
      ]),
      ui.row({ key: 'line2', w: 'full', h: 16, gap: 8, pl: 24, align: 'center' }, detail)
    ]
  );
  // Over the project's tile, which it covers with a grip while the row is hovered.
  const handle = ui.box({ key: 'handle', pin: { left: 4, top: 4 }, cursor: 'grab' }, [
    ui.dragItem({ key: 'drag', group, data: entry.key, label: title, w: HANDLE, h: HANDLE }, [
      ui.box(
        {
          key: 'grip',
          w: HANDLE,
          h: HANDLE,
          center: true,
          radius: 4,
          fill: 'bg-base',
          revealOnHover: true
        },
        [ui.icon(octicon('grabber'), { size: 16, color: 'icon-weak' })]
      )
    ])
  ]);
  const action = ui.row(
    {
      key: 'actions',
      pin: { right: 6, bottom: 6 },
      radius: 6,
      fill: 'bg-base',
      revealOnHover: true
    },
    [
      // The old 20-point button with a faint glyph; the app's smallest icon button is 24 points.
      ui.row(
        {
          key: 'action',
          role: 'button',
          label: input.action.label,
          help: input.action.label,
          w: BUTTON,
          h: BUTTON,
          center: true,
          radius: 4,
          hover: 'surface-hover',
          press: 'surface-press',
          hoverTransition: 'instant',
          onPress: view.Handler(input.action.run)
        },
        [ui.icon(input.action.icon, { size: BUTTON_GLYPH, color: 'icon-weak' })]
      )
    ]
  );
  return ui.dropZone(
    {
      // The app keeps drop zones by key across the whole window.
      key: `${group}:drop:${entry.server}/${entry.id}`,
      group,
      w: 'full',
      onDrop: view.Handler((event) => {
        const { data, placement } = event;
        if (data !== undefined && placement !== undefined) drop(data, placement);
      })
    },
    [ui.box({ key: entry.key, w: 'full', hoverGroup: true }, [row, handle, action])]
  );
}

/** How the key chips name each modifier, on macOS and elsewhere. */
const MODIFIERS: Record<'mac' | 'other', Record<string, string>> = {
  mac: { mod: '⌘', cmd: '⌘', meta: '⌘', super: '⌘', ctrl: '⌃', alt: '⌥', option: '⌥', shift: '⇧' },
  other: {
    mod: 'Ctrl',
    cmd: 'Ctrl',
    meta: 'Meta',
    super: 'Super',
    ctrl: 'Ctrl',
    alt: 'Alt',
    option: 'Alt',
    shift: 'Shift'
  }
};

/**
 * A key binding such as `alt+1` as the old key chips drew it: one 14-point chip per key on the
 * third layer, in muted text, macOS modifiers as their symbols. The app's `ui.keybind` draws
 * larger, lighter chips and takes no style. The browser footer's chips (src/gui/browser/look.ts)
 * are a different look, the old footer's small capitals.
 */
export function keyChips(binding: string, mac: boolean): UiNode {
  const names = MODIFIERS[mac ? 'mac' : 'other'];
  const strokes = keybindStrokes(binding, mac).map((caps) =>
    caps.map((cap) => names[cap.toLowerCase()] ?? cap.charAt(0).toUpperCase() + cap.slice(1))
  );
  /** One stroke's chips, numbered on from `first` so every chip of the hint has its own key. */
  const chips = (keys: string[], first: number) =>
    keys.map((name, index) =>
      ui.row(
        {
          key: `key:${first + index}`,
          h: 14,
          minW: 18,
          px: 4,
          radius: 2,
          fill: 'surface-3',
          center: true
        },
        [ui.text(name, { size: 12, lineHeight: 14, color: 'text-muted', noWrap: true })]
      )
    );
  const label = strokes.map((keys) => keys.join(' ')).join(', ');
  if (strokes.length < 2) {
    return ui.row(
      { key: 'hint', gap: 2, align: 'center', role: 'img', label },
      chips(strokes[0] ?? [], 0)
    );
  }
  // A chord of several strokes ("Ctrl+K Ctrl+C") keeps each stroke's chips together, apart from
  // the next stroke's.
  let first = 0;
  return ui.row(
    { key: 'hint', gap: 6, align: 'center', role: 'img', label },
    strokes.map((keys, index) => {
      const row = ui.row({ key: `stroke:${index}`, gap: 2, align: 'center' }, chips(keys, first));
      first += keys.length;
      return row;
    })
  );
}

/** The machine name a row shows: none while one server is listed, nor for this machine's. */
export function machineTag(
  machine: { readonly name: string; readonly local: boolean; readonly builtin: boolean },
  machines: number
): string | undefined {
  return machines < 2 || machine.builtin || machine.local ? undefined : machine.name;
}
