import type { SessionInfo } from '@opencode/client';
import { type SessionHttp, sessionHttp } from '../host/server-http.js';
import {
  inScope,
  isBusy,
  projectListFilters,
  sessionScope,
  wholeProject
} from '../host/session-info.js';
import {
  createPageController,
  doneFactsWithFallback,
  type PageController,
  type PageData,
  type PageScope
} from '../page/state.js';
import type { SearchScope } from '../rpc.js';
import type { ForgeLine } from './forge-line.js';
import { type Place, type Rpc, serverPluginMissing } from './rpc.js';

// The browser's data for one server: the TUI's page controller (src/page/state.ts) over the
// server's HTTP routes (src/host/server-http.ts) and the server plugin's RPC, as
// src/page/model.ts binds it to the TUI's client. A model lives as long as the window, from the
// first open on, so reopening draws the cached lists at once and reloads them in the background
// when they are old or a session event changed them.

/** A burst of session events settles this long before the lists reload, in seconds. */
const RELOAD_DELAY = 0.5;
/** Reopening within this long shows the cached lists without asking the server, in ms. */
const FRESH_FOR = 30_000;
/** Sessions one list asks for: the TUI's page. */
const LIST_LIMIT = 200;
/** Hits one search asks for. */
const SEARCH_LIMIT = 100;

/** Events that change what the lists hold. */
const LIST_EVENTS = new Set([
  'session.created',
  'session.forked',
  'session.archived',
  'session.unarchived',
  'session.moved',
  'session.renamed'
]);

/** Events that end or start a run, which may move a session in or out of Done. */
const RUN_EVENTS = new Set([
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted'
]);

/** The routed session the browser opened on: "this project" is its project. */
export interface Origin {
  readonly server: string;
  readonly id: string;
  readonly directory: string;
}

/** What the browser lists: every project, or the routed session's whole project. */
export type Pick = 'all' | 'project';

/** What a model lists for one open. */
export interface ListTarget {
  readonly origin: Origin | undefined;
  readonly pick: Pick;
}

/** One server's lists; see {@link createBrowserModel}. */
export interface BrowserModel {
  readonly server: string;
  readonly controller: PageController;
  readonly http: SessionHttp;
  /** What the controller last published. */
  data(): PageData;
  /** Set once an RPC answered that the server runs no server half of this plugin. */
  missing(): boolean;
  /** A load runs, over the rows on screen when there are any. */
  loading(): boolean;
  /** Whether the session runs now, by the app's live copy or the listed one. */
  running(session: SessionInfo): boolean;
  /** What the session waits on the user for, by the app's live copy. */
  waiting(sessionId: string): 'permission' | 'question' | undefined;
  /** Where the server plugin's RPC answers for the lists. */
  place(): Place;
  /** Brings the lists up to date for `target`; `force` reloads fresh ones too. */
  sync(target: ListTarget, force?: boolean): Promise<void>;
  /** Counts the browser on screen until the returned function runs. */
  attach(): () => void;
}

/** Creates one server's model. `changed` fires on every publish. */
export function createBrowserModel(
  ctx: WindowContext,
  deps: {
    readonly server: string;
    readonly rpc: Rpc;
    readonly line: ForgeLine;
    readonly changed: ScriptSignal;
  }
): BrowserModel {
  const Server = ctx.GetService('Server');
  const Sessions = ctx.GetService('Sessions');
  const server = deps.server;
  const http = sessionHttp((method, path, body) =>
    Server.RequestAsync(method, path, body, { server })
  );
  let target: ListTarget = { origin: undefined, pick: 'all' };
  let missing = false;

  /** The RPC's Location: the routed session's on its own server, else the default one. */
  const place = (): Place =>
    target.origin !== undefined && target.origin.server === server
      ? { server, directory: target.origin.directory }
      : { server };
  /** Runs an RPC, noting a server without the server half before the error goes on. */
  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      if (serverPluginMissing(error) && !missing) {
        missing = true;
        deps.changed.Fire();
      }
      throw error;
    }
  };

  // Routed sessions as the server stores them, read once each; a failed read is retried.
  const origins = new Map<string, Promise<SessionInfo>>();
  const originSession = (id: string) => {
    const known = origins.get(id);
    if (known !== undefined) return known;
    const shown = controller.snapshot();
    const listed = [...shown.active, ...shown.archived].find((session) => session.id === id);
    const reading =
      listed === undefined ? http.session.get({ sessionID: id }) : Promise.resolve(listed);
    origins.set(id, reading);
    reading.catch(() => {
      if (origins.get(id) === reading) origins.delete(id);
    });
    return reading;
  };
  /** The pick as the list and the search take it: the routed session's whole project. */
  const searchScope = async (): Promise<SearchScope> => {
    const origin = target.origin;
    if (target.pick === 'all' || origin === undefined || origin.server !== server) {
      return { type: 'all' };
    }
    return wholeProject(sessionScope(await originSession(origin.id)));
  };

  const live = (sessionId: string) => Sessions.Get(sessionId, server) ?? undefined;
  const running = (session: SessionInfo) => {
    const known = live(session.id);
    if (known !== undefined) return known.busy || known.status === 'busy';
    return isBusy(session);
  };
  const waiting = (sessionId: string) => {
    const status = live(sessionId)?.status;
    if (status === 'waiting-permission') return 'permission' as const;
    if (status === 'waiting-question') return 'question' as const;
    return undefined;
  };
  const byId = (id: string) => {
    const shown = controller.snapshot();
    return [...shown.active, ...shown.archived].find((session) => session.id === id);
  };

  let data: PageData;
  const controller = createPageController(
    {
      async list(request) {
        const page = await http.session.list({
          ...projectListFilters(await searchScope()),
          ...(request.search ? { search: request.search } : {}),
          limit: LIST_LIMIT,
          order: 'desc',
          parentID: null,
          archived: request.archived
        });
        return page.data;
      },
      get: (sessionID) => http.session.get({ sessionID }),
      search: async (request) => {
        const scope = await searchScope();
        return call(() =>
          deps.rpc(
            'search',
            { query: request.query, archived: request.archived, scope, limit: SEARCH_LIMIT },
            place()
          )
        );
      },
      refs: (sessionIDs) => call(() => deps.rpc('refs', { sessionIDs }, place())),
      refresh: (sessionIDs, force) =>
        call(() =>
          deps.line.run(server, () =>
            deps.rpc('refresh', force ? { sessionIDs, force } : { sessionIDs }, place())
          )
        ),
      running: (sessionID) => {
        const session = byId(sessionID);
        return session === undefined ? false : running(session);
      },
      // One call for every candidate. A server on an older plugin without the RPC gets the
      // per-session reads.
      doneFacts: doneFactsWithFallback(
        (sessionIDs) => call(() => deps.rpc('done.facts', { sessionIDs }, place())),
        {
          pending: async (sessionID) => waiting(sessionID) !== undefined,
          async lastUserMessageAt(sessionID) {
            const page = await http.message.list({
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
    (next) => {
      data = next;
      deps.changed.Fire();
    },
    {
      // Titles first: the rows show as soon as the lists answer, and their refs fill in after.
      hold: 0,
      later: (ms, run) => {
        const handle = task.delay(ms / 1000, run);
        return () => task.cancel(handle);
      }
    }
  );
  data = controller.snapshot();

  // The resolved scope the shown lists belong to, and when they loaded, by what they hold: every
  // worktree of a project lists the same sessions.
  let loadedFor: string | undefined;
  let loadedAt = 0;
  let dirty = false;
  let attached = 0;
  let loads = 0;
  let syncToken = 0;
  // The lists of other scopes shown before, each with its age, so switching back draws at once.
  const scopes = new Map<
    string,
    { lists: { active: SessionInfo[]; archived: SessionInfo[] }; at: number; dirty: boolean }
  >();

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
    let seed = scopes.get(key);
    if (seed === undefined) {
      // A project's share of the All lists shows at once, and loads in the background.
      const all = scopes.get(JSON.stringify({ type: 'all' }))?.lists;
      const active = (all?.active ?? []).filter((item) => inScope(item, scope));
      const archived = (all?.archived ?? []).filter((item) => inScope(item, scope));
      if (active.length > 0 || archived.length > 0) {
        seed = { lists: { active, archived }, at: 0, dirty: true };
      }
    }
    controller.show(seed?.lists);
    loadedFor = key;
    loadedAt = seed?.at ?? 0;
    dirty = seed?.dirty ?? true;
  };

  const sync = async (next: ListTarget, force = false): Promise<void> => {
    target = next;
    const token = ++syncToken;
    const previous = loadedFor;
    const resolved = await searchScope().catch(() => undefined);
    if (token !== syncToken) return;
    const key = resolved === undefined ? undefined : JSON.stringify(resolved);
    if (resolved !== undefined && key !== undefined) enter(key, resolved);
    const stale =
      force ||
      dirty ||
      key === undefined ||
      controller.snapshot().status !== 'ready' ||
      Date.now() - loadedAt > FRESH_FOR;
    if (!stale) return;
    loadedAt = Date.now();
    dirty = false;
    loads++;
    deps.changed.Fire();
    const scope: PageScope = next.pick === 'all' ? 'all' : 'project';
    try {
      await controller.load(scope, previous !== loadedFor ? { refs: 'missing' } : {});
    } finally {
      loads--;
      deps.changed.Fire();
    }
  };

  let reload: TaskHandle | undefined;
  /** Reloads once a burst of session changes settles while the browser shows; else marks dirty. */
  const changed = () => {
    for (const cached of scopes.values()) cached.dirty = true;
    dirty = true;
    if (attached === 0) return;
    if (reload !== undefined) task.cancel(reload);
    reload = task.delay(RELOAD_DELAY, () => {
      reload = undefined;
      void sync(target);
    });
  };
  Server.OnEvent('session.', { server }).Connect((event) => {
    const sessionId: unknown = event.data?.sessionID;
    if (typeof sessionId !== 'string') return;
    if (event.type === 'session.deleted') {
      controller.removed(sessionId);
      for (const cached of scopes.values()) cached.dirty = true;
    } else if (event.type === 'session.metadata.updated') {
      // A link or unlink, here or in a TUI, writes the session's metadata.
      controller.invalidate(sessionId);
      if (attached === 0) dirty = true;
      else void controller.reread([sessionId]).catch(() => undefined);
    } else if (LIST_EVENTS.has(event.type)) {
      changed();
    } else if (RUN_EVENTS.has(event.type)) {
      controller.invalidate(sessionId);
      changed();
    }
  });
  ctx.Disposing.Connect(() => controller.dispose());

  return {
    server,
    controller,
    http,
    data: () => data,
    missing: () => missing,
    loading: () => loads > 0,
    running,
    waiting,
    place,
    sync,
    attach() {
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
