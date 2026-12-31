import type { Win } from '../kit/window.js';

// The side tab's lasting choices, one value for the app (`side` in plugin.toml). A write spreads
// the stored value, so fields other versions of the plugin keep there (`workFolded`, `scope`,
// `width`) survive it.

/** How many sessions the store remembers sizing; the oldest go first. */
const SIZED_LIMIT = 500;

/** What the `side` store holds. */
interface SidePrefs {
  /** Whether the Working section is collapsed to its header. Absent expands it, as the app's does. */
  workingCollapsed?: boolean;
  /** Whether the Pinned section is collapsed to its header. Absent expands it. */
  pinnedCollapsed?: boolean;
  /**
   * The sessions the tab set the side region's width in, oldest first, so a reload or another
   * window never sets it again over the user's drag.
   */
  sized?: string[];
  /**
   * The height of the shelves' pane under Work, in points, as the user dragged the divider.
   * Absent until a drag.
   */
  shelves?: number;
  /** The Working rows' keys as the user last dragged them into order. Absent until a drag. */
  workingOrder?: string[];
}

/** A section whose collapsed state the store keeps. */
type ShelfName = 'working' | 'pinned';

/** The side tab's stored choices; see {@link sidePrefs}. */
export interface SidePrefsStore {
  /** Whether a section shows collapsed. */
  collapsed(shelf: ShelfName): boolean;
  /** Collapses or expands a section in every session and window, and keeps the choice. */
  setCollapsed(shelf: ShelfName, collapsed: boolean): void;
  /** Whether the tab already set the side region's width in a session. */
  sized(sessionID: string): boolean;
  /** Remembers that the tab set the side region's width in a session. */
  markSized(sessionID: string): void;
  /** The height of the shelves' pane, in points; undefined until the user drags the divider. */
  shelves(): number | undefined;
  /**
   * Keeps the height of the shelves' pane, for every session and window; undefined forgets the
   * drag, so the pane fits what it lists again.
   */
  setShelves(points: number | undefined): void;
  /** The Working rows' keys in the user's order; none until a drag. */
  workingOrder(): readonly string[];
  /** Keeps the order of the Working rows, for every session and window. */
  setWorkingOrder(keys: readonly string[]): void;
  /** Moves whenever the stored value changed. */
  version(): number;
}

/** The field of each section's choice. */
const FIELDS = { working: 'workingCollapsed', pinned: 'pinnedCollapsed' } as const;

/** The strings of a stored list, or none when the value is not a list. */
function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

/** The side tab's stored choices, over the app's `side` store. Call it once in setup. */
export function sidePrefs(win: Win): SidePrefsStore {
  const store = win.services.Store.Value<SidePrefs>('side', {});
  // A store write fires no redraw by itself.
  const changed = win.ctx.CreateSignal<[]>();
  store.Changed.Connect(() => changed.Fire());
  return {
    collapsed: (shelf) => store.Get()[FIELDS[shelf]] === true,
    setCollapsed(shelf, collapsed) {
      // Read fresh, so another window's choice for the other section stays.
      const next = { ...store.Get() };
      if (collapsed) next[FIELDS[shelf]] = true;
      else delete next[FIELDS[shelf]];
      store.Set(next);
    },
    sized: (sessionID) => stringsOf(store.Get().sized).includes(sessionID),
    markSized(sessionID) {
      const current = store.Get();
      const sized = stringsOf(current.sized);
      if (sized.includes(sessionID)) return;
      store.Set({ ...current, sized: [...sized, sessionID].slice(-SIZED_LIMIT) });
    },
    shelves() {
      const points: unknown = store.Get().shelves;
      return typeof points === 'number' && Number.isFinite(points) && points >= 0
        ? points
        : undefined;
    },
    setShelves(points) {
      const { shelves, ...rest } = store.Get();
      if (shelves === points) return;
      store.Set(points === undefined ? rest : { ...rest, shelves: points });
    },
    workingOrder: () => stringsOf(store.Get().workingOrder),
    setWorkingOrder: (keys) => store.Set({ ...store.Get(), workingOrder: [...keys] }),
    version: () => store.Version()
  };
}
