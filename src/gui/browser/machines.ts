import { LOCAL_SERVER, serverReachable } from '../../host/gui.js';
import type { SearchScope } from '../../rpc.js';
import type { Win } from '../kit/window.js';
import {
  type BrowserModel,
  createBrowserModel,
  type ListTarget,
  type ProjectSelection
} from './model.js';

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
 * Every server the app lists, as machines in their order: the app's own first, then other
 * loopback connections, then the rest as the app lists them, so the picker and All start with
 * this machine's sessions.
 */
export function listMachines(servers: Pick<ServersService, 'List' | 'Health'>): Machine[] {
  const rank = (machine: Machine) => (machine.builtin ? 0 : machine.local ? 1 : 2);
  return servers
    .List()
    .map((info) => ({
      key: info.key,
      name: info.name,
      builtin: info.key === LOCAL_SERVER,
      local: info.isLocal,
      connected: serverReachable(info, servers.Health(info.key))
    }))
    .sort((a, b) => rank(a) - rank(b));
}

/** Whether two machine lists hold the same machines in the same order and states. */
function sameMachines(a: readonly Machine[], b: readonly Machine[]): boolean {
  return (
    a.length === b.length &&
    a.every((machine, index) => {
      const other = b[index];
      return (
        other !== undefined &&
        machine.key === other.key &&
        machine.name === other.name &&
        machine.builtin === other.builtin &&
        machine.local === other.local &&
        machine.connected === other.connected
      );
    })
  );
}

/**
 * The window's machines. Call it once in setup: each server's model is made on first use and
 * kept for the window's life, so a reopen draws its cached lists at once. `pick` is the dialog's
 * first project pick.
 */
export function createMachines(win: Win, pick: MachinePick): Machines {
  const { Servers } = win.services;
  const changed = win.ctx.CreateSignal<[]>();
  // By server key, for the window's life.
  const models = new Map<string, BrowserModel>();
  /** The server's browser model, made on first use. */
  const modelFor = (key: string): BrowserModel => {
    const known = models.get(key);
    if (known !== undefined) return known;
    const made = createBrowserModel(win, key);
    models.set(key, made);
    return made;
  };

  // Kept while the app's list says the same, so a view's memo of it holds.
  let servers = listMachines(Servers);
  Servers.Changed.Connect(() => {
    const next = listMachines(Servers);
    if (sameMachines(servers, next)) return;
    for (const machine of next) {
      // A server that comes back may have restarted, with its plugins loaded afresh.
      const before = servers.find((item) => item.key === machine.key);
      if (machine.connected && before?.connected === false) win.rpc.forget(machine.key);
    }
    servers = next;
    changed.Fire();
  });

  /**
   * The model of every listed server, connected or not. Read only by views, so no model and none
   * of its event listeners exist before the first use.
   */
  const all = () => servers.map((machine) => modelFor(machine.key));

  let picked = pick;
  // Counts the views that went away. A view that stays syncs and searches again, since the one
  // that left may have listed or searched for something else.
  let released = 0;

  /** The model of a server by key, if the app lists it. */
  const byKey = (key: string | undefined) =>
    key === undefined || !servers.some((machine) => machine.key === key)
      ? undefined
      : modelFor(key);

  return {
    servers: () => servers,
    models: all,
    model: byKey,
    made: (key) => models.get(key),
    listed(current, routedServer) {
      if (current.type === 'routed' && routedServer !== undefined) {
        const routed = byKey(routedServer);
        return routed === undefined ? [] : [routed];
      }
      if (current.type === 'project' || current.type === 'directory') {
        const owner = byKey(current.server);
        return owner === undefined ? [] : [owner];
      }
      return servers.filter((machine) => machine.connected).map((machine) => modelFor(machine.key));
    },
    targetFor(model, target) {
      const { pick: current, origin } = target;
      const selection: ProjectSelection =
        current.type === 'project'
          ? { type: 'project', project: current.project, subpath: current.subpath }
          : current.type === 'directory'
            ? { type: 'directory', directory: current.directory }
            : current;
      return {
        origin:
          origin !== undefined && origin.server === model.server
            ? { id: origin.id, directory: origin.directory }
            : undefined,
        selection
      };
    },
    pick: () => picked,
    select(next) {
      picked = next;
      changed.Fire();
    },
    released: () => released,
    attach(): () => void {
      let done = false;
      return () => {
        if (done) return;
        done = true;
        released++;
        changed.Fire();
      };
    },
    // Each made model fires its own signal, which redraws the window; the sum moves with any.
    version() {
      let sum = changed.Version();
      for (const model of models.values()) sum += model.version();
      return sum;
    }
  };
}
