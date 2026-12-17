import type { SessionRefView } from '../rpc.js';
import { createSidebarState, type SidebarController } from '../sidebar-state.js';
import type { ForgeLine } from './forge-line.js';
import { type Rpc, serverPluginMissing } from './rpc.js';

// One fetcher per session for every surface that shows its refs (the header, the side tab's Work
// section, the composer pill), so they agree and ask the server once. Renders read the cached
// state synchronously; the calls run in tasks, and every answer fires one signal whose version
// the surfaces put in their memos.

/** How often a session's refs are refreshed from the forge while something shows them, in seconds. */
const REFRESH_INTERVAL = 60;
/** A session read within this long counts as shown, in milliseconds. */
const SHOWN_FOR = 2 * REFRESH_INTERVAL * 1000;
/** A session nothing read for this long is forgotten, in milliseconds. */
const FORGET_AFTER = 10 * 60_000;

/** A run ending is when the agent may have opened, pushed or merged something. */
const RUN_ENDS = new Set([
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted'
]);

/** The session whose refs to read, and where to ask. */
export interface Target {
  /** Its server's `ServerInfo.key`. */
  readonly server: string;
  readonly sessionId: string;
  /** The session's directory, whose Location answers for it. */
  readonly directory: string;
}

/**
 * A session's refs as the window shows them.
 * - `loading`: nothing has answered yet.
 * - `ready`: `view` is the latest answer; undefined when the server knows no refs for it.
 * - `unavailable`: the session's server runs no server half of this plugin.
 * - `error`: the first read failed for another reason; the next answer replaces it.
 */
export interface RefsState {
  readonly status: 'loading' | 'ready' | 'unavailable' | 'error';
  readonly view: SessionRefView | undefined;
}

/** The shared refs of sessions; see {@link createRefsStore}. */
export interface RefsStore {
  /**
   * A session's refs, safe in a render: the cached state, while the first read of a session
   * starts its fetcher in a task. Undefined without a target.
   */
  read(target: Target | undefined): RefsState | undefined;
  /** Changes with every answer: put it in a memo's version. */
  version(): number;
  /** Asks for a session's refs again, such as after a link changed. Resolves once it answered. */
  reload(target: Target): Promise<void>;
  /** Refetches a session's refs from the forges and its git checkout. Rejects when that failed. */
  refresh(target: Target): Promise<SessionRefView | undefined>;
}

/** What one read session holds. */
interface Entry {
  target: Target;
  state: RefsState;
  controller: SidebarController;
  readAt: number;
}

/** The cache key of a session: sessions are unique per server only. */
export function targetKey(target: Pick<Target, 'server' | 'sessionId'>): string {
  return `${target.server}\n${target.sessionId}`;
}

/** Creates the store. Call it once in the window's setup. */
export function createRefsStore(input: {
  readonly rpc: Rpc;
  readonly line: ForgeLine;
  readonly server: ServerService;
  readonly signal: ScriptSignal;
}): RefsStore {
  const { rpc, line, signal } = input;
  const entries = new Map<string, Entry>();

  /** Sets a session's state and redraws what reads it. */
  const publish = (entry: Entry, state: RefsState) => {
    entry.state = state;
    signal.Fire();
  };

  /** Opens a session's fetcher. Its first read runs once the current render is done. */
  function open(target: Target): Entry {
    const place = { server: target.server, directory: target.directory };
    // Filled in below; the calls only run once the entry exists.
    const entry = { target, readAt: Date.now() } as Entry;
    const call = async (method: 'refs' | 'refresh') => {
      try {
        const ask = () => rpc(method, { sessionIDs: [target.sessionId] }, place);
        const answer = await (method === 'refresh' ? line.run(target.server, ask) : ask());
        return answer[target.sessionId];
      } catch (error) {
        if (serverPluginMissing(error)) publish(entry, { status: 'unavailable', view: undefined });
        else if (entry.state.status === 'loading')
          publish(entry, { status: 'error', view: undefined });
        throw error;
      }
    };
    entry.state = { status: 'loading', view: undefined };
    entry.controller = createSidebarState(
      { refs: () => call('refs'), refresh: () => call('refresh') },
      (view) => publish(entry, { status: 'ready', view })
    );
    task.defer(() => void entry.controller.show(target.sessionId));
    return entry;
  }

  /** Refreshes every shown session, and forgets the ones nothing read for a while. */
  const tick = () => {
    const now = Date.now();
    for (const [key, entry] of entries) {
      if (now - entry.readAt > FORGET_AFTER) {
        entry.controller.dispose();
        entries.delete(key);
      } else if (now - entry.readAt <= SHOWN_FOR && entry.state.status !== 'unavailable') {
        void entry.controller.refresh();
      }
    }
    task.delay(REFRESH_INTERVAL, tick);
  };
  task.delay(REFRESH_INTERVAL, tick);

  // Link changes write the session's metadata, and the cached answer has them at once; a run's
  // end may have changed a pull request, so that one asks the forge.
  input.server.OnEvent('session.', { server: '*' }).Connect((event) => {
    const sessionId: unknown = event.data?.sessionID;
    if (typeof sessionId !== 'string') return;
    const entry = entries.get(targetKey({ server: event.serverId, sessionId }));
    if (entry === undefined) return;
    if (event.type === 'session.metadata.updated') void entry.controller.show(sessionId);
    else if (RUN_ENDS.has(event.type)) void entry.controller.refresh();
  });

  return {
    read(target) {
      if (target === undefined) return undefined;
      const key = targetKey(target);
      let entry = entries.get(key);
      // A session that moved to another directory asks its new Location.
      if (entry !== undefined && entry.target.directory !== target.directory) {
        entry.controller.dispose();
        entry = undefined;
      }
      if (entry === undefined) {
        entry = open(target);
        entries.set(key, entry);
      }
      entry.readAt = Date.now();
      return entry.state;
    },
    version: () => signal.Version(),
    reload(target) {
      return entries.get(targetKey(target))?.controller.show(target.sessionId) ?? Promise.resolve();
    },
    async refresh(target) {
      const views = await line.run(target.server, () =>
        rpc(
          'refresh',
          { sessionIDs: [target.sessionId], force: true },
          { server: target.server, directory: target.directory }
        )
      );
      const view = views[target.sessionId];
      const entry = entries.get(targetKey(target));
      if (entry !== undefined) publish(entry, { status: 'ready', view });
      return view;
    }
  };
}
