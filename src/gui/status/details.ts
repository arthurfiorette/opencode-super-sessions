import { refKey } from '../../refs/keys.js';
import type { PullDetails, Ref, RefState } from '../../refs/ref.js';
import { CALL_TIMEOUT } from '../forge-queue.js';
import type { Win } from '../kit/window.js';
import type { RefsStore, SessionTarget } from '../refs-store.js';

// The checks of a session's pull requests, from `pull.details`, for the Work list's failed checks
// and the composer pill's rows. One cache per window for both surfaces, so a pull request both
// show is asked for once. Each call takes its turn in the window's forge queue: it may wait on
// the forge for 15 s.

/** The pull request details of the window; see {@link pullDetailsOf}. */
export interface PullDetailsStore {
  /**
   * A pull request's details as the window last read them, asked for again whenever its check
   * counts change, so a new CI result lists its checks. Undefined while the first answer is out,
   * after a failed first read and on a server without the server half; a failed later read keeps
   * the previous details. Safe in a render: the request starts after it. Put {@link version} in
   * the memo version of what draws it.
   */
  read(target: SessionTarget, ref: Ref, state: RefState | undefined): PullDetails | undefined;
  /** Grows whenever an answer came in, after which the window redraws. */
  version(): number;
}

/** What the window holds for one pull request. */
interface Entry {
  /** The check counts the last request was made for. */
  stamp: string;
  details: PullDetails | undefined;
  /** Counts the requests, so only the latest one's answer lands. */
  asked: number;
}

/** What a pull request's details depend on, as one string. */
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

/** One store per refs store, which setup makes once per window. */
const stores = new WeakMap<RefsStore, PullDetailsStore>();

/**
 * The window's {@link PullDetailsStore}, made on first use. Keyed by the window's refs store,
 * whose queue it shares, so a reload starts a new one with the new window.
 */
export function pullDetailsOf(win: Win, refs: RefsStore): PullDetailsStore {
  let store = stores.get(refs);
  if (store === undefined) {
    store = createPullDetails(win, refs);
    stores.set(refs, store);
  }
  return store;
}

/** Creates the store; see {@link pullDetailsOf}. */
function createPullDetails(win: Win, refs: RefsStore): PullDetailsStore {
  const changed = win.ctx.CreateSignal<[]>();
  // Pull requests are the same on every session of a server, so the server and the ref name one.
  const entries = new Map<string, Entry>();
  win.ctx.Disposing.Connect(() => entries.clear());

  /** Asks for a pull request's details once its turn in the server's line comes. */
  const ask = (key: string, entry: Entry, target: SessionTarget, ref: Ref) => {
    const asked = ++entry.asked;
    task.defer(() => {
      void refs.queue
        .run(target.server, () => win.rpc.call('pull.details', { ref }, target, CALL_TIMEOUT))
        .then(
          (details) => {
            if (entries.get(key) !== entry || entry.asked !== asked) return;
            entry.details = details;
            changed.Fire();
          },
          // Keep what is on screen: the next CI change asks again.
          () => {}
        );
    });
  };

  return {
    read(target, ref, state) {
      const key = `${target.server}\n${refKey(ref)}`;
      const stamp = stampOf(state);
      let entry = entries.get(key);
      if (entry === undefined) {
        entry = { stamp, details: undefined, asked: 0 };
        entries.set(key, entry);
        ask(key, entry, target, ref);
      } else if (entry.stamp !== stamp) {
        entry.stamp = stamp;
        ask(key, entry, target, ref);
      }
      return entry.details;
    },
    version: () => changed.Version()
  };
}
