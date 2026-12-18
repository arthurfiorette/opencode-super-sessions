import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import type { ProjectLook } from './activity.js';
import type { Section } from './section.js';
import { type ShelfEntry, shelfAge } from './working.js';

// What the Pinned and Working sections share: the header and the rows of the app sidebar's
// Running shelf (`render_section_header` in packages/desktop/apps/desktop/src/shell/navigation/
// list/section.rs and `render_session_row` in shell/navigation/row.rs at v2.6.4), under a rule
// across the tab, each section's rows scrolling on their own below its header.

/** A section of the side tab under Work, whose height the tab caps. */
export interface Shelf extends Section {
  /** The section's height with every row shown, in points, as of its last render's data. */
  height(): number;
  /** Draws the section, its rows scrolling past `cap` points. */
  render(view: View, props: PanelProps, cap?: number): UiNode | null;
}

/** The rule's and the header's band, and the space under the rows. */
const RULE_PAD = 6;
const HEAD = 28;
const HEAD_GAP = 4;
const BOTTOM = 8;
/** A two-line row and the gap between rows (`TWO_LINE_H` in shell/navigation/row/design.rs:13). */
export const ROW = 47;
const ROW_GAP = 3;
/** The height of the line a section shows with no rows. */
const NOTE = 16;

/** The height of a shelf: its header, then `rows` rows or, with none, `note` lines. */
export function shelfHeight(collapsed: boolean, rows: number, note: boolean): number {
  const head = 1 + RULE_PAD + HEAD;
  if (collapsed) return head + RULE_PAD;
  if (rows === 0) return head + (note ? HEAD_GAP + NOTE : 0) + BOTTOM;
  return head + HEAD_GAP + rows * ROW + (rows - 1) * ROW_GAP + BOTTOM;
}

/**
 * The most each shelf may take of a tab `height` points tall: the tab hands its height out in
 * equal shares among Work and the shelves until a shelf has all it needs, and Work, whose length
 * the tab does not know, always takes a share. So a short shelf shows whole and long ones split
 * what is left, each scrolling its own rows.
 */
export function shelfCaps(height: number, needs: readonly number[]): number[] {
  const caps = needs.map(() => 0);
  let left = Math.max(0, height);
  let claimants = needs.length + 1;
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
export interface ShelfHeaderInput {
  readonly key: string;
  readonly label: string;
  /** The rows, counted in a badge after the label while collapsed. */
  readonly count: number;
  readonly collapsed: boolean;
  readonly toggle: () => void;
  /** Drawn at the header's end, such as "All sessions…". */
  readonly end?: UiNode | undefined;
}

/**
 * A shelf: the rule across the tab, the header, whose press collapses or expands the section,
 * and under it the rows or a note, scrolling past `cap`.
 */
export function shelf(
  view: View,
  header: ShelfHeaderInput,
  body: UiNode[],
  cap: number | undefined
): UiNode {
  const head = ui.row({ key: `${header.key}:head`, w: 'full', gap: 4, align: 'center', px: 8 }, [
    ui.row(
      {
        key: `${header.key}:toggle`,
        role: 'button',
        label: header.label,
        grow: 1,
        shrink: true,
        minW: 0,
        h: HEAD,
        pl: 8,
        pr: 4,
        gap: 4,
        align: 'center',
        radius: 4,
        hover: 'surface-hover',
        hoverTransition: 'instant',
        hoverGroup: true,
        onPress: view.Handler(header.toggle)
      },
      [
        ui.text(header.label, {
          size: 13,
          weight: 530,
          lineHeight: 16,
          color: 'text-muted',
          hoverGroupColor: 'text-base',
          truncate: true,
          shrink: true
        }),
        header.collapsed && header.count > 0
          ? ui.row(
              {
                key: `${header.key}:count`,
                h: 14,
                minW: 14,
                px: 4,
                ml: 2,
                radius: 7,
                fill: 'surface-3',
                center: true
              },
              [
                ui.text(String(header.count), {
                  size: 10,
                  weight: 530,
                  lineHeight: 10,
                  color: 'text-faint',
                  tabular: true
                })
              ]
            )
          : null
      ]
    ),
    header.end ?? null
  ]);
  const children: UiNode[] = [head];
  if (!header.collapsed && body.length > 0) {
    const rows =
      cap === undefined ? undefined : Math.max(0, cap - (1 + RULE_PAD + HEAD + HEAD_GAP));
    children.push(
      ui.col(
        {
          key: `${header.key}:rows`,
          w: 'full',
          gap: ROW_GAP,
          px: 8,
          pb: BOTTOM,
          scrollY: true,
          ...(rows === undefined ? {} : { maxH: rows })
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
      gap: HEAD_GAP,
      pt: RULE_PAD,
      ...(header.collapsed ? { pb: RULE_PAD } : {}),
      border: 'border-weak',
      borderSides: [1, 0, 0, 0]
    },
    children
  );
}

/** The muted line a shelf shows with nothing to list. */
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
export interface ShelfRowInput {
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

/** A folder's last part, which names a session's place before its projects are read. */
function folderName(directory: string): string {
  return (
    directory
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? directory
  );
}

/**
 * The marker at the end of a row's title line, as the app's sidebar draws one: a dot in the
 * warning color while it waits, the spinner while it runs, a dot in the accent color while it is
 * unread, else nothing. The plugin draws its spinner in the warning yellow, as its other surfaces
 * do. The tooltip says which.
 */
function marker(win: Win, entry: ShelfEntry): UiNode | null {
  const status = { key: 'status', w: 16, h: 16, center: true, role: 'img' } as const;
  const dot = (label: string, fill: Color) =>
    ui.box({ ...status, label, help: label }, [ui.box({ w: 7, h: 7, radius: 3.5, fill })]);
  if (entry.waiting !== undefined) {
    return dot(win.t(`browser.waiting.${entry.waiting}`), 'status-warning');
  }
  if (entry.attention === 'running') {
    const label = win.t('browser.running');
    // The app's loader takes no color (`loader` in packages/desktop/crates/opencode-plugin-
    // runtime/src/ui_nodes.rs:117 at v2.6.4), so the arc is a ring's two sides, turning.
    return ui.box({ ...status, label, help: label }, [
      ui.frame({
        key: 'spinner',
        w: 12,
        h: 12,
        radius: 6,
        border: 'status-warning',
        borderSides: [1.5, 1.5, 0, 0],
        loop: 'spin:0.8'
      })
    ]);
  }
  if (entry.attention === 'unread') return dot(win.t('browser.unread'), 'accent');
  return null;
}

/**
 * A session as the sidebar's Running shelf draws it, on two lines: the title, the key hint and
 * the state marker; under it the machine of a session on another one, the project, the worktree
 * icon and the age. A press anywhere opens the session; the pin or unpin button shows over the
 * row's end while it is hovered, beside the row's own press.
 */
export function shelfRow(win: Win, view: View, input: ShelfRowInput): UiNode {
  const { entry } = input;
  const title = entry.title || win.t('browser.untitled');
  const place: UiNode[] = [];
  const meta = { size: 11, weight: 440, lineHeight: 16, color: 'text-faint' } as const;
  if (input.machine !== undefined) {
    place.push(ui.text(input.machine, { ...meta, key: 'machine', noWrap: true, maxW: 112 }));
    place.push(ui.text('/', { ...meta, key: 'slash', color: 'icon-weaker' }));
  }
  place.push(
    ui.text(input.project?.name ?? folderName(entry.directory), {
      ...meta,
      key: 'project',
      truncate: true,
      shrink: true,
      dir: 'auto'
    })
  );
  if (input.project !== undefined && inWorktree(input.project.root, entry.directory)) {
    place.push(
      ui.icon('outline-worktree', {
        key: 'worktree',
        size: 12,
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
  const row = ui.row(
    {
      key: 'row',
      role: 'button',
      label: title,
      selected: input.current,
      w: 'full',
      minH: ROW,
      px: 8,
      py: 6,
      radius: 6,
      hover: input.current ? 'surface-press' : 'surface-hover',
      hoverTransition: 'instant',
      onPress: view.Handler(input.open)
    },
    [
      ui.col({ key: 'lines', grow: 1, shrink: true, minW: 0, gap: 3 }, [
        ui.row({ key: 'line1', w: 'full', h: 16, gap: 6, align: 'center' }, [
          ui.text(title, {
            key: 'title',
            size: 13,
            weight: 'medium',
            lineHeight: 16,
            color: input.current ? 'text-base' : 'text-chrome',
            truncate: true,
            grow: 1,
            shrink: true,
            dir: 'auto'
          }),
          input.hint ?? null,
          marker(win, entry)
        ]),
        ui.row({ key: 'line2', w: 'full', h: 16, gap: 8, align: 'center' }, [
          ui.row({ key: 'where', grow: 1, shrink: true, minW: 0, gap: 5, align: 'center' }, place),
          ui.text(age, { ...meta, key: 'age', tabular: true, noWrap: true })
        ])
      ])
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
      ui.iconButton({
        key: 'action',
        icon: input.action.icon,
        size: 'small',
        label: input.action.label,
        help: input.action.label,
        onPress: view.Handler(input.action.run)
      })
    ]
  );
  return ui.box({ key: entry.key, w: 'full', hoverGroup: true }, [row, action]);
}

/** The machine name a row shows: none while one server is listed, nor for this machine's. */
export function machineTag(
  machine: { readonly name: string; readonly local: boolean; readonly builtin: boolean },
  machines: number
): string | undefined {
  return machines < 2 || machine.builtin || machine.local ? undefined : machine.name;
}
