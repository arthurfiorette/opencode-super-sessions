import type { SessionInfo } from '@opencode/client';
import type { PageController, PageData, PageScope } from '../../page/state.js';
import type { SearchScope } from '../../rpc.js';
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

/**
 * Loads the sessions of one server for every view of the window. Call it once per server; its
 * event listeners keep the cached lists current between opens, and end with the window.
 */
export function createBrowserModel(_win: Win, _server: string): BrowserModel {
  throw new Error('The browser model is not ported yet');
}
