import type { SessionInfo } from '@opencode/client';
import { activityTime, isUnread } from '../../host/session-info.js';

// The rules of the side tab's Working section: which sessions need the user, why, and in which
// order. A session lists when it waits on the user, runs, or finished unread in the last day, on
// every connected machine; waiting ones first, then running, then unread, each kind newest
// first. The state these read lives in ./activity.ts.

/** Why a session needs the user, in the order the section lists them. */
export type Attention = 'waiting' | 'running' | 'unread';

/** What a waiting session waits for. */
export type Waiting = 'permission' | 'question' | undefined;

/** How long a finished, unread session stays listed after its run ended. */
export const UNREAD_FOR = 24 * 3_600_000;

/** The place of each {@link Attention} in the list. */
const RANK: Readonly<Record<Attention, number>> = { waiting: 0, running: 1, unread: 2 };

/** The app's live copy of a session, as far as a row reads it. */
export type LiveFacts = Pick<
  Session,
  'title' | 'directory' | 'projectId' | 'parentId' | 'created' | 'updated'
>;

/** A session as the Working and Pinned rows draw it. */
export interface ShelfEntry {
  /** `${server key}\n${session id}`, unique across machines, as a pin's. */
  readonly key: string;
  readonly server: string;
  readonly id: string;
  /** Its title; undefined when it has none yet. */
  readonly title: string | undefined;
  readonly directory: string;
  readonly projectID: string | undefined;
  /** Why it needs the user, if it does. */
  readonly attention: Attention | undefined;
  readonly waiting: Waiting;
  /** When it last ran or finished, for its age and its place within its kind. */
  readonly at: number;
}

/** A listed {@link ShelfEntry}, which always needs the user. */
export interface WorkingEntry extends ShelfEntry {
  readonly attention: Attention;
}

/**
 * Why a session needs the user: it waits, else it runs, else it finished a run the user has not
 * looked at since. `since`, when given, leaves out a run that ended before it.
 */
export function attentionOf(
  waiting: Waiting,
  running: boolean,
  copy: SessionInfo | undefined,
  since?: number
): Attention | undefined {
  if (waiting !== undefined) return 'waiting';
  if (running) return 'running';
  if (copy === undefined || !isUnread(copy)) return undefined;
  return since === undefined || (copy.time.idle ?? 0) >= since ? 'unread' : undefined;
}

/** One machine's sessions and what the app and the server say of them. */
export interface MachineFacts {
  /** The server's key. */
  readonly server: string;
  /** Every project's active root sessions as the server listed them, once it did. */
  readonly listed: readonly SessionInfo[] | undefined;
  /** Server copies newer than the list's, by session id. */
  readonly copies: ReadonlyMap<string, SessionInfo>;
  /** Sessions seen running or waiting since the window opened. */
  readonly seen: Iterable<string>;
  /** The app's live copy of a session, if it holds one. */
  live(id: string): LiveFacts | undefined;
  /** Whether the session or one of its subagents runs, by the app. */
  running(id: string): boolean;
  waiting(id: string): Waiting;
  /** The time the 24-hour cut counts back from. */
  readonly now: number;
}

/**
 * One machine's listed sessions, in no order. The candidates are the server's every-project list
 * and every session seen running or waiting since the window opened, so one created after the
 * list loaded, or older than its 200 rows, still lists while it runs and once it finished.
 * Subagents and archived sessions never list.
 */
export function machineEntries(facts: MachineFacts): WorkingEntry[] {
  const listed = new Map((facts.listed ?? []).map((session) => [session.id, session]));
  const since = facts.now - UNREAD_FOR;
  const entries: WorkingEntry[] = [];
  for (const id of new Set([...listed.keys(), ...facts.seen])) {
    const copy = facts.copies.get(id) ?? listed.get(id);
    const live = facts.live(id);
    if (copy === undefined && live === undefined) continue;
    // Subagents list under their root in the browser and the app's sidebar, never alone.
    if ((copy?.parentID ?? live?.parentId) !== undefined) continue;
    if (copy?.time.archived !== undefined) continue;
    const waiting = facts.waiting(id);
    // Only the app's live state says a session runs: a server copy may predate its run's end.
    const attention = attentionOf(waiting, facts.running(id), copy, since);
    if (attention === undefined) continue;
    entries.push({ ...shelfFacts(facts.server, id, copy, live, facts.now), attention, waiting });
  }
  return entries;
}

/**
 * What a row shows of a session besides its state: the server's copy, else the app's live one
 * until the copy is read.
 */
export function shelfFacts(
  server: string,
  id: string,
  copy: SessionInfo | undefined,
  live: LiveFacts | undefined,
  now: number
): Omit<ShelfEntry, 'attention' | 'waiting'> {
  return {
    key: `${server}\n${id}`,
    server,
    id,
    title: (live?.title || copy?.title) ?? undefined,
    directory: copy?.location.directory ?? live?.directory ?? '',
    projectID: copy?.projectID ?? live?.projectId,
    at: copy !== undefined ? activityTime(copy) : (live?.updated ?? live?.created ?? now)
  };
}

/**
 * The Working list: every machine's entries in the machines' order, each session once (the same
 * server reached twice, such as the app's own and a loopback connection to its port, lists it
 * under the first, as the browser merges them), without the pinned ones, which list under Pinned
 * only, sorted by kind and then newest first.
 */
export function workingList(
  machines: readonly (readonly WorkingEntry[])[],
  pinned: ReadonlySet<string>
): WorkingEntry[] {
  const ids = new Set<string>();
  const entries: WorkingEntry[] = [];
  for (const machine of machines) {
    for (const entry of machine) {
      if (ids.has(entry.id)) continue;
      ids.add(entry.id);
      if (!pinned.has(entry.key)) entries.push(entry);
    }
  }
  return entries.sort((a, b) => RANK[a.attention] - RANK[b.attention] || b.at - a.at);
}

/** The words of a row's age. */
export interface AgeCopy {
  readonly now: string;
  minutes(count: number): string;
  hours(count: number): string;
  days(count: number): string;
}

/**
 * A row's age as the app's sidebar writes it: "now" under a minute, then `5m`, `3h` and `2d`.
 * The tab redraws its ages by the minute.
 */
export function shelfAge(then: number, now: number, copy: AgeCopy): string {
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return copy.now;
  if (seconds < 3600) return copy.minutes(Math.floor(seconds / 60));
  if (seconds < 86_400) return copy.hours(Math.floor(seconds / 3600));
  return copy.days(Math.floor(seconds / 86_400));
}
