import { sessionNotFound } from '../host/gui.js';
import type { Win } from './kit/window.js';

// Which sessions of one server run. Every row, count and rule of the window that says a session
// runs reads it here, and nothing else in the window decides it.
//
// The server is the only one that knows: `GET /api/session/active` lists what it runs. Its run
// events move the set between two checks, and a check replaces the set, so an event that got lost
// with a connection or a restart is wrong for one check at most. The app's own copies only fill
// the time before the first answer and say when to check early: `Sessions.Changed` never fires
// for a server the window does not work with, so nothing may wait on it.

/** How old the last check may be while something shows this state. */
const CHECK_EVERY = 15_000;

/**
 * How long the server may still list a run after the event of its end: it publishes the event
 * while the run settles and forgets the run after (`settledExit` and `executions.delete` in
 * packages/core/src/session/run-coordinator.ts:204-267 at v2.6.7).
 */
const SETTLE = 5_000;

/** The events a run ends with. */
const RUN_ENDS = [
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted'
] as const;

/** Session events after which a session runs, or no longer does. */
export const RUN_CHANGES = ['session.execution.started', ...RUN_ENDS] as const;

/** Which sessions of one server run; see {@link createRuns}. */
export interface Runs {
  /** Whether the session or one of its subagents runs. */
  has(sessionID: string): boolean;
  /** The running sessions that are nobody's subagent, and the roots of running subagents. */
  roots(): readonly string[];
  /** Checks with the server, unless it answered or was asked in the last {@link CHECK_EVERY}. */
  check(): void;
  /** Checks with the server at the next chance: what is known may be out of date. */
  doubt(): void;
  /** Keeps the state checked for as long as `visible` answers true. */
  keep(visible: () => boolean): void;
  /** Calls `listener` whenever {@link roots} changed. */
  onChange(listener: () => void): void;
  /**
   * Calls `listener` with the sessions a check found running or ended without their event, whose
   * other facts the window missed as well.
   */
  onMissed(listener: (sessionIDs: readonly string[]) => void): void;
}

/** Follows the runs of one server. Call it once per server; it ends with the window. */
export function createRuns(win: Win, server: string): Runs {
  const { Sessions } = win.services;
  const client = win.client(server);
  const changes: (() => void)[] = [];
  const misses: ((sessionIDs: readonly string[]) => void)[] = [];
  const watched: (() => boolean)[] = [];
  /** Whether anything on screen shows this state. */
  const visible = () => watched.some((shows) => shows());

  // The sessions that run themselves, without their ancestors. The app's copies until a check
  // answers.
  let active = new Set(
    Sessions.List({ server })
      .filter((session) => session.busy)
      .map((session) => session.id)
  );
  /** When each run ended by its event, for {@link SETTLE}. */
  const ended = new Map<string, number>();

  // The parents the server named for sessions the app holds no copy of: the app lists a server's
  // root sessions, and a subagent only once something loaded it.
  const parents = new Map<string, string | undefined>();
  const asking = new Set<string>();
  /** A session's parent, `null` while unknown. */
  const parentOf = (id: string): string | undefined | null => {
    if (parents.has(id)) return parents.get(id);
    const live = Sessions.Get(id, server);
    if (live === null || live === undefined) return null;
    parents.set(id, live.parentId);
    return live.parentId;
  };

  let family = new Set<string>();
  let tops: string[] = [];
  /** Works out the families again, and tells the listeners when other roots run. */
  const settle = () => {
    const was = tops.join('\n');
    family = new Set();
    const found = new Set<string>();
    for (const running of active) {
      let id = running;
      // A cycle in the parent links stops at a session already seen.
      while (!family.has(id)) {
        family.add(id);
        const parent = parentOf(id);
        // A session whose parent is unknown is no root yet: a subagent would list as one.
        if (parent === null) break;
        if (parent === undefined) {
          found.add(id);
          break;
        }
        id = parent;
      }
    }
    tops = [...found].sort();
    if (tops.join('\n') !== was) for (const listener of changes) listener();
  };

  /** Asks the server for the parents {@link settle} missed. */
  const learnParents = () => {
    for (const id of family) {
      if (asking.has(id) || parentOf(id) !== null) continue;
      asking.add(id);
      client.session
        .get({ sessionID: id })
        .then(
          (info) => void parents.set(id, info.parentID),
          (error: unknown) => {
            // Deleted meanwhile. Any other failure is asked again with the next check.
            if (sessionNotFound(error)) active.delete(id);
          }
        )
        .finally(() => {
          asking.delete(id);
          settle();
          // The parent may be one the app holds no copy of either.
          if (parents.get(id) !== undefined) learnParents();
        });
    }
  };

  // What the run events said while a check was under way: newer than its answer.
  let during: Map<string, boolean> | undefined;
  let askedAt = 0;
  /** Replaces the set with what the server runs. */
  const ask = () => {
    if (during !== undefined) return;
    askedAt = Date.now();
    const news = new Map<string, boolean>();
    during = news;
    client.session
      .active()
      .then((ids) => {
        const next = new Set(ids);
        let settling = false;
        for (const [id, at] of ended) {
          if (Date.now() - at > SETTLE) ended.delete(id);
          else if (next.delete(id)) settling = true;
        }
        for (const [id, runs] of news) {
          if (runs) next.add(id);
          else next.delete(id);
        }
        const missed = [
          ...[...next].filter((id) => !active.has(id)),
          ...[...active].filter((id) => !next.has(id))
        ];
        active = next;
        // Still listed right after its end: settling, or running again. The next check tells.
        if (settling) askedAt = Date.now() - CHECK_EVERY + SETTLE;
        settle();
        learnParents();
        if (missed.length > 0) for (const listener of misses) listener(missed);
      })
      .catch(() => {
        // The set stays as the events left it, and the next check asks again.
      })
      .finally(() => {
        during = undefined;
      });
  };

  let queued = false;
  /** See {@link Runs.check}. Asks after the current render or event. */
  const check = () => {
    if (queued || Date.now() - askedAt < CHECK_EVERY) return;
    queued = true;
    task.defer(() => {
      queued = false;
      ask();
    });
  };
  /** See {@link Runs.doubt}. */
  const doubt = () => {
    askedAt = 0;
    if (visible()) check();
  };

  /** Takes in a run event. */
  const move = (id: string, runs: boolean) => {
    during?.set(id, runs);
    if (runs) {
      active.add(id);
      ended.delete(id);
    } else {
      active.delete(id);
      ended.set(id, Date.now());
    }
    settle();
    if (visible()) learnParents();
  };
  const offs = [
    win.events.on('session.execution.started', (event) => {
      if (event.server === server) move(event.data.sessionID, true);
    }),
    ...RUN_ENDS.map((type) =>
      win.events.on(type, (event) => {
        if (event.server === server) move(event.data.sessionID, false);
      })
    ),
    win.events.on('session.deleted', (event) => {
      if (event.server === server) move(event.data.sessionID, false);
    })
  ];
  // The app disagrees: one of the two missed something.
  Sessions.Changed.Connect(({ id }) => {
    const live = Sessions.Get(id, server);
    if (live === null || live === undefined || live.busy === family.has(id)) return;
    const at = ended.get(id);
    if (at === undefined || Date.now() - at > SETTLE) doubt();
  });

  // Not through `check`, whose own limit would skip every other turn.
  const timer = setInterval(() => {
    if (visible()) ask();
  }, CHECK_EVERY);
  win.ctx.Disposing.Connect(() => {
    clearInterval(timer);
    for (const off of offs) off();
  });

  settle();
  return {
    has: (sessionID) => family.has(sessionID),
    roots: () => tops,
    check,
    doubt,
    keep: (shows) => void watched.push(shows),
    onChange: (listener) => void changes.push(listener),
    onMissed: (listener) => void misses.push(listener)
  };
}
