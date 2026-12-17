import type { RpcClient } from '@opencode/client';
import type { SuperSessions } from '../rpc.js';

// How the window reaches the server plugin. Psychoscript has no RPC client, only
// `Server.RpcAsync`, which posts `{ input }` to `/api/rpc/<id>/<method>` with the session's
// directory as the request's Location and answers with the raw HTTP response: `{ output }` on
// success, `{ type, data }` for an error a handler or the host raised.

/** The server plugin's id, which its RPC is registered under (src/rpc.ts). */
export const RPC_ID = 'opencode-super-sessions';

type Client = RpcClient<typeof SuperSessions>;

// biome-ignore lint/suspicious/noExplicitAny: matches any method's signature.
type AnyMethod = (...args: any) => any;

/** A method of the server plugin's RPC. */
export type Method = {
  [K in keyof Client]: Client[K] extends AnyMethod ? K : never;
}[keyof Client] &
  string;

/** What a method takes. */
export type Input<M extends Method> = Parameters<Extract<Client[M], AnyMethod>>[0];

/** What a method answers. */
export type Output<M extends Method> = Awaited<ReturnType<Extract<Client[M], AnyMethod>>>;

/** Where a call goes: a server by its `ServerInfo.key` and the Location of a directory on it. */
export interface Place {
  readonly server: string;
  readonly directory?: string | undefined;
}

/**
 * A failed call: `type` and `data` as the server sent them (`rpc.unavailable` when no plugin
 * registered the RPC there, a handler's own error name otherwise), or neither when nothing
 * answered.
 */
export class RpcFailure extends Error {
  readonly type: string | undefined;
  readonly data: unknown;
  readonly status: number;

  constructor(type: string | undefined, data: unknown, status: number) {
    super(type ?? `RPC failed with status ${status}`);
    this.type = type;
    this.data = data;
    this.status = status;
  }
}

/** Whether a call failed because the server runs no server half of this plugin. */
export function serverPluginMissing(error: unknown): boolean {
  return error instanceof RpcFailure && error.type === 'rpc.unavailable';
}

/** How long a call waits for a cold Location to load its plugins, as the TUI waits. */
const LOAD_WAIT = 5;
/** How often it looks, in seconds. */
const LOAD_POLL = 0.1;
/** How long one call may take before the window gives up on it, in seconds. */
const CALL_TIMEOUT = 30;

/** Calls the server plugin's RPC; see {@link createRpc}. */
export type Rpc = <M extends Method>(
  method: M,
  input: Input<M>,
  place: Place
) => Promise<Output<M>>;

/**
 * The window's RPC caller. The host answers a call on a Location whose plugins have not loaded
 * yet with `rpc.unavailable` (packages/server/src/handlers/rpc.ts:8 at v2.2.7), and a Location
 * starts cold the first time anything asks it, so a call first waits until the Location lists
 * plugins, once per server and directory. After that wait, `rpc.unavailable` means the server
 * plugin is not installed there.
 */
export function createRpc(server: ServerService): Rpc {
  const loaded = new Map<string, Promise<void>>();

  const waitForPlugins = async (place: Place) => {
    const deadline = Date.now() + LOAD_WAIT * 1000;
    while (Date.now() < deadline) {
      const answer = await server.RequestAsync('GET', '/api/plugin', undefined, options(place));
      if (!answer.ok) return;
      const data: unknown = answer.json?.data;
      if (Array.isArray(data) && data.length > 0) return;
      await task.wait(LOAD_POLL);
    }
  };

  const call = async <M extends Method>(
    method: M,
    input: Input<M>,
    place: Place
  ): Promise<Output<M>> => {
    const key = `${place.server}\n${place.directory ?? ''}`;
    let ready = loaded.get(key);
    if (ready === undefined) {
      ready = waitForPlugins(place).catch(() => undefined);
      loaded.set(key, ready);
    }
    await ready;
    const answer = await server.RpcAsync(RPC_ID, method, input, {
      ...options(place),
      timeout: CALL_TIMEOUT
    });
    if (answer.ok) return answer.json?.output as Output<M>;
    const body: unknown = answer.json;
    const record =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const type = typeof record.type === 'string' ? record.type : undefined;
    // The host drops idle Locations, so one that loaded before may be cold again.
    if (type === 'rpc.unavailable') loaded.delete(key);
    throw new RpcFailure(type, record.data, answer.status);
  };
  return call;
}

/** The request options of a place. */
function options(place: Place): ServerRequestOptions {
  return place.directory === undefined
    ? { server: place.server }
    : { server: place.server, directory: place.directory };
}
