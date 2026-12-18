import type { SessionInfo } from '@opencode/client';
import {
  type DoneExtra,
  filterPulls,
  type Group,
  groupPulls,
  groupSearch,
  groupSessions,
  type PageData,
  type PageView,
  type PullGroup,
  type PullRow,
  pullRows,
  rowsOf,
  type SearchState
} from '../../page/state.js';
import type { SessionRefView } from '../../rpc.js';
import type { Win } from '../kit/window.js';
import type { Pin } from '../pins.js';
import type { Machine, Machines, MachinesTarget } from './machines.js';
import type { BrowserModel } from './model.js';

// One showing of the browser, the dialog's: the lists of every server its pick covers, merged
// into one list and grouped as the TUI groups one server's, and the forge calls it makes while it
// shows. Each server's model loads, searches and asks its forge on its own, so a slow or failing
// server never holds the others back. Nothing here is reactive: the dialog calls `update` on each
// render, which reads what changed and runs the work it calls for after the render.

/** Rows of the view on screen asked from the forge again while it stays open. */
const REFRESH_INTERVAL = 60_000;

/**
 * Rows a view asks each server's forge about per open or view switch, from the top of that
 * server's rows: about what the dialog shows. The `refs` read has the server refresh every stale
 * row in the background anyway, so the rest of the list stays current without a call of the
 * window's own.
 */
const REFRESH_ROWS = 30;

/** What {@link createBrowserView} reads besides the machines. */
interface BrowserViewInput {
  /** The routed session the view opened on, and the project pick. */
  readonly target: () => MachinesTarget;
  readonly view: () => PageView;
  readonly query: () => string;
  /** The window's pins in pin order, which Active lists first as Pinned. */
  readonly pins: () => readonly Pin[];
  /** Moves whenever {@link pins} changed. */
  readonly pinsVersion: () => number;
}

/** What one version of the inputs derives: the merged lists, groups and counts. */
interface Derived {
  readonly key: string;
  readonly listed: readonly BrowserModel[];
  /** The model each listed or found session came from. */
  readonly owners: ReadonlyMap<string, BrowserModel>;
  readonly data: Readonly<PageData>;
  readonly groups: readonly Group[];
  readonly pullGroups: readonly PullGroup[];
  readonly counts: Readonly<Record<PageView, number>>;
  /** The sessions in the Done view now, by the rule or the user's mark. */
  readonly doneIDs: ReadonlySet<string>;
  readonly missingOn: readonly string[];
}

/** One showing of the browser; see {@link createBrowserView}. */
export interface BrowserView {
  /**
   * Reads what changed since the last call and schedules the work it calls for: the sync of a
   * newly listed server, the search of a new query, the forge refresh of newly shown rows. Safe
   * in a render: nothing starts before the render returned.
   */
  update(): void;
  /** Moves whenever anything a read of this view answers changed; put it in memo versions. */
  version(): string;
  /** The merged lists of every listed server. */
  data(): Readonly<PageData>;
  /** Session groups of the list on screen: the search results, or the view's groups. */
  groups(): readonly Group[];
  /** The Pull requests view's days, filtered by the query. */
  pullGroups(): readonly PullGroup[];
  counts(): Readonly<Record<PageView, number>>;
  /**
   * Whether a session is in the Done view now. A server without the server plugin answers no
   * refs, so its sessions never are.
   */
  isDone(sessionID: string): boolean;
  /** Whether the session or one of its subagents runs, by its own server's live status. */
  isRunning(sessionID: string): boolean;
  /** The model a session's row came from. */
  modelOf(sessionID: string): BrowserModel | undefined;
  /** Whether a session's server runs no server plugin: no refs, Done or web key there. */
  missing(sessionID: string): boolean;
  /** Listed servers that run no server plugin, once a call said so. */
  missingOn(): readonly Machine[];
  /** Whether every listed server runs no server plugin, which hides Done and the web key. */
  allMissing(): boolean;
  /**
   * Whether no server is listed: none is connected, or the picked project's server is gone.
   * Nothing will answer then, so the list says so instead of loading.
   */
  unlisted(): boolean;
  /** Listed servers whose lists failed while another's show. */
  failedOn(): readonly Machine[];
  /** In All, the machines the app lists that are not connected, whose sessions are missing. */
  offline(): readonly Machine[];
  /**
   * The machine name a session's row shows: for a session of a server other than this machine's,
   * once the app lists more than one.
   */
  machine(sessionID: string): string | undefined;
  /** A load runs on one of the listed servers, over the rows on screen when there are any. */
  loading(): boolean;
  /** When the ages read from, kept to the minute: ages show minutes at most. */
  now(): number;
  /** Syncs every listed server again; `force` reloads fresh lists too, as Retry does. */
  load(force?: boolean): Promise<void>;
  /** The showing's signal, for the forge calls its actions make. Aborted once it ends. */
  signal(): AbortSignal;
  /** Ends the showing: its forge calls stop and the models stop counting it. */
  dispose(): void;
}

/**
 * The sessions of several lists, each id once. The first list's copy wins: two listed servers
 * share session ids only when they are the same server reached twice, such as the app's own and
 * a loopback connection to its port.
 */
function unique(lists: readonly (readonly SessionInfo[])[]): SessionInfo[] {
  const seen = new Set<string>();
  const sessions: SessionInfo[] = [];
  for (const list of lists) {
    for (const session of list) {
      if (seen.has(session.id)) continue;
      seen.add(session.id);
      sessions.push(session);
    }
  }
  return sessions;
}

/** Records of several servers in one, the first server's entry winning, as in {@link unique}. */
function mergeRecords<T>(records: readonly Readonly<Record<string, T>>[]): Record<string, T> {
  return Object.assign({}, ...[...records].reverse());
}

/** Merges the listed servers' searches of the same query into one, done once all answered. */
function mergeSearch(models: readonly BrowserModel[]): SearchState | undefined {
  const states = models.flatMap((model) => model.data().search ?? []);
  const first = states[0];
  if (first === undefined) return undefined;
  const statuses = states.map((state) => state.status);
  return {
    query: first.query,
    status: statuses.includes('searching')
      ? 'searching'
      : statuses.every((value) => value === 'error')
        ? 'error'
        : 'done',
    sessions: unique(states.map((state) => state.sessions)),
    reasons: mergeRecords(states.map((state) => state.reasons))
  };
}

/**
 * Ready as soon as one server's lists are in, so a cached or fast server draws at once and the
 * others fill in; an error only when every listed server failed.
 */
function mergeStatus(models: readonly BrowserModel[]): PageData['status'] {
  const statuses = models.map((model) => model.data().status);
  if (statuses.includes('ready')) return 'ready';
  if (statuses.length > 0 && statuses.every((value) => value === 'error')) return 'error';
  return 'loading';
}

/**
 * Starts one showing of the browser over the machines. Its forge calls end with
 * {@link BrowserView.dispose}, which the dialog calls when it closes: the app cannot abort a
 * request under way, so the models stop reading the answers and stop asking.
 *
 * The lists and the search live in each server's model, shared by every view, so a showing syncs
 * and searches for itself when it starts and again when another view goes away (`released`).
 */
export function createBrowserView(
  win: Win,
  machines: Machines,
  input: BrowserViewInput
): BrowserView {
  const changed = win.ctx.CreateSignal<[]>();
  const abort = new AbortController();
  const detachMachines = machines.attach();
  /** The listed models this showing counts on, by server. */
  const attached = new Map<string, { model: BrowserModel; detach: () => void }>();
  let disposed = false;
  let now = Date.now();
  let derived: Derived | undefined;
  // The servers whose sync of this showing settled: their lists, refs and Done facts are in.
  let settled = new Set<string>();
  let syncToken = 0;
  // Sessions this showing already asked the forge about, by server; the server refetches only
  // stale refs, so asking once per newly shown row, then every minute, keeps the rows current.
  const requested = new Set<string>();
  // What the last scheduled work ran for, so a render schedules only what changed.
  let syncedFor: string | undefined;
  let searchedFor: string | undefined;
  let refreshedFor: string | undefined;
  let scheduled = false;

  /** The pick and the routed server, which decide the listed models. */
  const listedFor = () => {
    const target = input.target();
    return machines.listed(target.pick, target.origin?.server);
  };

  /** Everything the inputs derive, built again only when one of them moved. */
  const derive = (): Derived => {
    const view = input.view();
    const query = input.query();
    // The models keep the last showing's search until this one's deferred update clears it; a
    // showing without a query must not draw it, nor select its first row.
    const searching = query.trim() !== '';
    const key = [
      machines.version(),
      input.pinsVersion(),
      view,
      view === 'pulls' ? query : '',
      searching,
      Math.floor(now / 60_000)
    ].join(':');
    if (derived?.key === key) return derived;
    const listed = listedFor();
    const owners = new Map<string, BrowserModel>();
    for (const model of listed) {
      const { active, archived, search } = model.data();
      for (const session of [...active, ...archived, ...(search?.sessions ?? [])]) {
        if (!owners.has(session.id)) owners.set(session.id, model);
      }
    }
    const datas = listed.map((model) => model.data());
    const active = unique(datas.map((data) => data.active));
    const archived = unique(datas.map((data) => data.archived));
    const refs = mergeRecords<SessionRefView>(datas.map((data) => data.refs));
    const extra = mergeRecords<DoneExtra>(datas.map((data) => data.extra));
    const search = searching ? mergeSearch(listed) : undefined;
    const data: PageData = {
      status: mergeStatus(listed),
      active,
      archived,
      refs,
      extra,
      search
    };
    const running = (sessionID: string) => owners.get(sessionID)?.isRunning(sessionID) ?? false;
    // The pinned ids of the sessions this view lists from the pin's own server: two servers
    // share an id only when they are one server reached twice, and the merge keeps the first
    // one's copy.
    const pinned = input
      .pins()
      .flatMap((pin) => (owners.get(pin.sessionID)?.server === pin.server ? [pin.sessionID] : []));
    const groupsFor = (of: Exclude<PageView, 'pulls'>): Group[] =>
      groupSessions({
        view: of,
        sessions: of === 'archived' ? archived : active,
        refs,
        extra,
        running,
        pins: of === 'active' ? pinned : [],
        now
      });
    const activeGroups = groupsFor('active');
    const doneGroups = groupsFor('done');
    const archivedGroups = groupsFor('archived');
    // Archived sessions count too: a pull request someone worked on stays listed after cleanup.
    // A pull request tracked on two machines is one row with the sessions of both.
    const pulls: PullRow[] = pullRows([...active, ...archived], refs);
    const groups =
      view === 'pulls'
        ? []
        : search !== undefined
          ? groupSearch(search.sessions, search.reasons, running, now)
          : view === 'done'
            ? doneGroups
            : view === 'archived'
              ? archivedGroups
              : activeGroups;
    derived = {
      key,
      listed,
      owners,
      data,
      groups,
      pullGroups: view === 'pulls' ? groupPulls(filterPulls(pulls, query), now) : [],
      counts: {
        active: rowsOf(activeGroups).length,
        done: rowsOf(doneGroups).length,
        archived: rowsOf(archivedGroups).length,
        pulls: pulls.length
      },
      doneIDs: new Set(rowsOf(doneGroups).map((session) => session.id)),
      missingOn: listed.filter((model) => model.missing()).map((model) => model.server)
    };
    return derived;
  };

  /** Session ids of the view on screen in list order; in Pull requests, each one's newest. */
  const visibleIDs = (state: Derived): string[] =>
    input.view() === 'pulls'
      ? state.pullGroups.flatMap((group) =>
          group.pulls.flatMap((pull) => pull.sessions[0]?.id ?? [])
        )
      : rowsOf(state.groups).map((session) => session.id);

  /** The visible ids each listed server owns, in list order. */
  const visibleByModel = (state: Derived) => {
    const ids = visibleIDs(state);
    return state.listed.map((model) => ({
      model,
      ids: ids.filter((id) => state.owners.get(id) === model)
    }));
  };

  /** Counts this showing on the listed models, and stops counting on the others. */
  const attach = (listed: readonly BrowserModel[]) => {
    const keep = new Set(listed.map((model) => model.server));
    for (const [server, entry] of attached) {
      if (keep.has(server)) continue;
      entry.detach();
      attached.delete(server);
    }
    for (const model of listed) {
      if (attached.get(model.server)?.model === model) continue;
      attached.get(model.server)?.detach();
      attached.set(model.server, { model, detach: model.attach() });
    }
  };

  /**
   * Syncs every listed server's model for the view's target, all at once; `force` reloads fresh
   * lists too, as Retry does. Each server counts as settled on its own.
   */
  const load = async (force = false) => {
    const token = ++syncToken;
    settled = new Set();
    const target = input.target();
    await Promise.allSettled(
      listedFor().map(async (model) => {
        await model.sync(machines.targetFor(model, target), force);
        if (token !== syncToken || disposed) return;
        settled = new Set([...settled, model.server]);
        changed.Fire();
      })
    );
  };

  /**
   * Asks the forge about the rows on screen it was not asked about yet, per server once its
   * first paint and refs settled, so the forge call never queues ahead of the reads its rows wait
   * for. Switching views and searching show rows the load never asked about; a listed row waits
   * for its cached read, while search hits outside the lists go at once.
   */
  const askForge = (state: Derived) => {
    if (state.data.status !== 'ready') return;
    for (const { model, ids } of visibleByModel(state)) {
      const data = model.data();
      if (!settled.has(model.server) || data.status !== 'ready') continue;
      const known = new Set([...data.active, ...data.archived].map((session) => session.id));
      const fresh = ids
        .filter((id) => data.refs[id] !== undefined || !known.has(id))
        .slice(0, REFRESH_ROWS)
        .filter((id) => !requested.has(`${model.server}\n${id}`));
      for (const id of fresh) requested.add(`${model.server}\n${id}`);
      void model.controller.refresh(fresh, abort.signal);
    }
  };

  /**
   * What each kind of work last ran for: the sync follows the pick and the listed servers, the
   * search the query and the view's lists too, and the forge asks the rows on screen.
   */
  const workKeys = (state: Derived) => {
    const target = input.target();
    const view = input.view();
    const servers = state.listed.map((model) => model.server).join('\n');
    const released = machines.released();
    return {
      sync: [JSON.stringify(target.pick), servers, released].join('\n'),
      search: [
        view === 'pulls' ? '' : input.query(),
        view === 'archived',
        target.pick.type === 'all',
        servers,
        released
      ].join('\n'),
      refresh: `${state.key}\n${[...settled].join('\n')}`
    };
  };

  /** The work the current inputs call for, run after the render that saw them. */
  const reconcile = () => {
    scheduled = false;
    if (disposed) return;
    const listed = derive().listed;
    attach(listed);
    const keys = workKeys(derive());
    if (keys.sync !== syncedFor) {
      syncedFor = keys.sync;
      void load();
    }
    // After the sync, which shows a newly picked scope's lists first, so the search searches
    // those. The Pull requests view filters its own rows, so the session search is off there.
    if (keys.search !== searchedFor) {
      searchedFor = keys.search;
      const view = input.view();
      const all = input.target().pick.type === 'all';
      for (const model of listed) {
        model.controller.search(
          view === 'pulls' ? '' : input.query(),
          view === 'archived',
          all ? 'all' : 'project'
        );
      }
    }
    // The sync and the search may have published at once; read them again.
    const state = derive();
    const refresh = workKeys(state).refresh;
    if (refresh !== refreshedFor) {
      refreshedFor = refresh;
      askForge(state);
    }
  };

  const ticker = setInterval(() => {
    if (disposed) return;
    // Cached rows show their ages as of now, and the minute moves the derived version.
    now = Date.now();
    changed.Fire();
    const state = derive();
    for (const { model, ids } of visibleByModel(state)) {
      void model.controller.refresh(ids.slice(0, REFRESH_ROWS), abort.signal);
    }
  }, REFRESH_INTERVAL);

  /** The listed machines whose server runs no server plugin, in the machines' order. */
  const missingOn = () => {
    const keys = new Set(derive().missingOn);
    return machines.servers().filter((machine) => keys.has(machine.key));
  };

  return {
    update() {
      if (disposed || scheduled) return;
      const keys = workKeys(derive());
      if (keys.sync === syncedFor && keys.search === searchedFor && keys.refresh === refreshedFor) {
        return;
      }
      scheduled = true;
      task.defer(reconcile);
    },
    version: () => `${derive().key}:${changed.Version()}`,
    data: () => derive().data,
    groups: () => derive().groups,
    pullGroups: () => derive().pullGroups,
    counts: () => derive().counts,
    isDone: (sessionID) => derive().doneIDs.has(sessionID),
    isRunning: (sessionID) => derive().owners.get(sessionID)?.isRunning(sessionID) ?? false,
    modelOf: (sessionID) => derive().owners.get(sessionID),
    missing: (sessionID) => derive().owners.get(sessionID)?.missing() ?? false,
    missingOn,
    allMissing() {
      const state = derive();
      return state.listed.length > 0 && state.missingOn.length === state.listed.length;
    },
    unlisted: () => derive().listed.length === 0,
    failedOn() {
      const state = derive();
      if (state.data.status !== 'ready') return [];
      const failed = new Set(
        state.listed.filter((model) => model.data().status === 'error').map((model) => model.server)
      );
      return machines.servers().filter((machine) => failed.has(machine.key));
    },
    offline: () =>
      input.target().pick.type === 'all'
        ? machines.servers().filter((machine) => !machine.connected)
        : [],
    machine(sessionID) {
      const server = derive().owners.get(sessionID)?.server;
      const all = machines.servers();
      const machine = all.find((item) => item.key === server);
      if (machine === undefined || all.length < 2 || machine.builtin || machine.local) {
        return undefined;
      }
      return machine.name;
    },
    loading: () => derive().listed.some((model) => model.loading()),
    now: () => now,
    load,
    signal: () => abort.signal,
    dispose() {
      if (disposed) return;
      disposed = true;
      syncToken++;
      clearInterval(ticker);
      abort.abort();
      for (const entry of attached.values()) entry.detach();
      attached.clear();
      detachMachines();
    }
  };
}
