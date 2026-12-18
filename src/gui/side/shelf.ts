import { keybindStrokes, type ProjectLook, projectLook } from '../../host/gui.js';
import { activityMark } from '../activity-mark.js';
import { projectAvatar } from '../browser/avatar.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import type { Section } from './section.js';
import { type ShelfEntry, shelfAge } from './working.js';

// What the Pinned and Working sections share, drawn as the old Desktop GUI's shelves
// (`.ss-working` in side/side.css of plugin 0.14.1): 7 points under a muted rule across the tab,
// a 24-point header with the label, its count while collapsed and the triangle, then the rows,
// 54 points each, scrolling on their own once the tab gives the section less than all of them.
// The first shelf of the tab's lower island draws no rule, since the island's edge is above it.
// A shelf shows whole rows: its scroll then also ends on whole rows, where a row cut through its
// title would read as a row with only its second line.

/** A section of the side tab under Work, as tall as the tab lets it be. */
export interface Shelf extends Section {
  /**
   * The section's height with every row shown, in points, as of its last render's data; 0 while
   * it is left out.
   */
  height(): number;
  /** The section's height within `cap` points that shows whole rows; see {@link shelfFit}. */
  fit(cap: number): number;
  /** Draws the section `height` points tall, a {@link fit}, or all of it; its rows scroll in it. */
  render(view: View, props: PanelProps, height?: number): UiNode | null;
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
 * header keeps under it the space the rule's band keeps above it, apart from the island's edge or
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
 * least one row, else its whole height when it shows no rows. Its scroll then moves by whole rows
 * between its ends, so neither end cuts a row.
 */
export function shelfFit(cap: number, collapsed: boolean, rows: number, note: boolean): number {
  let shown = collapsed ? 0 : rows;
  while (shown > 1 && shelfHeight(false, shown, note) > cap) shown--;
  return shelfHeight(collapsed, shown, note);
}

/**
 * The most each shelf may take of a tab `height` points tall: the tab hands its height out in
 * equal shares among Work and the shelves until one has all it needs, as the old style sheet's
 * grid did. Work's `work` points are its need when known, such as while it lists nothing; else it
 * claims a whole share.
 */
export function shelfCaps(height: number, needs: readonly number[], work = Infinity): number[] {
  const all = [...needs, work];
  const caps = all.map(() => 0);
  let left = Math.max(0, height);
  let claimants = all.length;
  const order = all.map((need, index) => ({ need, index })).sort((a, b) => a.need - b.need);
  for (const { need, index } of order) {
    const give = Math.min(need, left / claimants);
    caps[index] = give;
    left -= give;
    claimants--;
  }
  return caps.slice(0, needs.length);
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

/**
 * A shelf: the rule across the tab when `ruled`, the header, whose press collapses or expands the
 * section, and under it the rows or a note, scrolling when `height` is less than the `natural`
 * height that shows them all.
 */
export function shelf(
  view: View,
  header: ShelfHeaderInput,
  body: UiNode[],
  size: { readonly height: number | undefined; readonly natural: number }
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
  if (!header.collapsed && body.length > 0) {
    children.push(
      ui.col(
        {
          key: `${header.key}:rows`,
          w: 'full',
          grow: 1,
          shrink: true,
          minH: 0,
          gap: ROW_GAP,
          px: 8,
          pb: BOTTOM,
          scrollY: true
        },
        body
      )
    );
  }
  return ui.frame(
    {
      key: header.key,
      role: 'group',
      label: header.label,
      direction: 'col',
      w: 'full',
      h: size.height ?? size.natural,
      shrink: false,
      gap: HEAD_GAP,
      ...(header.ruled
        ? { pt: RULE_PAD, border: 'border-weak', borderSides: [RULE, 0, 0, 0] }
        : { pt: RULE + RULE_PAD }),
      // A header alone keeps the space under it that `shelfHeight` counts.
      ...(children.length === 1 ? { pb: RULE_PAD } : {})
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

/** The pin or unpin button's size, and its glyph's. */
const BUTTON = 20;
const BUTTON_GLYPH = 16;

/**
 * A session as the old shelves drew it, on two 16-point lines 6 apart: the project's tile and the
 * title, then the key hint; under the title the project and the worktree icon, then the marker
 * and the age. Another machine's session shows the server icon in the inset under the tile. A
 * press anywhere opens the session; the pin or unpin button shows over the age while the row is
 * hovered, beside the row's own press.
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
        projectAvatar('avatar', look, 16),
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
  return ui.box({ key: entry.key, w: 'full', hoverGroup: true }, [row, action]);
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
