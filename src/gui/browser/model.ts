import type { SessionInfo } from '@opencode/client';
import { liveSession } from '../../host/gui.js';
import { serverPluginMissing } from '../../host/rpc-error.js';
import {
  inScope,
  projectListFilters,
  sessionScope,
  wholeProject
} from '../../host/session-info.js';
import {
  createPageController,
  doneFactsWithFallback,
  type PageController,
  type PageData,
  type PageScope
} from '../../page/state.js';
import type { SearchScope } from '../../rpc.js';
import { CALL_TIMEOUT } from '../forge-queue.js';
import type { RpcTarget } from '../kit/rpc.js';
import type { Win } from '../kit/window.js';

// The browser's data for one server: the TUI's page controller (`src/page/state.ts`) bound to
// the window's client and RPC for that server, as `src/page/model.ts` binds it to the TUI's. The
// model lives as long as the window, from its first use on, so reopening the browser draws the
// cached lists at once and reloads them in the background when they are old or a session event
// changed them. A view (the dialog) attaches to the model of every server it lists while it
// shows, and merges their data. The side tab's Working section reads only `everyActive`.

/**
 * What one server's model lists: every project, the routed session's project (resolved from the
 * session, so a removed worktree still lists), or another project or directory.
 */
export type ProjectSelection =
  | { readonly type: 'all' }
  | { readonly type: 'routed' }
  | Exclude<SearchScope, { type: 'all' }>;

/** What a view lists on one server: the picked project over the routed session it opened on. */
export interface ListTarget {
  /** The routed session, whose project "this project" is; undefined on Home. */
  readonly origin: { readonly id: string; readonly directory: string } | undefined;
  readonly selection: ProjectSelection;
}

/** One server's sessions for every view of the window; see {@link createBrowserModel}. */
export interface BrowserModel {
  /** The server's key among the app's servers. */
  readonly server: string;
  /**
   * The lists, refs, Done facts and search as last published. A new object after every change,
   * never changed in place.
   */
  data(): Readonly<PageData>;
  /**
   * Moves whenever anything a read of this model answers changed (`data`, `missing`, `loading`,
   * `everyActive`, a session's running or waiting state), after which the window redraws. Put it
   * in the memo version of what draws from the model.
   */
  version(): number;
  /** Set once a call answered that this server runs no server half; its rows show no refs. */
  missing(): boolean;
  readonly controller: PageController;
  /** Whether the session or one of its subagents runs, by the app's live copy of them. */
  isRunning(sessionID: string): boolean;
  /** What the session waits on the user for, by the app's live copy of it. */
  waiting(sessionID: string): 'permission' | 'question' | undefined;
  /**
   * Brings the lists up to date for `target`. Lists of the same resolved scope stay on screen
   * and reload in the background when old, dirty or failed; another scope shows at once from
   * what the model holds and loads in the background. Resolves once the lists and their refs
   * settled, or at once when the lists are fresh. `force` reloads even fresh lists, as Retry does.
   */
  sync(target: ListTarget, force?: boolean): Promise<void>;
  /** A load runs, over the rows on screen when there are any. */
  loading(): boolean;
  /** Every project's active root sessions, once known; see {@link wantEveryActive}. */
  everyActive(): readonly SessionInfo[] | undefined;
  /** Asks for every project's active sessions unless a fresh list is in. */
  wantEveryActive(): void;
  /** Where the latest sync's RPCs go: the routed session's Location, else the default one. */
  rpcTarget(): RpcTarget;
  /** The scope the controller's search takes for the latest sync. */
  pageScope(): PageScope;
  /**
   * Counts a view on screen until the returned function runs. While one shows, session events
   * reload the lists; without one they only mark them stale for the next open.
   */
  attach(): () => void;
}

// A reload waits for a burst of session events to settle, like the TUI's.
const RELOAD_DELAY = 500;
// Reopening within this window shows the cached lists without asking the server again, as the
// TUI's browser does (FRESH_FOR in src/page/model.ts).
const FRESH_FOR = 30_000;
// Every project's active sessions asked for the project picker and the instant switch: the list's
// own page.
const EVERY_LIMIT = 200;
// The All scope's key among the cached scopes.
const ALL_SCOPE = JSON.stringify({ type: 'all' } satisfies SearchScope);

/** Session events after which the lists may hold other sessions or show them otherwise. */
const LIST_CHANGES = [
  'session.created',
  'session.forked',
  'session.archived',
  'session.unarchived',
  'session.moved',
  'session.renamed'
] as const;

/** Session events after which a session's Done facts no longer hold. */
const RUN_CHANGES = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted'
] as const;

/** What a live session waits on, from the app's status. */
function waitingOf(status: string | undefined): 'permission' | 'question' | undefined {
  return status === 'waiting-permission'
    ? 'permission'
    : status === 'waiting-question'
      ? 'question'
      : undefined;
}

/** A scope's lists as last shown, with when they loaded and whether a session event came since. */
interface ScopeLists {
  readonly lists: { readonly active: SessionInfo[]; readonly archived: SessionInfo[] };
  readonly at: number;
  dirty: boolean;
}

/**
 * Loads the sessions of one server for every view of the window. Call it once per server; its
 * event listeners keep the cached lists current between opens, and end with the window.
 */
export function createBrowserModel(win: Win, server: string): BrowserModel {
  const { Sessions } = win.services;
  const client = win.client(server);
  // One signal per model: its version is the model's, and each fire redraws the window.
  const changed = win.ctx.CreateSignal<[]>();
  /** Moves the model's version and redraws. */
  const bump = () => changed.Fire();

  // Set once an RPC answers that this server runs no server half; the rows then show no refs.
  let missing = false;
  // What the latest sync listed; the controller's requests read it when they start.
  let target: ListTarget = { origin: undefined, selection: { type: 'all' } };

  // Routed sessions as the server stores them, read once each; a failed read is retried. The
  // app's live copy of a session has no project subpath, so the server's copy resolves the pick.
  const origins = new Map<string, Promise<SessionInfo>>();
  // The routed sessions whose read answered, for a pick resolved without waiting.
  const resolvedOrigins = new Map<string, SessionInfo>();
  /** A routed session in the lists on screen, which needs no request. */
  const listed = (id: string) =>
    [...data.active, ...data.archived].find((session) => session.id === id);
  /** The routed session as the server stores it. */
  const originSession = (id: string) => {
    const known = origins.get(id);
    if (known !== undefined) return known;
    // A session the lists hold needs no request, as after a switch to another row of the list.
    const found = listed(id);
    const reading = Promise.resolve(found ?? client.session.get({ sessionID: id }));
    origins.set(id, reading);
    reading.then(
      (info) => {
        if (origins.get(id) === reading) resolvedOrigins.set(id, info);
      },
      () => {
        if (origins.get(id) === reading) origins.delete(id);
      }
    );
    return reading;
  };
  /** The controller's name for the pick, which it only tells apart as all or one. */
  const pageScope = (): PageScope => (target.selection.type === 'all' ? 'all' : 'project');
  /**
   * The pick as the server's list and search take it, read when a request starts: a new
   * scope resets the controller, which drops the answers of earlier ones. A project is the whole
   * project, as the sidebar's project group lists it.
   */
  const searchScope = async (): Promise<SearchScope> => {
    const { selection, origin } = target;
    if (selection.type === 'all') return { type: 'all' };
    if (selection.type !== 'routed') return selection;
    return origin === undefined
      ? { type: 'all' }
      : wholeProject(sessionScope(await originSession(origin.id)));
  };
  // The routed session's Location answers for the plugin there; on Home, or when that directory
  // no longer resolves (which `win.rpc` handles), the server's default one.
  const rpcTarget = (): RpcTarget =>
    target.origin === undefined ? { server } : { server, directory: target.origin.directory };
  /** Runs an RPC, noting a server without the server half before the error goes on. */
  const rpc = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      if (serverPluginMissing(error) && !missing) {
        missing = true;
        bump();
      }
      throw error;
    }
  };

  // The app's live sessions of this server that run, with every ancestor of each: the app marks
  // a session of the server the window works with busy while anything below it runs, but one of
  // another server only while it runs itself, so the ancestors are added here. Built on first
  // read after a change.
  let running: Set<string> | undefined;
  // Each live session's running and waiting state as last seen, so only a change redraws.
  const live = new Map<string, { busy: string; waits: string }>();
  /** The ids running by the app's live copy, built on demand. */
  const runningIDs = (): Set<string> => {
    if (running !== undefined) return running;
    const sessions = Sessions.List({ server });
    const parents = new Map(sessions.map((session) => [session.id, session.parentId]));
    const found = new Set<string>();
    for (const session of sessions) {
      if (!session.busy) continue;
      // A cycle in the parent links stops at a session already seen.
      let id: string | undefined = session.id;
      while (id !== undefined && !found.has(id)) {
        found.add(id);
        id = parents.get(id);
      }
    }
    running = found;
    return found;
  };
  /** See {@link BrowserModel.isRunning}. */
  const isRunning = (sessionID: string) => runningIDs().has(sessionID);
  /**
   * See {@link BrowserModel.waiting}. The app tells a permission or a question apart only for
   * sessions of the server the window works with; it reports another server's as busy, failed
   * or idle (`peer_session_record` in packages/desktop/apps/desktop/src/plugin_host/services/
   * session_peer.rs:269-275 at v2.6.4).
   */
  const waiting = (sessionID: string) => waitingOf(Sessions.Get(sessionID, server)?.status);
  /** The root sessions of a running set: the lists hold only roots, so only those draw. */
  const roots = (ids: Set<string>) =>
    [...ids]
      .filter((id) => !Sessions.Get(id, server)?.parentId)
      .sort()
      .join('\n');
  // The rows read only the running and waiting state of a live session (their titles and times
  // come from the server's lists), so a change moves the version only when one of those moved: a
  // subagent starting under a session that already runs, or a busy session's next step, redraws
  // nothing.
  /**
   * Takes in the app's live copy of a session after a sign that it changed: `Sessions.Changed`,
   * or for a server the window does not work with, a run event (`liveSession` in
   * src/host/gui.ts).
   */
  const follow = (id: string) => {
    const session = liveSession(Sessions, id, server);
    if (session === undefined) return;
    const busy = `${session.busy} ${session.parentId ?? ''}`;
    const waits = waitingOf(session.status) ?? '';
    const before = live.get(session.id);
    if (before?.busy === busy && before.waits === waits) return;
    live.set(session.id, { busy, waits });
    let moved = before?.waits !== waits && (before !== undefined || waits !== '');
    if (before?.busy !== busy && running !== undefined) {
      const was = roots(running);
      running = undefined;
      moved ||= roots(runningIDs()) !== was;
    }
    if (moved) bump();
  };
  Sessions.Changed.Connect(({ id }) => follow(id));

  /** Publishes the controller's data: a new object each time, as the controller makes it. */
  const publish = (next: PageData) => {
    data = next;
    followAll();
    bump();
  };

  const controller = createPageController(
    {
      async list(request) {
        const response = await client.session.list({
          ...projectListFilters(await searchScope()),
          ...(request.search ? { search: request.search } : {}),
          limit: 200,
          order: 'desc',
          parentID: null,
          archived: request.archived
        });
        return response.data;
      },
      get: (sessionID) => client.session.get({ sessionID }),
      search: async (request) => {
        const scope = await searchScope();
        return rpc(() =>
          win.rpc.call(
            'search',
            { query: request.query, archived: request.archived, scope, limit: 100 },
            rpcTarget()
          )
        );
      },
      refs: (sessionIDs) => rpc(() => win.rpc.call('refs', { sessionIDs }, rpcTarget())),
      // The app cannot abort a call under way: an aborted one runs out its timeout on the server,
      // which fills its caches either way, and its answer is dropped here.
      refresh: async (sessionIDs, force, signal) => {
        if (signal?.aborted) throw signal.reason;
        const answer = await rpc(() =>
          win.rpc.call(
            'refresh',
            force ? { sessionIDs, force } : { sessionIDs },
            rpcTarget(),
            CALL_TIMEOUT
          )
        );
        if (signal?.aborted) throw signal.reason;
        return answer;
      },
      running: isRunning,
      // One call for every candidate: reading permissions and questions per session goes
      // through each session's Location and boots the evicted ones (0.4 s to 1.4 s each). A
      // server on an older plugin without the RPC gets the per-session reads.
      doneFacts: doneFactsWithFallback(
        (sessionIDs) => rpc(() => win.rpc.call('done.facts', { sessionIDs }, rpcTarget())),
        {
          // The app's live copy says whether a permission or a question waits. A session it
          // does not hold is unknown, which keeps it out of Done.
          async pending(sessionID) {
            const session = Sessions.Get(sessionID, server);
            if (session?.status === undefined) throw new Error(`No live copy of ${sessionID}`);
            return session.status === 'waiting-permission' || session.status === 'waiting-question';
          },
          async lastUserMessageAt(sessionID) {
            const page = await client.message.list({
              sessionID,
              order: 'desc',
              limit: 1,
              type: 'user'
            });
            return page.data[0]?.time.created;
          }
        }
      )
    },
    (next) => publish(next),
    // Titles first: the rows show as soon as the lists answer, and their ref lines fill in after.
    { hold: 0 }
  );
  let data: PageData = controller.snapshot();

  // Every project's active sessions: the All lists while they show, else one list asked for the
  // project picker, at most once per FRESH_FOR. The picker's projects count from it, a switch
  // to a project shows that project's share of it at once, and the side tab's Working section
  // lists from it.
  let everyActive: readonly SessionInfo[] | undefined;
  let everyAt = 0;
  let everyAsking = false;
  /** Asks for every project's active sessions unless a fresh list is in. */
  const wantEveryActive = () => {
    if (everyAsking || Date.now() - everyAt <= FRESH_FOR) return;
    everyAsking = true;
    client.session
      .list({ limit: EVERY_LIMIT, order: 'desc', parentID: null, archived: false })
      .then((page) => {
        everyActive = page.data;
        everyAt = Date.now();
        bump();
      })
      .catch(() => {
        // The tiles keep what they had; the next open asks again.
      })
      .finally(() => {
        everyAsking = false;
      });
  };

  // The resolved scope the shown lists belong to, and when they loaded. Keyed by what the lists
  // hold rather than by the pick: every worktree of a project lists the same sessions.
  let loadedFor: string | undefined;
  let loadedAt = 0;
  let dirty = false;
  let syncToken = 0;
  // Views on screen. Session events only mark the lists dirty while there is none.
  let attached = 0;
  // The lists of the other scopes shown before, by resolved scope, each with its own age, so
  // switching back to one draws at once and asks again only past FRESH_FOR or a session event.
  const scopes = new Map<string, ScopeLists>();
  let showsAll = false;
  // Set while a load runs, for the views' progress hint over the rows already on screen.
  let loads = 0;

  /** While All shows, its active list is every project's. */
  function followAll() {
    if (!showsAll || data.status !== 'ready') return;
    everyActive = [...data.active];
    everyAt = loadedAt;
  }

  /**
   * What a scope shows before its own list answers: its lists from an earlier visit, else its
   * share of every project's active sessions and of the All archived list. Undefined when nothing
   * in memory has any of its sessions, so the view shows as loading.
   */
  const seedFor = (key: string, scope: SearchScope): ScopeLists | undefined => {
    const cached = scopes.get(key);
    if (cached !== undefined) return cached;
    const all = scopes.get(ALL_SCOPE)?.lists;
    const active = (everyActive ?? all?.active ?? []).filter((item) => inScope(item, scope));
    const archived = (all?.archived ?? []).filter((item) => inScope(item, scope));
    if (active.length === 0 && archived.length === 0) return undefined;
    // Age 0 and dirty: shown at once, loaded in the background right after.
    return { lists: { active, archived }, at: 0, dirty: true };
  };

  /** Shows the lists of `key` in place of the current ones, keeping those for a later visit. */
  const enter = (key: string, scope: SearchScope) => {
    if (key === loadedFor) return;
    const shown = controller.snapshot();
    if (loadedFor !== undefined && shown.status === 'ready') {
      scopes.set(loadedFor, {
        lists: { active: [...shown.active], archived: [...shown.archived] },
        at: loadedAt,
        dirty
      });
    }
    const seed = seedFor(key, scope);
    loadedFor = key;
    loadedAt = seed?.at ?? 0;
    dirty = seed?.dirty ?? true;
    showsAll = scope.type === 'all';
    controller.show(seed === undefined ? undefined : { ...seed.lists });
  };

  /**
   * The pick resolved without a request, when it can be: the routed project needs the routed
   * session as the server stores it, from the lists or an earlier read.
   */
  const knownScope = (): SearchScope | undefined => {
    const { selection, origin } = target;
    if (selection.type === 'all') return { type: 'all' };
    if (selection.type !== 'routed') return selection;
    if (origin === undefined) return { type: 'all' };
    const info = resolvedOrigins.get(origin.id) ?? listed(origin.id);
    return info === undefined ? undefined : wholeProject(sessionScope(info));
  };

  /** Lists `next`, loading again when stale or forced; see {@link BrowserModel.sync}. */
  const sync = async (next: ListTarget, force = false): Promise<void> => {
    target = next;
    const token = ++syncToken;
    // The lists' first RPC waits on these; started now, they run beside the lists.
    win.rpc.warm(rpcTarget());
    const previous = loadedFor;
    // Before the view's search runs for the new pick, so it searches the new lists.
    const known = knownScope();
    if (known !== undefined) enter(JSON.stringify(known), known);
    // An unresolved scope matches nothing, so the load runs and reports the failure.
    const resolved = await searchScope().catch(() => undefined);
    if (token !== syncToken) return;
    const key = resolved === undefined ? undefined : JSON.stringify(resolved);
    if (resolved !== undefined && key !== undefined) enter(key, resolved);
    const stale =
      force ||
      dirty ||
      key === undefined ||
      key !== loadedFor ||
      data.status !== 'ready' ||
      Date.now() - loadedAt > FRESH_FOR;
    if (!stale) return;
    loadedAt = Date.now();
    dirty = false;
    loads++;
    if (loads === 1) bump();
    try {
      await controller.load(pageScope(), previous !== loadedFor ? { refs: 'missing' } : {});
    } finally {
      loads--;
      if (loads === 0) bump();
    }
  };

  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Reloads once a burst of session changes settles while a view shows; else marks dirty. */
  const listChanged = () => {
    for (const cached of scopes.values()) cached.dirty = true;
    dirty = true;
    if (attached === 0) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void sync(target), RELOAD_DELAY);
  };

  const offs = [
    win.events.on('session.deleted', (event) => {
      if (event.server !== server) return;
      controller.removed(event.data.sessionID);
      for (const cached of scopes.values()) cached.dirty = true;
    }),
    // A link or unlink, here or in a TUI, writes the session's metadata: read its refs again,
    // or on the next open when nothing shows them.
    win.events.on('session.metadata.updated', (event) => {
      if (event.server !== server) return;
      controller.invalidate(event.data.sessionID);
      if (attached === 0) dirty = true;
      else void controller.reread([event.data.sessionID]).catch(() => {});
    }),
    ...LIST_CHANGES.map((type) =>
      win.events.on(type, (event) => {
        if (event.server !== server) return;
        // The Projects view and the picker ask for this list again as they open, unless fresh.
        everyAt = 0;
        listChanged();
      })
    ),
    ...RUN_CHANGES.map((type) =>
      win.events.on(type, (event) => {
        if (event.server !== server) return;
        follow(event.data.sessionID);
        controller.invalidate(event.data.sessionID);
        listChanged();
      })
    )
  ];
  win.ctx.Disposing.Connect(() => {
    for (const off of offs) off();
    clearTimeout(reloadTimer);
    controller.dispose();
  });

  return {
    server,
    data: () => data,
    version: () => changed.Version(),
    missing: () => missing,
    controller,
    isRunning,
    waiting,
    sync,
    loading: () => loads > 0,
    everyActive: () => everyActive,
    wantEveryActive,
    rpcTarget,
    pageScope,
    attach(): () => void {
      attached++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        attached--;
      };
    }
  };
}
