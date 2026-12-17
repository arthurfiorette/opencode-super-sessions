import type { SessionInfo } from '@opencode/client';
import { rpcMethodMissing } from '../host/rpc-error.js';
import { activityTime } from '../host/session-info.js';
import { refKey } from '../refs/keys.js';
import type { ProviderId, Ref, RefState } from '../refs/ref.js';
import { rankSessions, searchLinks } from '../refs/search.js';
import { isDone, trackedRefs } from '../refs/summary.js';
import type { DoneFact, SearchHit, SearchMatch, SessionRefView } from '../rpc.js';

export type PageView = 'active' | 'done' | 'archived' | 'pulls';
export type PageScope = 'project' | 'all';

/** Views in `tab` order. */
export const VIEWS: readonly PageView[] = ['active', 'done', 'archived', 'pulls'];

/**
 * Page state kept in `storage.memory`, so returning with `<leader>l` after a peek restores it.
 * The project scope is not here: it is a durable preference.
 */
export interface PageMemory {
  query: string;
  view: PageView;
  /**
   * The selected session. In the Pull requests view it is the selected pull request's newest
   * session, so peeking and the way back work as in the other views.
   */
  selected: string | undefined;
  /** `refKey` of the selected pull request in the Pull requests view. */
  pull?: string | undefined;
  /** First visible list line. */
  scroll: number;
}

/** A pull request in the Pull requests view and the sessions that track it, newest first. */
export interface PullRow {
  key: string;
  ref: Ref;
  state: RefState | undefined;
  sessions: SessionInfo[];
}

/** A day of the Pull requests view. */
export interface PullGroup {
  title: string;
  /** Local midnight of the group's day, so a window can name the day in its own words. */
  day?: number;
  pulls: PullRow[];
}

/**
 * One row per pull request the given top-level sessions track (stored links and branch pull
 * requests, mentions left out), with its sessions newest first.
 */
export function pullRows(
  sessions: readonly SessionInfo[],
  refs: Readonly<Record<string, SessionRefView>>
): PullRow[] {
  const rows = new Map<string, PullRow>();
  for (const session of sessions) {
    const view = refs[session.id];
    if (session.parentID !== undefined || view === undefined) continue;
    for (const ref of trackedRefs(view)) {
      if (ref.kind !== 'pr') continue;
      const key = refKey(ref);
      const row = rows.get(key) ?? { key, ref, state: view.states[key], sessions: [] };
      row.state ??= view.states[key];
      row.sessions.push(session);
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) row.sessions.sort(byActivity);
  return [...rows.values()];
}

/**
 * When a pull request last changed: its `updatedAt` on the forge, else its merge or close, else
 * the latest activity of its sessions (states cached before `updatedAt` existed have none).
 */
export function pullUpdated(row: PullRow): number {
  const newest = row.sessions[0];
  return (
    row.state?.updatedAt ??
    row.state?.mergedAt ??
    row.state?.closedAt ??
    (newest === undefined ? 0 : activityTime(newest))
  );
}

/** Orders sessions by their latest activity, newest first. */
function byActivity(a: SessionInfo, b: SessionInfo): number {
  return activityTime(b) - activityTime(a);
}

/**
 * Pull requests whose title holds the query, or whose number it names (`12`, `#12`, `!12`). A
 * number matches only whole, like the session search.
 */
export function filterPulls(rows: readonly PullRow[], query: string): PullRow[] {
  const text = query.trim().toLowerCase();
  if (text === '') return [...rows];
  const number = /^[#!]?(\d+)$/.exec(text)?.[1];
  return rows.filter(
    (row) =>
      (number !== undefined && String(row.ref.number) === number) ||
      (row.state?.title.toLowerCase().includes(text) ?? false)
  );
}

/**
 * Groups pull requests by the day they last changed on the forge, newest day first. Within a
 * day, open and draft ones come first, then merged and closed ones, newest change first.
 */
export function groupPulls(rows: readonly PullRow[], now: number): PullGroup[] {
  const open = (row: PullRow) =>
    row.state?.status === 'merged' || row.state?.status === 'closed' ? 1 : 0;
  const sorted = [...rows].sort(
    (a, b) =>
      startOfDay(pullUpdated(b)) - startOfDay(pullUpdated(a)) ||
      open(a) - open(b) ||
      pullUpdated(b) - pullUpdated(a)
  );
  const today = new Date(now).toDateString();
  const groups: PullGroup[] = [];
  for (const row of sorted) {
    const date = new Date(pullUpdated(row)).toDateString();
    const title = date === today ? 'Today' : date;
    const last = groups.at(-1);
    if (last?.title === title) last.pulls.push(row);
    else groups.push({ title, day: startOfDay(pullUpdated(row)), pulls: [row] });
  }
  return groups;
}

/** Lays the Pull requests view out like the session list: one line per pull request. */
export function layoutPulls(groups: readonly PullGroup[]): Line[] {
  return groups.flatMap((group, index): Line[] => [
    ...(index > 0 ? [{ kind: 'blank' as const }] : []),
    { kind: 'header' as const, title: group.title },
    ...group.pulls.map((pull) => ({ kind: 'pull' as const, pull }))
  ]);
}

/** A titled run of sessions. */
export interface Group {
  title?: string;
  /** Local midnight of a day group's day, so a window can name the day in its own words. */
  day?: number;
  sessions: SessionInfo[];
}

/**
 * A line a session row can draw under its title: the `index`th PR line, then either the joined
 * issues line or the `index`th of the one-per-issue lines.
 */
export type DetailLine = { kind: 'issues' } | { kind: 'pr' | 'issue'; index: number };

/** One terminal line of the session list. A session takes a `title` line and the others it needs. */
export type Line =
  | { kind: 'blank' }
  | { kind: 'header'; title: string }
  | { kind: 'title'; session: SessionInfo }
  | (DetailLine & { session: SessionInfo })
  /** The `index`th line (1 and up) of a title that wraps. */
  | { kind: 'wrap'; session: SessionInfo; index: number }
  /** A row of the Pull requests view. */
  | { kind: 'pull'; pull: PullRow };

/**
 * What the Done rule needs beyond refs. Fetched only for sessions that could be Done. A null
 * `lastUserMessageAt` is unknown and keeps the session out of Done.
 */
export type DoneExtra = DoneFact;

/** Input of {@link groupSessions}. */
export interface GroupInput {
  view: PageView;
  /** Non-archived sessions for Active and Done, archived ones for Archived. */
  sessions: readonly SessionInfo[];
  refs: Readonly<Record<string, SessionRefView>>;
  extra: Readonly<Record<string, DoneExtra>>;
  running(sessionID: string): boolean;
  /** Plugin pins in pin order. */
  pins: readonly string[];
  now: number;
}

/**
 * Whether a session could be Done if nothing were pending and the user had not written since
 * the refs closed. Only these sessions pay for the pending and last-message lookups.
 */
export function doneCandidate(
  session: SessionInfo,
  refs: Readonly<Record<string, SessionRefView>>,
  running: boolean
): boolean {
  const view = refs[session.id];
  if (view === undefined) return false;
  return isDone({ running, pending: false, archived: session.time.archived !== undefined, view });
}

/**
 * Whether a session belongs in the Done view. A candidate whose lookups have not finished stays
 * in Active, so rows do not jump to Done and back while the page loads.
 */
export function sessionDone(
  session: SessionInfo,
  refs: Readonly<Record<string, SessionRefView>>,
  extra: Readonly<Record<string, DoneExtra>>,
  running: boolean
): boolean {
  const view = refs[session.id];
  const known = extra[session.id];
  if (view === undefined || known === undefined) return false;
  return isDone({
    running,
    pending: known.pending,
    archived: session.time.archived !== undefined,
    view,
    ...(known.lastUserMessageAt === undefined ? {} : { lastUserMessageAt: known.lastUserMessageAt })
  });
}

/** Title of the group of running sessions, whose header takes the spinner's color. */
export const RUNNING_GROUP = 'Running';

/**
 * Groups sessions for a view. Every view orders, groups and dates its rows by the latest activity
 * (`activityTime`), so archiving, restoring or marking a session Done never moves or redates its
 * row, and the ages read in order down every list.
 *
 * - Active: Pinned in pin order, then Running, then one group per day of the latest activity.
 *   Done sessions are left out, except pinned ones: a pin is an explicit choice to keep it in
 *   sight.
 * - Done and Archived: one group per day of the latest activity, latest first.
 */
export function groupSessions(input: GroupInput): Group[] {
  const roots = input.sessions.filter((session) => session.parentID === undefined);
  const done = (session: SessionInfo) =>
    sessionDone(session, input.refs, input.extra, input.running(session.id));
  if (input.view === 'archived') {
    return byDay([...roots].sort(byActivity), activityTime, input.now);
  }
  if (input.view === 'done') {
    return byDay(roots.filter(done).sort(byActivity), activityTime, input.now);
  }
  const byID = new Map(roots.map((session) => [session.id, session]));
  const pinned = input.pins.flatMap((id) => byID.get(id) ?? []);
  const pinnedIDs = new Set(pinned.map((session) => session.id));
  const rest = roots.filter((session) => !pinnedIDs.has(session.id) && !done(session));
  const running = rest.filter((session) => input.running(session.id)).sort(byActivity);
  const idle = rest.filter((session) => !input.running(session.id)).sort(byActivity);
  return [
    ...(pinned.length > 0 ? [{ title: 'Pinned', sessions: pinned }] : []),
    ...(running.length > 0 ? [{ title: RUNNING_GROUP, sessions: running }] : []),
    ...byDay(idle, activityTime, input.now)
  ];
}

/** Title of the search group of message text hits, whose header is muted. */
export const MESSAGES_GROUP = 'In messages';

// Match tiers in the order a day group lists them. Message hits have a group of their own.
const MATCH_TIER: Record<SearchMatch, number> = {
  title: 0,
  'ref-number': 1,
  'ref-title': 2,
  body: 3
};

/**
 * Groups search results like the Active list: Running first, then one group per day of the
 * latest activity, with pins left in place. Within a group, title matches come first, then ref
 * numbers and ref titles, latest activity first within a tier. Message hits, running or not, go
 * last in an {@link MESSAGES_GROUP} group, newest first, so they never push the stronger matches
 * around when the server answers after the local filter.
 */
export function groupSearch(
  sessions: readonly SessionInfo[],
  reasons: Readonly<Record<string, SearchReason>>,
  running: (sessionID: string) => boolean,
  now: number
): Group[] {
  const match = (session: SessionInfo) => reasons[session.id]?.match ?? 'body';
  const messages = sessions.filter((session) => match(session) === 'body').sort(byActivity);
  const matched = sessions.filter((session) => match(session) !== 'body');
  const tier = (session: SessionInfo) => MATCH_TIER[match(session)];
  const ranked = (a: SessionInfo, b: SessionInfo) => tier(a) - tier(b) || byActivity(a, b);
  const active = matched.filter((session) => running(session.id)).sort(ranked);
  const day = (session: SessionInfo) => startOfDay(activityTime(session));
  const idle = matched
    .filter((session) => !running(session.id))
    .sort((a, b) => day(b) - day(a) || ranked(a, b));
  return [
    ...(active.length > 0 ? [{ title: RUNNING_GROUP, sessions: active }] : []),
    ...byDay(idle, activityTime, now),
    ...(messages.length > 0 ? [{ title: MESSAGES_GROUP, sessions: messages }] : [])
  ];
}

/** Splits sessions, already in display order, into consecutive day groups. */
function byDay(sessions: SessionInfo[], time: (session: SessionInfo) => number, now: number) {
  const today = new Date(now).toDateString();
  const groups: Group[] = [];
  for (const session of sessions) {
    const date = new Date(time(session)).toDateString();
    const title = date === today ? 'Today' : date;
    const last = groups.at(-1);
    if (last?.title === title) last.sessions.push(session);
    else groups.push({ title, day: startOfDay(time(session)), sessions: [session] });
  }
  return groups;
}

/** Local midnight of a timestamp, so rows of the same day sort as one group. */
function startOfDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Sessions of all groups in display order. */
export function rowsOf(groups: readonly Group[]): SessionInfo[] {
  return groups.flatMap((group) => group.sessions);
}

/**
 * Lays groups out as terminal lines. Each row is its title, on `titleLines` lines, plus the
 * detail lines `details` names. Rows follow each other with no gap, and one blank line comes
 * before every group after the first, like the host's session list.
 */
export function layoutLines(
  groups: readonly Group[],
  details: (session: SessionInfo) => readonly DetailLine[],
  titleLines: (session: SessionInfo) => number = () => 1
): Line[] {
  return groups.flatMap((group, index): Line[] => [
    ...(index > 0 ? [{ kind: 'blank' as const }] : []),
    ...(group.title === undefined ? [] : [{ kind: 'header' as const, title: group.title }]),
    ...group.sessions.flatMap((session): Line[] => [
      { kind: 'title', session },
      ...Array.from({ length: Math.max(0, titleLines(session) - 1) }, (_, line) => ({
        kind: 'wrap' as const,
        session,
        index: line + 1
      })),
      ...details(session).map((line): Line => ({ ...line, session }))
    ])
  ]);
}

/** Moves the selection by `delta` rows, clamped to the list. */
export function moveSelection(
  rows: readonly SessionInfo[],
  selected: string | undefined,
  delta: number
): string | undefined {
  if (rows.length === 0) return undefined;
  const index = rows.findIndex((session) => session.id === selected);
  const from = index === -1 ? 0 : index;
  return rows[Math.min(rows.length - 1, Math.max(0, from + delta))]?.id;
}

/**
 * Keeps the selection when the list changes. When the selected row left the list (archived,
 * deleted, moved to Done), the row that took its index is selected, so archiving several
 * sessions in a row needs no cursor movement.
 */
export function keepSelection(
  previous: readonly SessionInfo[],
  next: readonly SessionInfo[],
  selected: string | undefined
): string | undefined {
  if (next.some((session) => session.id === selected)) return selected;
  const index = previous.findIndex((session) => session.id === selected);
  if (index === -1) return next[0]?.id;
  return next[Math.min(index, next.length - 1)]?.id;
}

/**
 * Returns the first visible line so every line of the selected row is on screen. When the row is
 * the first of its group, its header is kept in view too. `selected` is a session id, or a pull
 * request's key in the Pull requests view.
 */
export function scrollFor(
  lines: readonly Line[],
  selected: string | undefined,
  scroll: number,
  height: number
): number {
  const max = Math.max(0, lines.length - height);
  const at = lines.findIndex(
    (line) =>
      (line.kind === 'title' && line.session.id === selected) ||
      (line.kind === 'pull' && line.pull.key === selected)
  );
  if (at === -1 || height <= 0) return Math.min(Math.max(0, scroll), max);
  const top = lines[at - 1]?.kind === 'header' ? at - 1 : at;
  let end = at + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line === undefined || line.kind === 'blank' || line.kind === 'header') break;
    if (line.kind === 'title' || line.kind === 'pull' || line.session.id !== selected) break;
    end++;
  }
  let next = scroll;
  if (top < next) next = top;
  if (end > next + height) next = end - height;
  return Math.min(Math.max(0, next), max);
}

/** Ways the page reads and writes sessions. The view binds them to the plugin context. */
export interface PageDeps {
  list(input: { archived: boolean; scope: PageScope; search?: string }): Promise<SessionInfo[]>;
  get(sessionID: string): Promise<SessionInfo>;
  search(input: { query: string; archived: boolean; scope: PageScope }): Promise<SearchHit[]>;
  refs(sessionIDs: string[]): Promise<Record<string, SessionRefView>>;
  /**
   * `force` refetches fresh entries too and reads the git checkouts again. `signal` cancels the
   * call; the server finishes the refresh into its caches either way.
   */
  refresh(
    sessionIDs: string[],
    force?: boolean,
    signal?: AbortSignal
  ): Promise<Record<string, SessionRefView>>;
  running(sessionID: string): boolean;
  /**
   * The server's `done.facts` for at most 200 sessions: pending permissions and questions and the
   * last user message. One call per batch, so deciding Done never asks the host per session.
   */
  doneFacts(sessionIDs: string[]): Promise<Record<string, DoneExtra>>;
}

/**
 * The Done facts read per session from the client, for a server whose plugin predates
 * `done.facts`. Each read goes through the session's Location and boots it when the host evicted
 * it, so only servers without the RPC pay for it.
 */
export interface LegacyDoneReads {
  pending(sessionID: string): Promise<boolean>;
  /** The newest user message's time, or undefined when the user never wrote. */
  lastUserMessageAt(sessionID: string): Promise<number | undefined>;
}

/** A per-session list the client syncs on request, such as the host's permissions and forms. */
export interface SyncedList {
  /** Undefined until the session's list was synced once. */
  list(sessionID: string): readonly unknown[] | undefined;
  sync(sessionID: string): Promise<unknown>;
}

/**
 * Whether a permission request or a question waits on the session, by the client's synced lists.
 * A list syncs only while undefined: once synced, the host's events keep it current.
 */
export async function syncedPending(
  lists: { readonly permission: SyncedList; readonly form: SyncedList },
  sessionID: string
): Promise<boolean> {
  for (const list of [lists.permission, lists.form]) {
    if (list.list(sessionID) === undefined) await list.sync(sessionID).catch(() => {});
  }
  return (
    (lists.permission.list(sessionID)?.length ?? 0) > 0 ||
    (lists.form.list(sessionID)?.length ?? 0) > 0
  );
}

/**
 * {@link PageDeps.doneFacts} for one server: its `done.facts` RPC, or the per-session reads once
 * the server answered `rpc.method_not_found`, which an older plugin version does. Each call of
 * this function remembers that for its own server, so a server without the RPC is not asked
 * again on every reclassify. A failed read is unknown, which keeps the session out of Done.
 */
export function doneFactsWithFallback(
  call: (sessionIDs: string[]) => Promise<Record<string, DoneExtra>>,
  legacy: LegacyDoneReads
): PageDeps['doneFacts'] {
  let missing = false;
  return async (sessionIDs) => {
    if (!missing) {
      try {
        return await call(sessionIDs);
      } catch (error) {
        if (!rpcMethodMissing(error)) throw error;
        missing = true;
      }
    }
    const found = await Promise.all(
      sessionIDs.map(async (id) => {
        const [pending, at] = await Promise.all([
          legacy.pending(id).catch(() => true),
          legacy.lastUserMessageAt(id).catch(() => null)
        ]);
        const fact: DoneExtra = at === undefined ? { pending } : { pending, lastUserMessageAt: at };
        return [id, fact] as const;
      })
    );
    return Object.fromEntries(found);
  };
}

/** How {@link createPageController} publishes a load. */
export interface PageOptions {
  /**
   * How long a load from empty data holds the lists back for their refs and Done lookups, so
   * they draw once. 0 publishes the titles as soon as the lists answer and fills the refs in as
   * they come. Defaults to {@link COLD_DEADLINE}.
   */
  hold?: number;
  /**
   * Runs `run` after `ms` and returns its cancel: the search delay and the cold hold. Defaults to
   * `setTimeout`. The Desktop window passes its `task` clock.
   */
  later?: (ms: number, run: () => void) => () => void;
}

/** {@link PageOptions.later} by `setTimeout`. */
function timeout(ms: number, run: () => void): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

/** Why a session is in the search results. */
export interface SearchReason {
  match: SearchMatch;
  /** `refKey` of the ref that matched, for ref matches. */
  ref?: string | undefined;
}

/**
 * Result of the current search. `query` tells which input it answers. `searching` means the
 * server's answer has not arrived yet; `sessions` then holds the local matches.
 */
export interface SearchState {
  query: string;
  status: 'searching' | 'done' | 'error';
  sessions: SessionInfo[];
  /** Match reason by session id. */
  reasons: Record<string, SearchReason>;
}

/** Everything the controller loaded. */
export interface PageData {
  status: 'loading' | 'ready' | 'error';
  active: SessionInfo[];
  archived: SessionInfo[];
  refs: Record<string, SessionRefView>;
  extra: Record<string, DoneExtra>;
  search: SearchState | undefined;
}

export const SEARCH_DELAY = 150;
// The RPC accepts at most 200 ids per call.
const RPC_BATCH = 200;
// How long a load from empty data holds the lists back for their refs and Done lookups, so they
// draw once. On a 42-session project the refs RPC took 115 ms on a cold daemon and the Done
// lookups about 50 ms; a slow server delays the lists by at most this much.
const COLD_DEADLINE = 400;

/** Refs and Done lookups a load found before its lists were published. */
interface Found {
  refs?: Record<string, SessionRefView>;
  extra?: Record<string, DoneExtra>;
}

/** Data before the first load. */
function initialData(): PageData {
  return { status: 'loading', active: [], archived: [], refs: {}, extra: {}, search: undefined };
}

/**
 * Ranks the loaded sessions for a query on the client: titles, ref numbers and cached ref titles,
 * and work links, with the same rules as the server. Forge URLs and `owner/repo#N` need the forge
 * definitions, so only the server answers those.
 */
export function localSearch(
  query: string,
  sessions: readonly SessionInfo[],
  refs: Readonly<Record<string, SessionRefView>>
): SearchHit[] {
  return rankSessions({
    query,
    definitions: [],
    sessions: sessions
      .filter((session) => session.parentID === undefined)
      .map((session) => {
        const view = refs[session.id];
        const all = view ? [...view.branchRefs, ...view.links.map((link) => link.ref)] : [];
        return {
          id: session.id,
          title: session.title ?? '',
          updated: activityTime(session),
          refs: all.map((ref) => {
            const title = view?.states[refKey(ref)]?.title;
            return title === undefined ? { ref } : { ref, title };
          }),
          links: searchLinks(view?.urls)
        };
      })
  });
}

/**
 * Local hits plus the server's other hits. A session both found keeps the local reason, so rows
 * do not move or relabel when the server answers; {@link groupSearch} decides the order.
 */
function mergeHits(local: readonly SearchHit[], remote: readonly SearchHit[]): SearchHit[] {
  const seen = new Set(local.map((hit) => hit.sessionID));
  return [...local, ...remote.filter((hit) => !seen.has(hit.sessionID))];
}

/** Match reasons by session id. */
function reasonsOf(hits: readonly SearchHit[]): Record<string, SearchReason> {
  return Object.fromEntries(
    hits.map((hit) => [
      hit.sessionID,
      hit.ref === undefined ? { match: hit.match } : { match: hit.match, ref: hit.ref }
    ])
  );
}

/**
 * Loads and keeps the browser's data. Plain TypeScript with a change callback, so it runs under
 * Node in unit tests and the caller decides how to make it reactive.
 */
export function createPageController(
  deps: PageDeps,
  changed: (data: PageData) => void,
  options: PageOptions = {}
) {
  const hold = options.hold ?? COLD_DEADLINE;
  const later = options.later ?? timeout;
  let data = initialData();
  let disposed = false;
  let loadToken = 0;
  let searchToken = 0;
  let cancelSearch = () => {};
  const extraRequested = new Set<string>();

  const publish = (update: Partial<PageData>) => {
    if (disposed) return;
    data = { ...data, ...update };
    changed(data);
  };

  /** Fetches cached refs for the given sessions. A batch that fails is left out. */
  const fetchRefs = async (ids: string[]) => {
    const batches = [];
    for (let start = 0; start < ids.length; start += RPC_BATCH) {
      batches.push(ids.slice(start, start + RPC_BATCH));
    }
    const results = await Promise.allSettled(batches.map((batch) => deps.refs(batch)));
    const refs: Record<string, SessionRefView> = {};
    for (const result of results)
      if (result.status === 'fulfilled') Object.assign(refs, result.value);
    return refs;
  };

  /**
   * Runs the pending and last-message lookups for the given sessions that could be Done under
   * `refs` and were not looked up yet. Resolves to undefined when there were none.
   */
  const lookups = async (
    sessions: readonly SessionInfo[],
    refs: Readonly<Record<string, SessionRefView>>
  ) => {
    const candidates = sessions.filter(
      (session) =>
        !extraRequested.has(session.id) && doneCandidate(session, refs, deps.running(session.id))
    );
    if (candidates.length === 0) return undefined;
    const ids = candidates.map((session) => session.id);
    for (const id of ids) extraRequested.add(id);
    const batches: string[][] = [];
    for (let start = 0; start < ids.length; start += RPC_BATCH) {
      batches.push(ids.slice(start, start + RPC_BATCH));
    }
    const found: Record<string, DoneExtra> = {};
    await Promise.all(
      batches.map(async (batch) => {
        try {
          Object.assign(found, await deps.doneFacts(batch));
        } catch {
          // The sessions stay in Active, and the next reclassify asks again.
          for (const id of batch) extraRequested.delete(id);
        }
      })
    );
    return Object.keys(found).length === 0 ? undefined : found;
  };

  /** Runs the Done lookups for the loaded sessions and publishes what they found. */
  const classify = async () => {
    const found = await lookups(data.active, data.refs);
    if (found !== undefined) publish({ extra: { ...data.extra, ...found } });
  };

  /**
   * Fetches cached refs for the loaded sessions, then the Done lookups, publishing each as it
   * arrives once `shown()` holds; before that, `found` keeps them for the first publish. A load
   * superseded on the way drops them: they may be older than the newer load's answer, and a
   * reset in between means they belong to another scope.
   */
  const loadRefs = async (
    sessions: readonly SessionInfo[],
    ids: string[],
    token: number,
    shown: () => boolean,
    found: Found
  ) => {
    const refs = await fetchRefs(ids);
    if (token !== loadToken) return;
    found.refs = refs;
    if (shown()) publish({ refs: { ...data.refs, ...refs } });
    const extra = await lookups(sessions, { ...data.refs, ...refs });
    if (token !== loadToken || extra === undefined) return;
    found.extra = extra;
    if (shown()) publish({ extra: { ...data.extra, ...extra } });
  };

  /**
   * Asks the server for the query and merges its hits after the local ones. Falls back to the
   * server's title search when the plugin's RPC does not answer.
   */
  const runSearch = async (
    query: string,
    archived: boolean,
    scope: PageScope,
    local: SearchHit[],
    token: number
  ) => {
    let remote: SearchHit[];
    try {
      remote = await deps.search({ query, archived, scope });
    } catch {
      // The server plugin may be missing or older; the built-in title search still works.
      try {
        const titled = await deps.list({ archived, scope, search: query });
        remote = titled.map((session) => ({ sessionID: session.id, match: 'title', score: 0 }));
      } catch {
        if (token === searchToken && data.search) {
          publish({ search: { ...data.search, status: 'error' } });
        }
        return;
      }
    }
    if (token !== searchToken) return;
    const hits = mergeHits(local, remote);
    const sessions = await sessionsFor(hits.map((hit) => hit.sessionID));
    if (token !== searchToken) return;
    publish({
      search: {
        query,
        status: 'done',
        sessions: sessions.filter((session) => session.parentID === undefined),
        reasons: reasonsOf(hits)
      }
    });
  };

  /** Resolves hit ids to sessions, fetching the ones outside the loaded lists. */
  const sessionsFor = async (ids: string[]) => {
    const known = new Map(
      [...data.active, ...data.archived].map((session) => [session.id, session])
    );
    const resolved = await Promise.all(
      ids.map((id) => known.get(id) ?? deps.get(id).catch(() => undefined))
    );
    return resolved.filter((session): session is SessionInfo => session !== undefined);
  };

  return {
    snapshot: () => data,

    /**
     * Loads both session lists for a scope. Earlier loads still in flight are ignored. A load
     * from empty data holds the lists back until their refs and Done lookups are in, for at most
     * the `hold` option's ms, so rows do not grow PR lines and then leave for Done right after
     * they appear. A reload, and every load without a hold, publishes the lists at once. With
     * `refs: 'missing'` only sessions without refs yet have theirs read.
     */
    async load(scope: PageScope, options: { refs?: 'all' | 'missing' } = {}): Promise<void> {
      const token = ++loadToken;
      // A reload over lists on screen holds its lists for their refs and Done lookups too, so
      // the rows change in one publish instead of three; the rows already shown stay meanwhile.
      const cold = (data.status === 'loading' && hold > 0) || data.status === 'ready';
      try {
        const [active, archived] = await Promise.all([
          deps.list({ archived: false, scope }),
          deps.list({ archived: true, scope })
        ]);
        if (token !== loadToken) return;
        // `missing` reads refs only for sessions shown without any, as after a switch to lists
        // whose sessions another scope already read.
        const ids = [...active, ...archived]
          .map((session) => session.id)
          .filter((id) => options.refs !== 'missing' || data.refs[id] === undefined);
        let shown = !cold;
        if (shown) publish({ status: 'ready', active, archived });
        const found: Found = {};
        const loading = loadRefs(active, ids, token, () => shown, found);
        if (!shown) {
          let cancel = () => {};
          const deadline = new Promise<void>((resolve) => {
            cancel = later(hold > 0 ? hold : COLD_DEADLINE, resolve);
          });
          // A failure shows up when `loading` is awaited below, after the lists are published.
          await Promise.race([loading, deadline]).catch(() => {});
          cancel();
          if (token !== loadToken) return;
          shown = true;
          publish({
            status: 'ready',
            active,
            archived,
            ...(found.refs ? { refs: { ...data.refs, ...found.refs } } : {}),
            ...(found.extra ? { extra: { ...data.extra, ...found.extra } } : {})
          });
        }
        await loading;
      } catch {
        if (token === loadToken) publish({ status: 'error' });
      }
    },

    /**
     * Shows other lists at once, such as another scope's cached or derived sessions, and drops
     * loads in flight, whose answers belong to the lists shown before. Refs and Done lookups are
     * per session and stay. Without lists the page shows as loading until the next load.
     */
    show(lists: { active: SessionInfo[]; archived: SessionInfo[] } | undefined): void {
      loadToken++;
      publish(
        lists === undefined
          ? { status: 'loading', active: [], archived: [] }
          : { status: 'ready', active: lists.active, archived: lists.archived }
      );
    },

    /** Clears the lists and lookups, for a scope or project whose cache does not apply. */
    reset(): void {
      loadToken++;
      searchToken++;
      cancelSearch();
      extraRequested.clear();
      publish(initialData());
    },

    /**
     * Sets the search input. The loaded sessions are filtered at once; the server, which also
     * finds sessions outside the loaded lists and message text, is asked {@link SEARCH_DELAY} ms
     * after the last keystroke. An empty query clears the results.
     */
    search(query: string, archived: boolean, scope: PageScope): void {
      cancelSearch();
      const token = ++searchToken;
      const trimmed = query.trim();
      if (trimmed.length === 0) {
        // Clearing a clear search publishes nothing, so the rows are left alone.
        if (data.search !== undefined) publish({ search: undefined });
        return;
      }
      const local = localSearch(trimmed, archived ? data.archived : data.active, data.refs);
      const known = new Map(
        [...data.active, ...data.archived].map((session) => [session.id, session])
      );
      publish({
        search: {
          query: trimmed,
          status: 'searching',
          sessions: local.flatMap((hit) => known.get(hit.sessionID) ?? []),
          reasons: reasonsOf(local)
        }
      });
      cancelSearch = later(
        SEARCH_DELAY,
        () => void runSearch(trimmed, archived, scope, local, token)
      );
    },

    /**
     * Asks the forge for fresh state of the given sessions, then reclassifies Done. `signal`
     * cancels the request, such as when the view that asked closes.
     */
    async refresh(ids: string[], signal?: AbortSignal): Promise<void> {
      if (ids.length === 0 || signal?.aborted) return;
      try {
        const refs = await deps.refresh(ids.slice(0, RPC_BATCH), false, signal);
        const merged = { ...data.refs, ...refs };
        // The Done lookups the fresh refs call for go out first, so the rows change once.
        const found = await lookups(data.active, merged).catch(() => undefined);
        publish(
          found === undefined
            ? { refs: { ...data.refs, ...refs } }
            : { refs: { ...data.refs, ...refs }, extra: { ...data.extra, ...found } }
        );
      } catch {
        // The server plugin is optional; rows keep their cached refs.
      }
    },

    /**
     * Reads the given sessions' refs again without asking the forge, after a change the server
     * stored, such as an unlink. The server answers from its caches, so the rows follow at once.
     */
    async reread(ids: string[]): Promise<void> {
      const refs = await fetchRefs(ids);
      publish({ refs: { ...data.refs, ...refs } });
      await classify();
    },

    /**
     * Refetches one session's refs, branch pull requests and git checkout, ignoring the caches
     * (a rate limit still holds). Resolves to the forges that failed; throws when the server
     * plugin did not answer for the session.
     */
    async reload(sessionID: string): Promise<ProviderId[]> {
      const { [sessionID]: found } = await deps.refresh([sessionID], true);
      if (found === undefined) throw new Error(`No refs came back for ${sessionID}.`);
      const { failed = [], ...view } = found;
      publish({ refs: { ...data.refs, [sessionID]: view } });
      await classify();
      return failed;
    },

    /** Drops the Done lookups of a session after it ran again. */
    invalidate(sessionID: string): void {
      extraRequested.delete(sessionID);
      const { [sessionID]: _extra, ...extra } = data.extra;
      publish({ extra });
    },

    /** Moves a session between the lists after the server accepted an archive or restore. */
    archived(sessionID: string, archived: boolean, now: number): void {
      const session = [...data.active, ...data.archived].find((item) => item.id === sessionID);
      if (session === undefined) return;
      const { archived: _archived, ...time } = session.time;
      const moved: SessionInfo = { ...session, time: archived ? { ...time, archived: now } : time };
      const active = data.active.filter((item) => item.id !== sessionID);
      const rest = data.archived.filter((item) => item.id !== sessionID);
      publish({
        active: archived ? active : [moved, ...active],
        archived: archived ? [moved, ...rest] : rest,
        search: data.search && {
          ...data.search,
          sessions: data.search.sessions.filter((item) => item.id !== sessionID)
        }
      });
    },

    /** Removes a deleted session everywhere. */
    removed(sessionID: string): void {
      const keep = (item: SessionInfo) => item.id !== sessionID;
      publish({
        active: data.active.filter(keep),
        archived: data.archived.filter(keep),
        search: data.search && { ...data.search, sessions: data.search.sessions.filter(keep) }
      });
    },

    dispose(): void {
      disposed = true;
      cancelSearch();
    }
  };
}

export type PageController = ReturnType<typeof createPageController>;
