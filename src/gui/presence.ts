import { type Rpc, serverPluginMissing } from './rpc.js';
import type { SessionsModel } from './sessions.js';

// Reports the window's open session tabs and its pins to every connected server, as the TUI
// does: auto-archive skips pinned sessions and cleanup keeps the worktrees of open ones. Entries
// expire on the server 15 minutes after a window stops reporting.

/** A burst of tab changes is reported once, this long after the last, in seconds. */
const PRESENCE_DELAY = 1;
/** Under the server's 15-minute presence expiry, with room for one missed report, in seconds. */
const HEARTBEAT = 5 * 60;
/** The most open sessions one `presence` call takes (`presence` in src/rpc.ts). */
const OPEN_LIMIT = 200;
/** The most pins one `presence` call takes (`presence` in src/rpc.ts). */
const PINNED_LIMIT = 500;

/** Starts reporting. Call it once in the window's setup. */
export function reportPresence(
  ctx: WindowContext,
  deps: { readonly rpc: Rpc; readonly sessions: SessionsModel }
): void {
  const Tabs = ctx.GetService('Tabs');
  const Servers = ctx.GetService('Servers');
  const Store = ctx.GetService('Store');
  // A reloaded plugin reports under the same id, replacing its own entry.
  const id = Store.Memory('presence.client', '');
  if (id.Get() === '') id.Set(`desktop-${ctx.GetService('System').RandomId()}`);
  const clientID = id.Get();
  const missing = new Set<string>();
  let pending: TaskHandle | undefined;
  let stopped = false;

  const send = () => {
    pending = undefined;
    if (stopped) return;
    const tabs = Tabs.List();
    for (const server of Servers.List()) {
      if (missing.has(server.key) || server.state !== 'ready') continue;
      const open = tabs
        .flatMap((tab) => (tab.server === server.key && tab.sessionId ? [tab.sessionId] : []))
        .slice(0, OPEN_LIMIT);
      const pinned = deps.sessions
        .pins()
        .flatMap((pin) => (pin.server === server.key ? [pin.sessionId] : []))
        .slice(0, PINNED_LIMIT);
      deps.rpc('presence', { clientID, pinned, open }, { server: server.key }).catch((error) => {
        if (serverPluginMissing(error)) missing.add(server.key);
      });
    }
  };
  const schedule = () => {
    if (pending !== undefined) task.cancel(pending);
    pending = task.delay(PRESENCE_DELAY, send);
  };
  const heartbeat = () => {
    if (stopped) return;
    schedule();
    task.delay(HEARTBEAT, heartbeat);
  };

  Tabs.Changed.Connect(schedule);
  Servers.Changed.Connect(schedule);
  // Pinned sessions are kept from auto-archive, so a new pin is reported without waiting.
  deps.sessions.pinsChanged.Connect(schedule);
  ctx.Disposing.Connect(() => {
    stopped = true;
  });
  heartbeat();
}
