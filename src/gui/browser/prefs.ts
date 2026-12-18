import type { Win } from '../kit/window.js';
import type { MachinePick } from './machines.js';

// The browser's lasting choices, one value for the app (`browser` in plugin.toml). Only the
// project picker's choice lives here: the view, search and selection start over with every open.

/** What the `browser` store holds. */
export interface BrowserPrefs {
  /**
   * What the user last picked in the project picker: `all` for every project, `project` for a
   * project, which the next open reads as the routed session's own. Absent follows `rail`, then
   * `allProjects`, then the `scope` plugin option.
   */
  pick?: 'all' | 'project';
  /** The same choice as the project rail before the picker stored it. Read, never written. */
  rail?: 'all' | 'project';
  /** The scope switch's pick, from before the rail: true for all projects. Read, never written. */
  allProjects?: boolean;
}

/** The app's stored value of the browser's choices. */
export function browserPrefs(win: Win): StoreValue<BrowserPrefs> {
  return win.services.Store.Value<BrowserPrefs>('browser', {});
}

/**
 * Whether the browser opens on every project: the user's last pick, else their pick of the older
 * rail or scope switch, else the `scope` plugin option.
 */
export function opensOnAll(prefs: BrowserPrefs, scope: 'project' | 'all'): boolean {
  const pick = prefs.pick ?? prefs.rail;
  if (pick !== undefined) return pick === 'all';
  if (prefs.allProjects !== undefined) return prefs.allProjects;
  return scope === 'all';
}

/** The browser's project pick until the user picks: their last, else the `scope` option. */
export function firstPick(win: Win): MachinePick {
  return opensOnAll(browserPrefs(win).Get(), win.options.scope)
    ? { type: 'all' }
    : { type: 'routed' };
}
