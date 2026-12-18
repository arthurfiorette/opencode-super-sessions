import { serverPluginMissing } from '../host/rpc-error.js';
import type { SessionRefView } from '../rpc.js';
import { createSidebarState, type SidebarController } from '../sidebar-state.js';
import { CALL_TIMEOUT, type ForgeQueue } from './forge-queue.js';
import type { Win } from './kit/window.js';

// One fetcher per session for every surface of the window that shows its refs (the header, the
// Work lists, the composer pill), so they agree and ask the server once. It lives in setup, not
// in module state. A render has no way to say it went away, so a session is read from its first
// `read` until its tab closed.

/** How often the routed session's refs are refreshed from the forge. */
const REFRESH_INTERVAL = 60_000;

/** A run ending is when the agent may have opened, pushed or merged something. */
const RUN_ENDS = [
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted'
] as const;

/** The session whose refs to read, and where to ask. */
export interface SessionTarget {
  /** The key of the session's server. */
  readonly server: string;
  readonly sessionID: string;
  /** The session's directory, whose Location answers for it. */
  readonly directory: string;
}

/**
 * A session's refs as the window shows them.
 * - `loading`: nothing has answered yet.
 * - `ready`: `view` is the latest answer; undefined when the server knows no refs for it.
 * - `unavailable`: the session's server runs no server half of this plugin, so there are no refs
 *   to show.
 * - `error`: the first read failed for another reason. The next answer that comes in, from a
 *   session event, the minute's refresh or a reload, replaces it.
 */
export interface RefsState {
  readonly status: 'loading' | 'ready' | 'unavailable' | 'error';
  readonly view: SessionRefView | undefined;
}

/** The shared refs of sessions; see {@link createRefsStore}. */
export interface RefsStore {
  /**
   * A session's refs, cached first and then refreshed from the forge, again after every run of
   * the session and, while the window shows it, every minute. Safe in a render: it never waits.
   * Undefined without a target. Put {@link version} in the memo version of what draws it.
   */
  read(target: SessionTarget | undefined): RefsState | undefined;
  /**
   * Moves whenever the state of `target`'s session changes, or of any session without one, after
   * which the window redraws. A surface of one session passes it, so another session's answer
   * does not rebuild it.
   */
  version(target?: SessionTarget): number;
  /**
   * Asks for a session's refs again, such as after the window linked or unlinked something, when
   * something read them. Resolves once the answer is in.
   */
  reload(target: SessionTarget): Promise<void>;
  /** The window's queue of forge-bound calls, for the readers' own `pull.details`. */
  readonly queue: ForgeQueue;
}

/** What one read session holds. */
interface Entry {
  readonly target: SessionTarget;
  readonly controller: SidebarController;
  state: RefsState;
  /** Moves with {@link state}, and differs between two entries of one session. */
  version: number;
  /** When its refs were last asked of the forge. */
  refreshedAt: number;
}

/** The cache key of a session: sessions are unique per server only. */
export function sessionKey(server: string, sessionID: string): string {
  return `${server}\n${sessionID}`;
}

/**
 * Creates the store. Call it once in setup. `queue` is the window's queue of forge-bound calls,
 * which the store's refreshes and the readers' `pull.details` share. `cached` gives refs another
 * part of the window already holds for a session, such as the browser's lists: a session's first
 * read shows them at once while the store asks again.
 */
export function createRefsStore(
  win: Win,
  queue: ForgeQueue,
  cached: (target: SessionTarget) => SessionRefView | undefined = () => undefined
): RefsStore {
  const { Sessions, Tabs } = win.services;
  const changed = win.ctx.CreateSignal<[]>();
  const entries = new Map<string, Entry>();
  // Entry versions come from one counter, so a session read again never repeats an old one.
  let versions = 0;

  /**
   * Starts reading a session's refs. `shown` is what the window draws for the session already,
   * which stays on screen until the first answer.
   */
  const open = (key: string, target: SessionTarget, shown?: RefsState): Entry => {
    /** Replaces the entry's state and redraws, unless the entry closed meanwhile. */
    const publish = (state: RefsState) => {
      if (entries.get(key) !== entry) return;
      entry.state = state;
      entry.version = ++versions;
      changed.Fire();
    };
    /**
     * One RPC call. Marks the session unavailable when its server has no server half, and
     * failed when nothing answered for it yet, so no surface waits on it forever. A `refresh`
     * waits on the forge, so it takes its turn in the window's {@link ForgeQueue}.
     */
    const call = async (method: 'refs' | 'refresh') => {
      /** The call itself, with the forge's longer timeout for a `refresh`. */
      const ask = () =>
        win.rpc.call(
          method,
          { sessionIDs: [target.sessionID] },
          target,
          method === 'refresh' ? CALL_TIMEOUT : undefined
        );
      try {
        if (method === 'refresh') entry.refreshedAt = Date.now();
        const answer = await (method === 'refresh' ? queue.run(target.server, ask) : ask());
        return answer[target.sessionID];
      } catch (error) {
        if (serverPluginMissing(error)) publish({ status: 'unavailable', view: undefined });
        else if (entry.state.status === 'loading') publish({ status: 'error', view: undefined });
        throw error;
      }
    };
    const seed = cached(target);
    const entry: Entry = {
      target,
      controller: createSidebarState(
        { refs: () => call('refs'), refresh: () => call('refresh') },
        (view) => publish({ status: 'ready', view })
      ),
      // A copy: the answers replace what the store holds, never what another part lent it.
      state:
        shown ??
        (seed === undefined
          ? { status: 'loading', view: undefined }
          : { status: 'ready', view: structuredClone(seed) }),
      version: ++versions,
      refreshedAt: 0
    };
    entries.set(key, entry);
    // The first read comes from a render, which may not start a request itself.
    task.defer(() => void entry.controller.show(target.sessionID));
    return entry;
  };

  /** Stops reading a session. Its answers still under way are dropped. */
  const close = (key: string) => {
    const entry = entries.get(key);
    if (entry === undefined) return;
    entries.delete(key);
    entry.controller.dispose();
  };

  /** The entry of the session the window shows, if it is read. */
  const routedEntry = (): Entry | undefined => {
    const routed = Sessions.Routed();
    return routed === null ? undefined : entries.get(sessionKey(routed.serverId, routed.id));
  };

  // Link changes write the session's metadata; the cached answer has them at once.
  win.events.on('session.metadata.updated', (event) => {
    const entry = entries.get(sessionKey(event.server, event.data.sessionID));
    if (entry !== undefined) void entry.controller.show(entry.target.sessionID);
  });
  for (const type of RUN_ENDS) {
    win.events.on(type, (event) => {
      void entries.get(sessionKey(event.server, event.data.sessionID))?.controller.refresh();
    });
  }

  /**
   * Ends the reads of every session the window no longer shows: one without a tab that is not
   * the routed one, which Home and a draft show without a tab of its own.
   */
  const prune = () => {
    const open = new Set<string>();
    for (const tab of Tabs.List()) {
      if (tab.sessionId !== undefined) open.add(sessionKey(tab.server, tab.sessionId));
    }
    const routed = Sessions.Routed();
    if (routed !== null) open.add(sessionKey(routed.serverId, routed.id));
    for (const key of [...entries.keys()]) if (!open.has(key)) close(key);
  };
  // A closed tab changes the tabs and the route, in an order the app does not promise.
  Tabs.Changed.Connect(prune);
  Sessions.RoutedChanged.Connect(prune);

  // Only the session on screen is refreshed by the clock; another tab's catches up when the
  // window shows it. A server without the server half answers every minute the same way, so it
  // is left alone until a session event or a reload asks again.
  /** Refreshes the routed session's refs when the last refresh is {@link REFRESH_INTERVAL} old. */
  const refreshRouted = () => {
    const entry = routedEntry();
    if (entry === undefined || entry.state.status === 'unavailable') return;
    if (Date.now() - entry.refreshedAt >= REFRESH_INTERVAL) void entry.controller.refresh();
  };
  const timer = setInterval(refreshRouted, REFRESH_INTERVAL);
  Sessions.RoutedChanged.Connect(refreshRouted);

  win.ctx.Disposing.Connect(() => {
    clearInterval(timer);
    for (const key of [...entries.keys()]) close(key);
  });

  return {
    queue,
    read(target) {
      if (target === undefined) return undefined;
      const key = sessionKey(target.server, target.sessionID);
      const known = entries.get(key);
      if (known === undefined) return open(key, target).state;
      if (known.target.directory === target.directory) return known.state;
      // A session that moved to another directory is asked at its new Location, and keeps its
      // refs on screen meanwhile.
      close(key);
      return open(key, target, known.state).state;
    },
    version: (target) =>
      target === undefined
        ? changed.Version()
        : (entries.get(sessionKey(target.server, target.sessionID))?.version ?? 0),
    reload(target) {
      const entry = entries.get(sessionKey(target.server, target.sessionID));
      return entry?.controller.show(target.sessionID) ?? Promise.resolve();
    }
  };
}
