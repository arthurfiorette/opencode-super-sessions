import { rpcError, serverPluginMissing } from './host/rpc.js';
import { type LinkFailure, linkReason } from './link-reason.js';

// Why a `link` RPC failed, read for the TUI browser (`src/page/view.ts`), which words it in its
// own copy. The Desktop plugin reads the same reasons through src/link-reason.ts.

export { FORGE_NAMES, type LinkFailure } from './link-reason.js';

/** Reads a `link` rejection. */
export function linkFailure(error: unknown): LinkFailure {
  const { type, data } = rpcError(error);
  return linkReason(type, data, serverPluginMissing(error));
}
