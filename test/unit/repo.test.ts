import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { childEnvironment } from '../../src/environment.js';
import type { Runner } from '../../src/process.js';
import { definitions } from '../../src/providers/registry.js';
import { createRepoResolver, type RepoInfo } from '../../src/repo.js';

/** Runs git in `directory` with hooks and signing off, so the user's global config cannot interfere. */
function git(directory: string, ...args: string[]) {
  execFileSync(
    'git',
    ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', '-C', directory, ...args],
    { env: childEnvironment(), stdio: 'pipe' }
  );
}

/** Creates a repository on `main` with one commit, then applies `setup`. */
async function repository(setup: (directory: string) => void): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'super-sessions-repo-'));
  git(directory, 'init', '-q', '-b', 'main');
  git(
    directory,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '--no-verify',
    '-m',
    'init'
  );
  setup(directory);
  return directory;
}

test('resolve picks the forge remote and reads default branch, branch and upstream', async (t) => {
  const cases: Array<[string, (directory: string) => void, RepoInfo]> = [
    [
      'fork checkout: upstream names the repo, origin the fork the branch was pushed to; local and foreign remotes are skipped',
      (directory) => {
        git(directory, 'remote', 'add', 'aaa', join(tmpdir(), 'elsewhere'));
        git(directory, 'remote', 'add', 'bitbucket', 'https://bitbucket.org/acme/app.git');
        git(directory, 'remote', 'add', 'origin', 'git@github.com:me/app.git');
        git(directory, 'remote', 'add', 'upstream', 'https://github.com/acme/app.git');
        git(directory, 'update-ref', 'refs/remotes/upstream/trunk', 'HEAD');
        git(directory, 'symbolic-ref', 'refs/remotes/upstream/HEAD', 'refs/remotes/upstream/trunk');
        git(directory, 'checkout', '-q', '-b', 'fix/login');
        git(directory, 'update-ref', 'refs/remotes/origin/fix/login', 'HEAD');
        git(directory, 'branch', '-q', '--set-upstream-to=origin/fix/login');
      },
      {
        repo: { provider: 'github', host: 'github.com', repo: 'acme/app' },
        remote: 'upstream',
        defaultBranch: 'trunk',
        branch: 'fix/login',
        upstream: true,
        headRepo: { provider: 'github', host: 'github.com', repo: 'me/app' }
      }
    ],
    [
      'no upstream or origin: first forge remote by name; unpublished branch',
      (directory) => {
        git(directory, 'remote', 'add', 'alpha', join(tmpdir(), 'local-mirror'));
        git(directory, 'remote', 'add', 'zeta', 'https://github.com/zeta/app.git');
        git(directory, 'remote', 'add', 'beta', 'git@github.com:beta/app.git');
        git(directory, 'checkout', '-q', '-b', 'wip');
      },
      {
        repo: { provider: 'github', host: 'github.com', repo: 'beta/app' },
        remote: 'beta',
        branch: 'wip',
        upstream: false
      }
    ],
    [
      'detached HEAD has no branch',
      (directory) => {
        git(directory, 'remote', 'add', 'origin', 'https://github.com/acme/app');
        git(directory, 'checkout', '-q', '--detach');
      },
      { repo: { provider: 'github', host: 'github.com', repo: 'acme/app' }, remote: 'origin' }
    ]
  ];

  const resolver = createRepoResolver({ definitions });
  for (const [name, setup, expected] of cases) {
    const directory = await repository(setup);
    t.after(() => rm(directory, { recursive: true, force: true }));
    assert.deepEqual(await resolver.resolve(directory), expected, name);
  }
});

// `refs` answers hundreds of sessions at once and must not wait on git for directories it read
// before, nor spawn git for worktrees that were removed. The fake runner is the process boundary.
test('an expired checkout is served while git reads it again, but not past twice its TTL, and a missing directory runs no git until it appears', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const directory = await mkdtemp(join(tmpdir(), 'super-sessions-repo-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let branch = 'one';
  let hold: Promise<void> | undefined;
  const calls: string[][] = [];
  const runner: Runner = async (_command, args) => {
    calls.push(args);
    await hold;
    const output = args.includes('HEAD') && !args.includes('@{u}') ? branch : '';
    return { code: output === '' ? 1 : 0, stdout: output, stderr: '' };
  };
  const resolver = createRepoResolver({ definitions, git: runner });
  assert.equal((await resolver.resolve(directory)).branch, 'one');

  // Past the branch TTL of 10 s, within twice it.
  t.mock.timers.tick(15_000);
  branch = 'two';
  let release = () => {};
  hold = new Promise((resolve) => {
    release = resolve;
  });
  // Git is held, so this answers only if the expired value is served without waiting.
  assert.equal((await resolver.resolve(directory)).branch, 'one');
  release();
  hold = undefined;
  await until(async () => (await resolver.resolve(directory)).branch === 'two');

  // Past twice the TTL the old branch no longer answers: the first call waits for git.
  t.mock.timers.tick(25_000);
  branch = 'three';
  assert.equal((await resolver.resolve(directory)).branch, 'three');

  const before = calls.length;
  const missing = join(directory, 'removed-worktree');
  assert.deepEqual(await resolver.resolve(missing), {});
  assert.deepEqual(await resolver.resolve(missing, { force: true }), {});
  assert.equal(calls.length, before);

  // A worktree created again at the path shows once the short TTL of a missing directory ends.
  await mkdir(missing);
  t.mock.timers.tick(15_000);
  await until(async () => (await resolver.resolve(missing)).branch === 'three');
});

/**
 * Polls `check` until it holds, for at most 10 seconds. The resolver looks at the directory on
 * disk, which on a busy machine answers after any fixed number of event loop turns. The deadline
 * is not a `Date`, which a test may have mocked.
 */
async function until(check: () => Promise<boolean>) {
  const deadline = performance.now() + 10_000;
  while (performance.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail('condition not reached');
}

test('a forced resolve reads a branch switch the cache still hides', async (t) => {
  const directory = await repository((dir) => git(dir, 'checkout', '-q', '-b', 'one'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const resolver = createRepoResolver({ definitions });
  assert.equal((await resolver.resolve(directory)).branch, 'one');
  git(directory, 'checkout', '-q', '-b', 'two');
  assert.equal((await resolver.resolve(directory)).branch, 'one');
  assert.equal((await resolver.resolve(directory, { force: true })).branch, 'two');
});
