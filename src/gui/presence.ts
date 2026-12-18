import { serverPluginMissing } from '../host/rpc-error.js';
import type { Win } from './kit/window.js';
import type { Pins } from './pins.js';

// The window's open session tabs, reported to each server the way a TUI reports its open
// sessions (`installMaintenance` in src/settings/maintenance.ts), so auto-archive and worktree
// cleanup treat a session open in a Desktop tab as open. Each server also gets the window's pins
// on it (src/gui/pins.ts), which auto-archive and cleanup treat as pinned, as a TUI's.

/** A burst of tab changes is reported once, this long after the last, as the TUI does. */
const PRESENCE_DELAY = 1000;
/** Under the server's 15-minute presence expiry, with room for one missed report, as the TUI. */
const HEARTBEAT = 5 * 60_000;
/** The most open sessions one `presence` call takes (`presence` in src/rpc.ts). */
const OPEN_LIMIT = 200;
/** The most pins one `presence` call takes (`presence` in src/rpc.ts). */
const PINNED_LIMIT = 500;

/**
 * Reports the window's open session tabs and its pins to every server the window lists: once a
 * burst of changes settles, and on a heartbeat. A server that answers without the server half is
 * left out until the window reloads. Stops with the window, so a closed window's entries expire
 * on the server after 15 minutes.
 */
export function reportPresence(win: Win, pins: Pick<Pins, 'ids'>): void {
  const { Servers, Store, System, Tabs } = win.services;
  // The window's presence id. Hot state is the window's own and survives its reloads, so a
  // reloaded window replaces its entry instead of leaving one that expires only after 15
  // minutes. `Store.Memory` would too, but it is one value per plugin for every window of it.
  let clientID = `desktop-${System.RandomId()}`;
  win.ctx.BindHotState(
    () => clientID,
    (saved: unknown) => {
      if (typeof saved === 'string' && saved !== '') clientID = saved;
    }
  );
  const missing = new Set<string>();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** The session ids with a tab of their own on a server, in strip order. */
  const openOn = (server: string) =>
    Tabs.List().flatMap((tab) =>
      tab.server === server && tab.sessionId !== undefined ? [tab.sessionId] : []
    );

  /** Sends each server the sessions open on it. Failures wait for the next change or heartbeat. */
  const send = () => {
    timer = undefined;
    if (stopped) return;
    for (const { key } of Servers.List()) {
      if (missing.has(key)) continue;
      const open = openOn(key).slice(0, OPEN_LIMIT);
      const pinned = pins.ids(key).slice(0, PINNED_LIMIT);
      win.rpc.call('presence', { clientID, pinned, open }, { server: key }).catch((error) => {
        if (serverPluginMissing(error)) missing.add(key);
      });
    }
  };
  /** Sends once the current burst of changes settles. */
  const schedule = () => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(send, PRESENCE_DELAY);
  };

  // One key per set of open tabs, pins and servers: a change of it reports the new set. Never
  // empty, so a window with no tabs reports too.
  let reported: string | undefined;
  /** Schedules a report when the set to report changed. */
  const follow = () => {
    const key =
      Servers.List()
        .map(
          ({ key: server }) => `${server}:${openOn(server).join(',')}:${pins.ids(server).join(',')}`
        )
        .join('\n') || 'none';
    if (key === reported) return;
    reported = key;
    schedule();
  };
  follow();
  Tabs.Changed.Connect(follow);
  Servers.Changed.Connect(follow);
  // The pins' ids come from their store, which another window may change too.
  Store.Value('pins', {}).Changed.Connect(follow);
  const heartbeat = setInterval(schedule, HEARTBEAT);
  win.ctx.Disposing.Connect(() => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(heartbeat);
  });
}
