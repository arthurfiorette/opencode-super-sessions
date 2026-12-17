import type { Ref, RefKind, RefSource } from './ref.js';

// The plain helpers of refs, without the schemas in ./ref.ts: the Desktop plugin bundles these,
// and its engine cannot run zod (no `Proxy`, `Symbol()` or `new` on plain functions). ./ref.ts
// re-exports them for everything else.

/** Session metadata key that holds this plugin's links. Other metadata keys are preserved on write. */
export const METADATA_KEY = 'super-sessions';

/** Sources whose refs count toward Done and appear on the row. `mention` is excluded on purpose. */
export const TRACKED_SOURCES: ReadonlySet<RefSource> = new Set([
  'agent',
  'created',
  'manual',
  'prompt',
  'closes'
]);

/**
 * Stable identity of a ref, used for dedupe, dismissal and the snapshot cache.
 * Kind is part of the key because GitLab numbers merge requests and issues separately.
 */
export function refKey(ref: Ref): string {
  return `${ref.provider}:${ref.host}/${ref.repo}/${ref.kind}/${ref.number}`.toLowerCase();
}

/**
 * The short number a forge shows for a ref: `!12` for GitLab merge requests, `#12` otherwise.
 * GitLab numbers merge requests and issues separately, so `#12` there always means an issue.
 */
export function refNumber(ref: Pick<Ref, 'provider' | 'number'> & { kind?: RefKind }): string {
  return `${ref.provider === 'gitlab' && ref.kind === 'pr' ? '!' : '#'}${ref.number}`;
}

/** How a ref's kind reads in a label. GitLab calls its pull requests merge requests. */
export function refKind(ref: Pick<Ref, 'provider' | 'kind'>): string {
  if (ref.kind === 'issue') return 'issue';
  return ref.provider === 'gitlab' ? 'MR' : 'PR';
}
