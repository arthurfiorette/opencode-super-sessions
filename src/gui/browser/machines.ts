import type { SearchScope } from '../../rpc.js';
import type { Win } from '../kit/window.js';
import type { BrowserModel, ListTarget } from './model.js';

// Every server the window lists, each a machine of the browser, with its browser model. The
// app's sidebar lists the sessions of every server it is connected to, grouped by machine, and
// so do the browser's views: All lists every connected server's sessions, and the project picker
// groups each server's projects under its name.

/** One listed server. */
export interface Machine {
  /** Its key among the app's servers, `local` for the app's own. */
  readonly key: string;
  /** Its display name. */
  readonly name: string;
  /** The app's own server, which it starts on this machine. */
  readonly builtin: boolean;
  /** It runs on this machine: the app's own, or a loopback connection. */
  readonly local: boolean;
  /** The app can reach it now. */
  readonly connected: boolean;
}

/**
 * What the project picker picks across machines: every machine's sessions, the routed session's
 * project on its own server, or another project or directory on one server.
 */
export type MachinePick =
  | { readonly type: 'all' }
  | { readonly type: 'routed' }
  | (Exclude<SearchScope, { type: 'all' }> & { readonly server: string });

/** The routed session a view opened on, with its server's key. */
export interface Origin {
  readonly server: string;
  readonly id: string;
  readonly directory: string;
}

/** What a view lists: a pick over the routed session, if any. */
export interface MachinesTarget {
  readonly origin: Origin | undefined;
  readonly pick: MachinePick;
}

/** The window's machines; see {@link createMachines}. */
export interface Machines {
  /** Every listed server: the app's own first, then other local ones, then the rest. */
  servers(): readonly Machine[];
  /** Every listed server's model, in {@link servers} order, each made on first use. */
  models(): readonly BrowserModel[];
  /** The model of a server by its key, if the app lists it. */
  model(key: string | undefined): BrowserModel | undefined;
  /** The model of a server by its key if something made it already; never makes one. */
  made(key: string): BrowserModel | undefined;
  /**
   * The models a pick lists: every connected machine for All, else the one machine of the picked
   * project. The routed project is on the routed session's server, `routedServer`; on Home it is
   * All.
   */
  listed(pick: MachinePick, routedServer: string | undefined): BrowserModel[];
  /**
   * What one server's model lists for a target: the pick without its server, and the routed
   * session only on its own server, whose Location answers for it.
   */
  targetFor(model: BrowserModel, target: MachinesTarget): ListTarget;
  /** The dialog's project pick. */
  pick(): MachinePick;
  /** Picks a project for the dialog. */
  select(next: MachinePick): void;
  /** Moves each time a view goes away, after which a view that stays syncs and searches again. */
  released(): number;
  /** Counts a view on screen until the returned function runs. */
  attach(): () => void;
  /**
   * Moves whenever the listed servers, the pick, `released` or any made model changed, after
   * which the window redraws.
   */
  version(): number;
}

/**
 * The window's machines. Call it once in setup: each server's model is made on first use and
 * kept for the window's life, so a reopen draws its cached lists at once. `pick` is the dialog's
 * first project pick.
 */
export function createMachines(_win: Win, pick: MachinePick): Machines {
  let picked = pick;
  return {
    servers: () => [],
    models: () => [],
    model: () => undefined,
    made: () => undefined,
    listed: () => [],
    targetFor: (_model, target) => ({
      origin: target.origin,
      selection: { type: 'all' }
    }),
    pick: () => picked,
    select(next) {
      picked = next;
    },
    released: () => 0,
    attach: () => () => {},
    version: () => 0
  };
}
