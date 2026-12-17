import type { PullCheck, Ref, RefKind, RefReview, RefState, RefStatus } from './ref.js';

// How a ref looks, decided once for every surface: the TUI draws these decisions with Nerd Font
// glyphs and theme colors (`src/page/icons.ts`, `src/page/checks.ts`, `src/page/row.ts`), and the
// Desktop plugin with octicons (`src/gui/look.ts`). No UI or Node.js import, so the GUI
// bundle can load it.

/** A glyph a ref, its review or its checks draw, named after what it stands for. */
export type LookIcon =
  | 'prOpen'
  | 'prDraft'
  | 'prMerged'
  | 'prClosed'
  | 'issueOpen'
  | 'issueCompleted'
  | 'issueNotPlanned'
  | 'changesRequested'
  | 'approved'
  | 'reviewRequired'
  | 'checksPassing'
  | 'checksFailing'
  | 'checksPending'
  | 'checksCancelled'
  | 'checksSkipped'
  | 'actionRequired'
  | 'conflicts'
  | 'threads'
  | 'stack';

/** A color role: each surface maps it to its own success, error, warning and muted colors. */
export type Tone = 'success' | 'error' | 'warning' | 'muted';

/** Glyph for a ref. Unknown state (no snapshot yet) uses the open glyph. */
export function refGlyph(kind: RefKind, status: RefStatus | undefined): LookIcon {
  if (kind === 'pr') {
    if (status === 'draft') return 'prDraft';
    if (status === 'merged') return 'prMerged';
    if (status === 'closed') return 'prClosed';
    return 'prOpen';
  }
  if (status === 'completed' || status === 'closed') return 'issueCompleted';
  if (status === 'not_planned') return 'issueNotPlanned';
  return 'issueOpen';
}

/** GitHub Primer foreground colors for each state, so refs read like GitHub in either mode. */
export const GITHUB_COLORS: Record<RefStatus, { dark: string; light: string }> = {
  open: { dark: '#3fb950', light: '#1a7f37' },
  draft: { dark: '#9198a1', light: '#59636e' },
  merged: { dark: '#ab7df8', light: '#8250df' },
  closed: { dark: '#f85149', light: '#d1242f' },
  completed: { dark: '#ab7df8', light: '#8250df' },
  not_planned: { dark: '#9198a1', light: '#59636e' }
};

/** A ref state's color: one for both modes, or one per mode, each `#rrggbb`. */
export type StateColor = string | { dark: string; light: string };

/** The `colors` option: a color per ref state (its schema is in ./colors.ts). */
export type StateColors = { [Status in RefStatus]?: StateColor | undefined };

const HEX = /^#[0-9a-f]{6}$/i;

/** Whether a value is a {@link StateColor}. */
function isStateColor(value: unknown): value is StateColor {
  if (typeof value === 'string') return HEX.test(value);
  if (typeof value !== 'object' || value === null) return false;
  const { dark, light } = value as Record<string, unknown>;
  return typeof dark === 'string' && HEX.test(dark) && typeof light === 'string' && HEX.test(light);
}

/**
 * The `colors` option as the Desktop plugin gets it, unparsed from the plugin's options. A value
 * that is not a color counts as no override: the server plugin already rejects it.
 */
export function parseColors(value: unknown): StateColors {
  if (typeof value !== 'object' || value === null) return {};
  const colors: StateColors = {};
  for (const status of Object.keys(GITHUB_COLORS) as RefStatus[]) {
    const color: unknown = (value as Record<string, unknown>)[status];
    if (isStateColor(color)) colors[status] = color;
  }
  return colors;
}

/** The hex color of a ref state in the current mode: the user's override, else GitHub's. */
export function stateColor(colors: StateColors, status: RefStatus, mode: 'dark' | 'light'): string {
  const override = colors[status];
  if (typeof override === 'string') return override;
  return (override ?? GITHUB_COLORS[status])[mode];
}

/**
 * Web page of a ref. The snapshot's URL wins; before the first snapshot arrives the URL is built
 * from the ref with GitHub's path layout.
 */
export function refUrl(ref: Ref, state: RefState | undefined): string {
  return (
    state?.url ??
    `https://${ref.host}/${ref.repo}/${ref.kind === 'pr' ? 'pull' : 'issues'}/${ref.number}`
  );
}

/**
 * A pull request's CI counts as `passed/total`, or undefined when they are unknown or every check
 * passed: the green check alone says that, and `160/160` only took room from the title.
 */
export function checkCounts(review: RefReview | undefined): string | undefined {
  const passed = review?.checksPassed;
  const total = review?.checksTotal;
  if (passed === undefined || total === undefined || passed === total) return undefined;
  return `${passed}/${total}`;
}

/**
 * A pull request's checks by outcome. `passed` is successful and neutral checks; `skipped` also
 * counts toward the `passed/total` drawn on rows. `failed` takes failures, timeouts, startup
 * failures and checks that wait for an action: the ones listed by name. Cancelled checks are
 * counted, never listed.
 */
export interface CheckTally {
  passed: number;
  skipped: number;
  cancelled: number;
  pending: number;
  failed: number;
}

/**
 * The snapshot's tally, or undefined when the forge gave only `passed/total` (GitLab), so the
 * same numbers reach the rows and the Pull requests preview.
 */
export function tallyOf(review: RefReview | undefined): CheckTally | undefined {
  if (review?.checksPassed === undefined || review.checksSkipped === undefined) return undefined;
  return {
    passed: review.checksPassed - review.checksSkipped,
    skipped: review.checksSkipped,
    cancelled: review.checksCancelled ?? 0,
    pending: review.checksPending ?? 0,
    failed: review.checksFailed ?? 0
  };
}

/** Tallies a details check list by the same rules as {@link tallyOf}. */
export function tallyChecks(checks: readonly PullCheck[]): CheckTally {
  const tally: CheckTally = { passed: 0, skipped: 0, cancelled: 0, pending: 0, failed: 0 };
  for (const check of checks) {
    if (check.status === 'success' || check.status === 'neutral') tally.passed++;
    else if (check.status === 'skipped') tally.skipped++;
    else if (check.status === 'cancelled') tally.cancelled++;
    else if (check.status === 'pending') tally.pending++;
    else tally.failed++;
  }
  return tally;
}

/**
 * The checks listed by name under a pull request: failures first, then checks that wait for an
 * action, each in the forge's order. Cancelled, pending, skipped and passed checks are not listed.
 */
export function listedChecks(checks: readonly PullCheck[] | undefined): PullCheck[] {
  const all = checks ?? [];
  return [
    ...all.filter((check) => check.status === 'failure'),
    ...all.filter((check) => check.status === 'action_required')
  ];
}

/**
 * Whether a pull request has checks to list by name, so its details are worth fetching. GitLab
 * gives no tally in the snapshot, so a failing pipeline stands for it there.
 */
export function hasListedChecks(review: RefReview | undefined): boolean {
  const tally = tallyOf(review);
  return tally === undefined ? review?.checks === 'failing' : tally.failed > 0;
}

/** A glyph in a tone. */
export interface Mark {
  icon: LookIcon;
  tone: Tone;
}

/** A check's glyph and tone, in GitHub's colors; cancelled and skipped read muted. */
export function checkMark(status: PullCheck['status']): Mark {
  if (status === 'success') return { icon: 'checksPassing', tone: 'success' };
  if (status === 'failure') return { icon: 'checksFailing', tone: 'error' };
  if (status === 'action_required') return { icon: 'actionRequired', tone: 'warning' };
  if (status === 'cancelled') return { icon: 'checksCancelled', tone: 'muted' };
  if (status === 'pending') return { icon: 'checksPending', tone: 'warning' };
  if (status === 'skipped') return { icon: 'checksSkipped', tone: 'muted' };
  return { icon: 'checksPending', tone: 'muted' };
}

/** The CI glyph for a combined result: the muted stop when the only trouble was cancelled runs. */
export function ciMark(checks: NonNullable<RefReview['checks']>): Mark {
  if (checks === 'passing') return checkMark('success');
  if (checks === 'failing') return checkMark('failure');
  if (checks === 'cancelled') return checkMark('cancelled');
  return checkMark('pending');
}

/**
 * One review or CI indicator after an open pull request's number. `text` follows the glyph, or
 * stands alone for `counts`.
 * - `review`: the review verdict.
 * - `ci`: the combined CI result.
 * - `counts`: `passed/total`, muted, when not every check passed.
 * - `conflicts`: the branch conflicts with its base.
 * - `threads`: unresolved review threads, with their count.
 * - `additions` / `deletions`: the lines the pull request adds and removes, text only, with the
 *   exact `count` for a tooltip, since the text may be compacted (see {@link compactCount}).
 */
export interface Badge {
  kind: 'review' | 'ci' | 'counts' | 'conflicts' | 'threads' | 'additions' | 'deletions';
  icon?: LookIcon;
  text?: string;
  count?: number;
  tone: Tone;
}

/**
 * The review and CI indicators of a pull request, in drawing order: the review verdict, the CI
 * result with `passed/total` unless every check passed (see {@link checkCounts}) or `counts` is
 * false, merge conflicts, then the unresolved threads. A part without data is left out, and so
 * is the CI result when `ci` is false.
 */
export function reviewBadges(review: RefReview | undefined, counts = true, ci = true): Badge[] {
  if (review === undefined) return [];
  const badges: Badge[] = [];
  if (review.decision === 'changes_requested') {
    badges.push({ kind: 'review', icon: 'changesRequested', tone: 'error' });
  } else if (review.decision === 'approved') {
    badges.push({ kind: 'review', icon: 'approved', tone: 'success' });
  } else if (review.decision === 'review_required') {
    badges.push({ kind: 'review', icon: 'reviewRequired', tone: 'muted' });
  }
  if (ci && review.checks !== undefined) {
    badges.push({ kind: 'ci', ...ciMark(review.checks) });
    const text = counts ? checkCounts(review) : undefined;
    if (text !== undefined) badges.push({ kind: 'counts', text, tone: 'muted' });
  }
  if (review.conflicts === true) {
    badges.push({ kind: 'conflicts', icon: 'conflicts', tone: 'error' });
  }
  if (review.unresolved !== undefined && review.unresolved > 0) {
    badges.push({
      kind: 'threads',
      icon: 'threads',
      text: `${review.unresolved}`,
      tone: 'warning'
    });
  }
  return badges;
}

/**
 * One tone for an open pull request's review and CI together, which the Desktop composer pill
 * takes: failing checks, requested changes or merge conflicts are an error; running checks or a
 * pending review are a warning; passing checks or an approval with nothing else in the way are
 * success. Undefined while nothing is known, and for runs that were only cancelled, which say
 * nothing about the change.
 */
export function pullTone(review: RefReview | undefined): Exclude<Tone, 'muted'> | undefined {
  if (review === undefined) return undefined;
  const { checks, decision } = review;
  if (checks === 'failing' || decision === 'changes_requested' || review.conflicts === true) {
    return 'error';
  }
  if (checks === 'pending' || decision === 'review_required') return 'warning';
  if (checks === 'cancelled' || (checks === undefined && decision === undefined)) return undefined;
  return 'success';
}

/**
 * A line count in at most five characters, so a large pull request does not push the badges
 * before it off a narrow line: `999`, then `1.2k` (rounded down, so it never overstates), `12k`,
 * `1.2M`.
 */
export function compactCount(count: number): string {
  if (count < 1000) return `${count}`;
  const [unit, size] = count < 1_000_000 ? ['k', 1000] : ['M', 1_000_000];
  const scaled = count / size;
  if (scaled >= 10) return `${Math.floor(scaled)}${unit}`;
  return `${Math.floor(scaled * 10) / 10}${unit}`;
}

/**
 * An open or draft pull request's lines added and removed, as GitHub writes them: `+120` in the
 * success tone, then `−30` with a real minus sign in the error tone. None for any other ref, or
 * while the forge gave no counts (GitLab, states cached before them). Merged and closed pull
 * requests leave it out: the size of finished work says nothing the user still acts on.
 */
export function diffBadges(state: RefState | undefined): Badge[] {
  const open = state?.status === 'open' || state?.status === 'draft';
  if (!open || state.additions === undefined || state.deletions === undefined) return [];
  const { additions, deletions } = state;
  return [
    { kind: 'additions', text: `+${compactCount(additions)}`, count: additions, tone: 'success' },
    { kind: 'deletions', text: `\u2212${compactCount(deletions)}`, count: deletions, tone: 'error' }
  ];
}

/**
 * {@link reviewBadges} for a ref's state, or none unless it is an open or draft pull request.
 * `diff` adds {@link diffBadges} at the end; only the Work lists ask for it, since the header,
 * the pill and the browser rows have no room.
 */
export function openBadges(state: RefState | undefined, counts = true, diff = false): Badge[] {
  const open = state?.status === 'open' || state?.status === 'draft';
  if (!open) return [];
  return [...reviewBadges(state.review, counts), ...(diff ? diffBadges(state) : [])];
}
