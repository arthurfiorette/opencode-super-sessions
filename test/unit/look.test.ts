import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pullTone, refUrl } from '../../src/refs/look.js';
import type { ProviderId, Ref, RefKind, RefReview } from '../../src/refs/ref.js';

// The Desktop composer pill's one tone for a pull request: the worst signal wins, and a
// cancelled-only run or no data says nothing.
test('a pull request tone follows its worst review or CI signal', () => {
  const cases: Array<[RefReview | undefined, ReturnType<typeof pullTone>]> = [
    [undefined, undefined],
    [{}, undefined],
    [{ checks: 'cancelled' }, undefined],
    [{ checks: 'passing' }, 'success'],
    [{ decision: 'approved', checks: 'passing' }, 'success'],
    [{ decision: 'approved' }, 'success'],
    [{ checks: 'pending' }, 'warning'],
    [{ decision: 'review_required', checks: 'passing' }, 'warning'],
    [{ decision: 'approved', checks: 'pending' }, 'warning'],
    [{ checks: 'failing' }, 'error'],
    [{ decision: 'changes_requested', checks: 'passing' }, 'error'],
    [{ decision: 'approved', checks: 'passing', conflicts: true }, 'error'],
    [{ decision: 'review_required', checks: 'failing' }, 'error']
  ];
  for (const [review, tone] of cases) {
    assert.equal(pullTone(review), tone, JSON.stringify(review));
  }
});

test('a ref without a snapshot links to its page on its forge', () => {
  const cases: Array<[ProviderId, RefKind, string]> = [
    ['github', 'pr', 'pull/12'],
    ['github', 'issue', 'issues/12'],
    ['gitlab', 'pr', '-/merge_requests/12'],
    ['gitlab', 'issue', '-/issues/12']
  ];
  for (const [provider, kind, path] of cases) {
    const ref: Ref = { provider, host: 'code.acme.io', repo: 'acme/app', kind, number: 12 };
    assert.equal(refUrl(ref, undefined), `https://code.acme.io/acme/app/${path}`);
  }
});
