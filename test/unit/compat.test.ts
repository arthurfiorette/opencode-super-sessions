import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTooOld, isUntested, TESTED_UP_TO } from '../../src/host/compat.js';
import server from '../../src/index.js';
import tui from '../../src/tui.js';

// A wrong answer turns the whole plugin off for every user on a supported host, or lets it take
// over the session list on a host it was never run on.
test('only a release before 2.6 counts as too old, and the pinned one never does', () => {
  const cases: Array<[string, boolean]> = [
    ['2.5.9', true],
    ['v2.4.0', true],
    ['2.5.0-beta.3', true],
    ['1.9.0', true],
    ['2.6.0', false],
    [TESTED_UP_TO, false],
    // Compared as numbers: 10 is newer than 6.
    ['2.10.0', false],
    ['3.0.0', false],
    // Builds from source and dev channels.
    ['0.0.0-dev-562', false],
    ['local', false]
  ];
  for (const [version, expected] of cases) {
    assert.equal(isTooOld(version), expected, version);
  }
});

test('on a host before 2.6 neither half installs anything, and the terminal says to upgrade', async () => {
  const toasts: Array<{ message: string; variant?: string }> = [];
  const app = { name: 'opencode', version: '2.5.3', channel: 'latest' };
  /** A context that fails the test on anything but the host's version and its toast. */
  const only = (allowed: Record<string, unknown>) =>
    new Proxy(allowed, {
      get(target, name) {
        if (name in target) return target[name as string];
        throw new Error(`the plugin read context.${String(name)} on a host it does not support`);
      }
    });

  const teardown = await tui.setup(
    only({ app, ui: { toast: { show: (toast: never) => toasts.push(toast) } } }) as never
  );
  assert.equal(teardown, undefined);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.variant, 'error');
  assert.match(toasts[0]?.message ?? '', /OpenCode 2\.6 or later.*OpenCode 2\.5\.3/);

  assert.equal(await server.setup(only({ app }) as never), undefined);
});

// A wrong answer either turns the takeover off for every user on a supported host or leaves it
// on for a release CI never saw, and neither shows until that release ships.
test('only a newer minor or major than the pin counts as untested', () => {
  // A range such as ^2.2.5 would not parse, and every host would then count as tested.
  assert.match(TESTED_UP_TO, /^\d+\.\d+\.\d+$/, 'the @opencode/plugin pin must be exact');
  const [major = 0, minor = 0, patch = 0] = TESTED_UP_TO.split('.').map(Number);
  const cases: Array<[string, boolean]> = [
    [TESTED_UP_TO, false],
    [`${major}.${minor}.${patch + 4}`, false],
    [`v${major}.${minor}.${patch + 4}`, false],
    [`${major}.${minor}.0`, false],
    [`${major - 1}.${minor + 9}.0`, false],
    [`${major}.${minor + 1}.0`, true],
    [`${major}.${minor + 1}.0-beta.1`, true],
    // Compared as numbers: 10 is newer than 2.
    [`${major}.${minor + 10}.0`, true],
    [`${major + 1}.0.0`, true],
    // Builds from source and dev channels.
    ['0.0.0-dev-562', false],
    ['local', false]
  ];
  for (const [version, expected] of cases) {
    assert.equal(isUntested(version), expected, version);
  }
});
