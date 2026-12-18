// How the server plugin's RPC errors come back to a client, and how long a client waits for a
// cold Location's plugins. No imports, so the Desktop window can load it. Line numbers refer to the OpenCode repository at v2.6.4.

/**
 * How long a call waits for a cold Location to load its plugins before the first call. The
 * host's own one-shot commands use the same number (packages/cli/src/services/
 * plugin-startup.ts:10).
 */
export const LOAD_WAIT = 5000;

/** How often a call waiting on {@link LOAD_WAIT} looks at the Location's plugins again. */
export const LOAD_POLL = 25;

/**
 * Whether a call failed because the Location runs no handler for this plugin's RPC: the host
 * answers `rpc.unavailable` for an id nothing registered (packages/core/src/rpc.ts:112).
 * `pluginRpc` in `src/host/rpc.ts` waits for the Location's plugins first, so after it this means
 * the server plugin is not installed there, as on a remote server the desktop app connects to.
 */
export function serverPluginMissing(error: unknown): boolean {
  return rpcError(error).type === 'rpc.unavailable';
}

/**
 * Whether a call failed because the server plugin there has no such method: the host answers
 * `rpc.method_not_found` for a method the registered definition lacks
 * (packages/core/src/rpc.ts:114), as an older plugin version on another machine does
 * for a method added since.
 */
export function rpcMethodMissing(error: unknown): boolean {
  return rpcError(error).type === 'rpc.method_not_found';
}

/**
 * The `type` and `data` of an error a handler returned with `invocation.error`, which the client
 * rejects with as an `RpcError` (packages/protocol/src/errors.ts:21). Both are undefined for any
 * other failure, such as a daemon without the server plugin.
 */
export function rpcError(error: unknown): { type?: unknown; data?: unknown } {
  if (typeof error !== 'object' || error === null) return {};
  return {
    ...('type' in error ? { type: error.type } : {}),
    ...('data' in error ? { data: error.data } : {})
  };
}
