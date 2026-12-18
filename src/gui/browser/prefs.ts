import type { Win } from '../kit/window.js';
import type { MachinePick } from './machines.js';

// The browser's lasting choices, one value for the app (`browser` in plugin.toml). Only the
// project picker's choice lives here: the view, search and selection start over with every open.

/** What the `browser` store holds. */
export interface BrowserPrefs {
  /**
   * What the user last picked in the project picker: `all` for every project, `project` for a
   * project, which the next open reads as the routed session's own. Absent follows the `scope`
   * plugin option.
   */
  pick?: 'all' | 'project';
}

/** The app's stored value of the browser's choices. */
export function browserPrefs(win: Win): StoreValue<BrowserPrefs> {
  return win.services.Store.Value<BrowserPrefs>('browser', {});
}

/** Whether the browser opens on every project: the user's last pick, else the `scope` option. */
export function opensOnAll(prefs: BrowserPrefs, scope: 'project' | 'all'): boolean {
  if (prefs.pick !== undefined) return prefs.pick === 'all';
  return scope === 'all';
}

/** The browser's project pick until the user picks: their last, else the `scope` option. */
export function firstPick(win: Win): MachinePick {
  return opensOnAll(browserPrefs(win).Get(), win.options.scope)
    ? { type: 'all' }
    : { type: 'routed' };
}
