import type { ProviderId, Ref, RefKind, RefSource, SessionRefs } from './ref.js';

// The runtime parts of `src/refs/ref.ts` that need no zod, so the Desktop window can load them.
// `ref.ts` re-exports them.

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

/** Whether a value is a {@link ProviderId}, as `providerIdSchema` in `ref.ts` accepts it. */
function isProviderId(value: unknown): value is ProviderId {
  return value === 'github' || value === 'gitlab';
}

/**
 * The ref a {@link refKey} names, lowercase as the key is, or undefined for any other key. Read
 * where only a key is stored, such as a dismissal.
 */
export function refFromKey(key: string): Ref | undefined {
  const match = /^([^:]+):([^/]+)\/(.+)\/(pr|issue)\/(\d+)$/u.exec(key);
  const provider = match?.[1];
  if (!match || !isProviderId(provider) || !match[2] || !match[3]) return undefined;
  return {
    provider,
    host: match[2],
    repo: match[3],
    kind: match[4] === 'pr' ? 'pr' : 'issue',
    number: Number(match[5])
  };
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

/**
 * Whether the history scan is done with a session: it read every stored message, pushes and work
 * links included. The TUI skips such sessions without a request, and the server answers
 * `skipped`.
 */
export function historyScanned(refs: SessionRefs): boolean {
  return refs.scanned?.pushes === true && refs.scanned.links === true;
}

/** Empty metadata value for sessions that have no links yet. */
export function emptySessionRefs(): SessionRefs {
  return { v: 1, links: [], dismissed: [] };
}
