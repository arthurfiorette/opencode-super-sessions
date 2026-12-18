import type { Win } from '../kit/window.js';

// The side tab's lasting choices, one value for the app (`side` in plugin.toml). Older versions
// stored `workFolded` and `scope` here too; nothing reads them any more, and a write keeps them.

/** What the `side` store holds. */
export interface SidePrefs {
  /** Whether the Working section is collapsed to its header. Absent expands it, as the app's does. */
  workingCollapsed?: boolean;
  /** Whether the Pinned section is collapsed to its header. Absent expands it. */
  pinnedCollapsed?: boolean;
  /** The side region's width the user last left the tab at, in points. Absent until then. */
  width?: number;
}

/** A section whose collapsed state the store keeps. */
export type ShelfName = 'working' | 'pinned';

/** The side tab's stored choices; see {@link sidePrefs}. */
export interface SidePrefsStore {
  /** Whether a section shows collapsed. */
  collapsed(shelf: ShelfName): boolean;
  /** Collapses or expands a section in every session and window, and keeps the choice. */
  setCollapsed(shelf: ShelfName, collapsed: boolean): void;
  /** The width the user left the side region at while the tab showed, if they changed it. */
  width(): number | undefined;
  /** Keeps the width the user left the side region at. */
  setWidth(width: number): void;
  /** Moves whenever the stored value changed. */
  version(): number;
}

/** The field of each section's choice. */
const FIELDS = { working: 'workingCollapsed', pinned: 'pinnedCollapsed' } as const;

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
    width() {
      const width = store.Get().width;
      return typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : undefined;
    },
    setWidth(width) {
      store.Set({ ...store.Get(), width: Math.round(width) });
    },
    version: () => store.Version()
  };
}
