import { refKey } from '../refs/keys.js';
import type { PullDetails, Ref, RefState } from '../refs/ref.js';
import type { ForgeLine } from './forge-line.js';
import type { Target } from './refs.js';
import type { Rpc } from './rpc.js';

// The checks of a session's pull requests, from `pull.details`, for the Work list's failed checks
// and the composer pill's rows. A pull request's details load again whenever its check counts
// change, so a new CI result lists its checks.

/** The shared pull request details; see {@link createDetailsStore}. */
export interface DetailsStore {
  /**
   * The details of a pull request, safe in a render: what the last answer held, while a pull
   * request read for the first time, or whose checks changed since, loads in a task. Undefined
   * while loading, after a failed first load, and on a server without the server plugin; a
   * failed later load keeps the previous details.
   */
  read(target: Target, ref: Ref, state: RefState | undefined): PullDetails | undefined;
  /** Changes with every answer: put it in a memo's version. */
  version(): number;
}

/** One pull request's details, and the check counts they were asked for. */
interface Entry {
  stamp: string;
  details: PullDetails | undefined;
}

/** What the details depend on: the pull request's check counts. */
function stampOf(state: RefState | undefined): string {
  const review = state?.review;
  return [
    review?.checks,
    review?.checksPassed,
    review?.checksTotal,
    review?.checksFailed,
    review?.checksPending
  ].join('/');
}

/** Creates the store. Call it once in the window's setup. */
export function createDetailsStore(input: {
  readonly rpc: Rpc;
  readonly line: ForgeLine;
  readonly signal: ScriptSignal;
}): DetailsStore {
  const entries = new Map<string, Entry>();
  return {
    read(target, ref, state) {
      const key = `${target.server}\n${refKey(ref)}`;
      const stamp = stampOf(state);
      const entry = entries.get(key);
      if (entry !== undefined && entry.stamp === stamp) return entry.details;
      const next: Entry = { stamp, details: entry?.details };
      entries.set(key, next);
      task.defer(() => {
        void input.line
          .run(target.server, () =>
            input.rpc(
              'pull.details',
              { ref },
              { server: target.server, directory: target.directory }
            )
          )
          .then(
            (details) => {
              if (entries.get(key) !== next) return;
              next.details = details;
              input.signal.Fire();
            },
            // Keep what is on screen: the next CI change or session run asks again.
            () => undefined
          );
      });
      return next.details;
    },
    version: () => input.signal.Version()
  };
}
