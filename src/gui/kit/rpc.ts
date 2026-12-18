import {
  callRpc,
  type HostServer,
  type RpcInput,
  type RpcMethod,
  type RpcOutput,
  windowClient
} from '../../host/gui.js';
import { rpcError } from '../../host/rpc-error.js';

// The server plugin's RPC from the window: which Location of a server a call goes to, and the
// wait for that Location's plugins before the first call. The app lists several servers and a
// session belongs to one; the server half answers only on servers where it is installed, and a
// call there rejects with `rpc.unavailable` (`serverPluginMissing` in src/host/rpc-error.ts).

// How long a call waits for a cold Location to load its plugins, and how often it looks, as the
// TUI's client does (src/host/rpc.ts).
const LOAD_WAIT = 5000;
const LOAD_POLL = 25;

/** How long a directory whose lookup failed sends its calls to the default Location. */
const UNREACHABLE_RETRY = 60_000;

/** A directory's Location lookup: whether it resolved, and when it failed. */
interface Lookup {
  readonly reachable: Promise<boolean>;
  failedAt?: number;
}

/** Where a call goes: a server by its key, and the directory whose Location answers. */
export interface RpcTarget {
  readonly server: string;
  /** Without one, the server's default Location answers. */
  readonly directory?: string | undefined;
}

/** The server plugin's RPC for the window; see {@link createRpc}. */
export interface WindowRpc {
  /**
   * Calls a method at the target's Location once its plugins loaded. A directory that no longer
   * resolves, such as a worktree the cleanup removed, is answered by the server's default
   * Location instead (`src/page/model.ts` does the same with the TUI's own Location). `timeout`
   * is in seconds; the app has no way to abort a call that is under way.
   */
  call<M extends RpcMethod>(
    method: M,
    input: RpcInput<M>,
    target: RpcTarget,
    timeout?: number
  ): Promise<RpcOutput<M>>;
  /**
   * Starts what the first call to a Location waits for, without waiting, so it runs beside a
   * list load instead of after it.
   */
  warm(target: RpcTarget): void;
  /** Forgets what is known of a server, which may have restarted. */
  forget(server: string): void;
}

/** Resolves after `ms`. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Creates the window's RPC over the app's `Server` service. Call it once per window. */
export function createRpc(host: HostServer): WindowRpc {
  // Locations whose plugins have loaded, per server, by directory (`''` for the default one).
  const loaded = new Map<string, Map<string, Promise<void>>>();
  // Location lookups per server, by directory.
  const lookups = new Map<string, Map<string, Lookup>>();

  /**
   * Polls a Location's plugin list until it has entries, for at most {@link LOAD_WAIT}. A
   * Location lists no plugins until its first activation is done
   * (packages/core/src/plugin.ts:40 at v2.6.4), so a non-empty list means the server plugin, when
   * installed, has registered its handlers.
   */
  const waitForPlugins = async (server: string, directory: string | undefined) => {
    const client = windowClient(host, server);
    const deadline = Date.now() + LOAD_WAIT;
    while (Date.now() < deadline) {
      try {
        const plugins = await client.plugin.list(directory === undefined ? {} : { directory });
        if (plugins.data.length > 0) return;
      } catch {
        // A Location that fails to list fails the call too, with its own error.
        return;
      }
      await sleep(LOAD_POLL);
    }
  };

  /** Resolves once the Location has loaded its plugins, or after {@link LOAD_WAIT} regardless. */
  const pluginsLoaded = (server: string, directory: string | undefined): Promise<void> => {
    let ready = loaded.get(server);
    if (ready === undefined) {
      ready = new Map();
      loaded.set(server, ready);
    }
    const key = directory ?? '';
    const known = ready.get(key);
    if (known !== undefined) return known;
    const waiting = waitForPlugins(server, directory);
    ready.set(key, waiting);
    return waiting;
  };

  /**
   * The directory to send a call to: the target's own while its Location resolves, else none. A
   * failed directory is looked up again after {@link UNREACHABLE_RETRY}.
   */
  const reachable = async (server: string, directory: string): Promise<string | undefined> => {
    let known = lookups.get(server);
    if (known === undefined) {
      known = new Map();
      lookups.set(server, known);
    }
    let lookup = known.get(directory);
    if (lookup?.failedAt !== undefined && Date.now() - lookup.failedAt > UNREACHABLE_RETRY) {
      lookup = undefined;
    }
    if (lookup === undefined) {
      const entry: Lookup = {
        reachable: windowClient(host, server)
          .location.get({ directory })
          .then(
            () => true,
            () => {
              entry.failedAt = Date.now();
              return false;
            }
          )
      };
      lookup = entry;
      known.set(directory, entry);
    }
    return (await lookup.reachable) ? directory : undefined;
  };

  /** The directory of a target once its Location is known to resolve. */
  const directoryOf = (target: RpcTarget): Promise<string | undefined> =>
    target.directory === undefined
      ? Promise.resolve(undefined)
      : reachable(target.server, target.directory);

  return {
    call(method, input, target, timeout) {
      // Promise chains, not `await`: awaiting a method's generic answer loses its type.
      return directoryOf(target).then((directory) =>
        pluginsLoaded(target.server, directory).then(() =>
          callRpc(host, { server: target.server, directory, timeout }, method, input).catch(
            (error: unknown): never => {
              // The host drops idle Locations, so one that loaded before may be cold again:
              // look again on the next call.
              if (rpcError(error).type === 'rpc.unavailable') {
                loaded.get(target.server)?.delete(directory ?? '');
              }
              throw error;
            }
          )
        )
      );
    },
    warm(target) {
      void directoryOf(target).then((directory) => pluginsLoaded(target.server, directory));
    },
    forget(server) {
      loaded.delete(server);
      lookups.delete(server);
    }
  };
}
