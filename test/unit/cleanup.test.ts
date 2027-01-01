import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { SessionInfo } from '@opencode/client';
import { childEnvironment } from '../../src/environment.js';
import type { ActivityInfo } from '../../src/host/session-api.js';
import { type Runner, run } from '../../src/process.js';
import { definitions } from '../../src/providers/registry.js';
import { type Ref, type RefLink, type RefStatus, refKey } from '../../src/refs/ref.js';
import { createRepoResolver } from '../../src/repo.js';
import type { SessionRefView } from '../../src/rpc.js';
import { type ArchiveFacts, isArchiveDue } from '../../src/server/auto-archive.js';
import {
  assignSessions,
  type CleanupSettings,
  decideWorktree,
  defaultBranchRef,
  mergedPull,
  parseStatus,
  readGitFacts,
  readPullHead,
  readWorktreeGit,
  type WorktreeFacts,
  type WorktreeSession
} from '../../src/server/cleanup.js';
import { resolveRepo } from '../../src/server/links.js';
import type { Runtime } from '../../src/server/runtime.js';
import { workingRoots } from '../../src/server/sweep.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 4, 12);

const OFF: CleanupSettings = {
  cleanupDeleted: false,
  cleanupMerged: false,
  cleanupInactiveDays: null,
  cleanupDoneDays: null,
  cleanupUnchanged: false
};

/** Host times of a session whose last run ended at `idle`, updated last at `updated`. */
const ran = (idle: number, updated = idle): ActivityInfo => ({
  time: { created: NOW - 30 * DAY, updated, busy: idle - 60_000, idle }
});

/** A settled session: Done four days ago, last run ten days ago, nothing holding it. */
const session = (patch: Partial<WorktreeSession> = {}): WorktreeSession => ({
  id: 'ses_1',
  archived: false,
  done: true,
  doneAt: NOW - 4 * DAY,
  info: ran(NOW - 10 * DAY),
  running: false,
  pending: false,
  open: false,
  pinned: false,
  ...patch
});

/** A clean, merged, unchanged worktree with one settled session. Every rule could take it. */
const worktree = (patch: Partial<WorktreeFacts> = {}): WorktreeFacts => ({
  directory: '/repo/.worktrees/a',
  root: false,
  sessions: [session()],
  deleted: false,
  changed: false,
  ahead: 0,
  merged: true,
  contained: true,
  ...patch
});

/** Facts of a detached HEAD with one commit the default branch lacks and no ref holds. */
const detached: Partial<WorktreeFacts> = { ahead: 1, contained: false, referenced: false };

test('cleanup removes a worktree only under an enabled rule and never against a keep reason', () => {
  const cases: Array<[string, Partial<CleanupSettings>, Partial<WorktreeFacts>, string]> = [
    ['every rule off', {}, {}, 'keep'],
    ['merged', { cleanupMerged: true }, {}, 'remove:merged'],
    ['no merged pull request', { cleanupMerged: true }, { merged: false }, 'keep'],
    // Squash and rebase merges leave HEAD out of the default branch; the PR head decides.
    [
      'squash merged, HEAD is the pull request head',
      { cleanupMerged: true },
      { contained: false, head: 'included' },
      'remove:merged'
    ],
    [
      'squash merged, one local commit the pull request lacks',
      { cleanupMerged: true },
      { contained: false, head: 'extra' },
      'keep:branch has commits the pull request did not include'
    ],
    [
      'squash merged, head never fetched',
      { cleanupMerged: true },
      { contained: false, head: 'missing' },
      'keep:pull request head is not available locally'
    ],
    [
      'merged, git state unknown',
      { cleanupMerged: true },
      { contained: undefined, head: undefined },
      'keep'
    ],
    [
      'merged, but the user still works in the session',
      { cleanupMerged: true },
      { sessions: [session({ done: false })] },
      'keep'
    ],
    [
      'merged, session archived without being Done',
      { cleanupMerged: true },
      { sessions: [session({ done: false, archived: true })] },
      'remove:merged'
    ],
    ['main checkout', { cleanupMerged: true, cleanupUnchanged: true }, { root: true }, 'keep'],
    ['git status unreadable', { cleanupMerged: true }, { changed: undefined }, 'keep'],
    [
      'running session',
      { cleanupMerged: true },
      { sessions: [session({ running: true })] },
      'keep'
    ],
    [
      'permission waiting',
      { cleanupMerged: true },
      { sessions: [session({ pending: true })] },
      'keep'
    ],
    // The inactive rule needs no Done, so a question left unanswered for days must still hold it.
    [
      'question waiting in an inactive session',
      { cleanupInactiveDays: 3 },
      { sessions: [session({ done: false, pending: true })] },
      'keep:a session waits for a permission or an answer'
    ],
    ['open in a TUI', { cleanupMerged: true }, { sessions: [session({ open: true })] }, 'keep'],
    ['pinned', { cleanupMerged: true }, { sessions: [session({ pinned: true })] }, 'keep'],
    // Deleted sessions: only once no session is left in the worktree.
    [
      'sessions deleted',
      { cleanupDeleted: true },
      { sessions: [], deleted: true },
      'remove:deleted'
    ],
    [
      'one session deleted, one left',
      { cleanupDeleted: true },
      { deleted: true, merged: false },
      'keep'
    ],
    ['no session, never deleted', { cleanupDeleted: true }, { sessions: [] }, 'keep'],
    // Done: counted from the latest Done time; 0 days removes at once.
    ['Done 4 days, rule 3', { cleanupDoneDays: 3 }, {}, 'remove:done'],
    ['Done 4 days, rule 7', { cleanupDoneDays: 7 }, {}, 'keep'],
    [
      'Done, no close time',
      { cleanupDoneDays: 0 },
      { sessions: [session({ doneAt: undefined })] },
      'keep'
    ],
    [
      'only archived, never Done',
      { cleanupDoneDays: 0 },
      { sessions: [session({ done: false, archived: true })] },
      'keep'
    ],
    // Inactive: every session idle long enough, Done or not.
    [
      'inactive 10 days, rule 7',
      { cleanupInactiveDays: 7 },
      { sessions: [session({ done: false })] },
      'remove:inactive'
    ],
    [
      'one session ran today',
      { cleanupInactiveDays: 7 },
      { sessions: [session(), session({ id: 'ses_2', info: ran(NOW) })] },
      'keep'
    ],
    // The plugin's own metadata writes (scan marker, pushes, links) move `time.updated`.
    [
      'inactive 10 days, metadata written today',
      { cleanupInactiveDays: 7 },
      { sessions: [session({ done: false, info: ran(NOW - 10 * DAY, NOW) })] },
      'remove:inactive'
    ],
    // Without run times, only `time.updated` records activity, unless the queue stamped it.
    [
      'never ran on a host with run times, updated today',
      { cleanupInactiveDays: 7 },
      {
        sessions: [
          session({ done: false, info: { time: { created: NOW - 30 * DAY, updated: NOW } } })
        ]
      },
      'keep'
    ],
    [
      'never ran on a host with run times, stamped 10 days ago, metadata written today',
      { cleanupInactiveDays: 7 },
      {
        sessions: [
          session({
            done: false,
            info: {
              time: { created: NOW - 30 * DAY, updated: NOW },
              metadata: {
                'super-sessions': { v: 1, links: [], dismissed: [], activeAt: NOW - 10 * DAY }
              }
            }
          })
        ]
      },
      'remove:inactive'
    ],
    // Unchanged: no commits beyond the default branch.
    ['unchanged', { cleanupUnchanged: true }, {}, 'remove:unchanged'],
    // A worktree created moments ago has no commits and no session yet.
    ['unchanged, no session uses it', { cleanupUnchanged: true }, { sessions: [] }, 'keep'],
    ['one commit ahead', { cleanupUnchanged: true }, { ahead: 1 }, 'keep'],
    ['ahead unknown', { cleanupUnchanged: true }, { ahead: undefined }, 'keep'],
    // OpenCode creates worktrees on a detached HEAD: a commit there that no ref holds is lost
    // with the worktree, whichever rule matches.
    [
      'deleted, commits only HEAD holds',
      { cleanupDeleted: true },
      { sessions: [], deleted: true, ...detached },
      'keep:has commits no branch or tag contains'
    ],
    [
      'Done, commits only HEAD holds',
      { cleanupDoneDays: 0 },
      { merged: false, ...detached },
      'keep:has commits no branch or tag contains'
    ],
    [
      'inactive, commits only HEAD holds',
      { cleanupInactiveDays: 7 },
      { sessions: [session({ done: false })], ...detached },
      'keep:has commits no branch or tag contains'
    ],
    [
      'inactive, commits a branch holds',
      { cleanupInactiveDays: 7 },
      { sessions: [session({ done: false })], ...detached, referenced: true },
      'remove:inactive'
    ],
    [
      'inactive, refs unreadable',
      { cleanupInactiveDays: 7 },
      { sessions: [session({ done: false })], ...detached, referenced: undefined },
      'keep'
    ],
    [
      'inactive, default branch unknown and refs unreadable',
      { cleanupInactiveDays: 7 },
      { sessions: [session({ done: false })], ahead: undefined, contained: undefined },
      'keep'
    ],
    // The merged pull request's head has every commit HEAD has, so the forge keeps them.
    [
      'merged by squash, commits only HEAD and the pull request hold',
      { cleanupMerged: true },
      { ...detached, head: 'included' },
      'remove:merged'
    ]
  ];
  for (const [name, settings, facts, expected] of cases) {
    const decision = decideWorktree(worktree(facts), { ...OFF, ...settings }, NOW);
    const actual =
      decision.action === 'remove'
        ? `remove:${decision.rule}`
        : expected.startsWith('keep:')
          ? `keep:${decision.reason}`
          : 'keep';
    assert.equal(actual, expected, `${name}: ${decision.reason}`);
  }
});

test('a root counts as running while a subagent of it runs or any session under it owns a job', () => {
  const session = (id: string, parentID?: string, busy = false) =>
    ({
      id,
      ...(parentID === undefined ? {} : { parentID }),
      time: { created: 0, updated: 0, idle: 5, busy: busy ? 9 : 1 }
    }) as SessionInfo;
  const sessions = [
    session('idle'),
    session('parent'),
    session('child', 'parent'),
    session('grandchild', 'child', true),
    session('server'),
    session('helper', 'server')
  ];
  assert.deepEqual([...workingRoots(sessions, new Set(['helper']))].sort(), ['parent', 'server']);
});

test('a session belongs to the deepest worktree that contains its resolved directory', async (t) => {
  // Unresolved, the temp path is an 8.3 short name on Windows (RUNNER~1) and /var on macOS.
  const created = await mkdtemp(join(tmpdir(), 'super-sessions-owners-'));
  const root = await realpath(created);
  t.after(() => rm(root, { recursive: true, force: true }));
  const main = join(root, 'repo');
  const nested = join(main, '.worktrees', 'a');
  const sibling = join(main, '.worktrees', 'ab');
  await mkdir(join(nested, 'src'), { recursive: true });
  await mkdir(sibling, { recursive: true });
  // A session opened through a symlink, as macOS reaches /private/var through /var.
  const alias = join(root, 'alias');
  await symlink(main, alias);

  const owners = await assignSessions(
    [
      { id: 'in-main', directory: main },
      { id: 'in-a', directory: join(nested, 'src') },
      { id: 'in-ab', directory: sibling },
      { id: 'through-alias', directory: join(alias, '.worktrees', 'a') },
      { id: 'through-temp-path', directory: join(created, 'repo', '.worktrees', 'a') },
      { id: 'elsewhere', directory: root }
    ],
    // `ab` is a plain directory of the main checkout, not a worktree, so `a` must not claim it.
    [main, nested]
  );
  assert.deepEqual(Object.fromEntries(owners), {
    [main]: ['in-main', 'in-ab'],
    [nested]: ['in-a', 'through-alias', 'through-temp-path']
  });
});

test('pull requests count as merged when one merged and the rest are merged or closed', () => {
  /** Pull request `number` of acme/app. */
  const pr = (number: number): Ref => ({
    provider: 'github',
    host: 'github.com',
    repo: 'acme/app',
    kind: 'pr',
    number
  });
  /** A session view tracking PRs by number with these states; `undefined` leaves it unknown. */
  const view = (
    pulls: Array<[number, RefStatus | undefined]>,
    source: RefLink['source'] = 'agent'
  ): SessionRefView => ({
    links: pulls.map(([number]) => ({ ref: pr(number), source, linkedAt: number })),
    branchRefs: [],
    states: Object.fromEntries(
      pulls.flatMap(([number, status]) =>
        status === undefined ? [] : [[refKey(pr(number)), { status, title: '', url: '' }]]
      )
    )
  });
  const cases: Array<[string, SessionRefView[], boolean]> = [
    ['merged', [view([[1, 'merged']])], true],
    [
      'merged and closed',
      [
        view([
          [1, 'merged'],
          [2, 'closed']
        ])
      ],
      true
    ],
    [
      'merged and open',
      [
        view([
          [1, 'merged'],
          [2, 'open']
        ])
      ],
      false
    ],
    [
      'merged and draft',
      [
        view([
          [1, 'merged'],
          [2, 'draft']
        ])
      ],
      false
    ],
    [
      'merged and unknown',
      [
        view([
          [1, 'merged'],
          [2, undefined]
        ])
      ],
      false
    ],
    ['closed only', [view([[1, 'closed']])], false],
    [
      'open in another session of the worktree',
      [view([[1, 'merged']]), view([[2, 'open']])],
      false
    ],
    // Mentions are not the session's work, so an open one does not hold the worktree.
    ['merged and an open mention', [view([[1, 'merged']]), view([[2, 'open']], 'mention')], true],
    ['no pull request', [view([])], false]
  ];
  for (const [name, views, expected] of cases) assert.equal(mergedPull(views), expected, name);
});

/** A throwaway git repository on `main`, removed after the test. */
async function tempRepo(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'super-sessions-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  /** Runs git with identity, hooks and signing pinned, and returns its trimmed output. */
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=',
        '-C',
        directory,
        ...args
      ],
      { encoding: 'utf8', env: childEnvironment() }
    ).trim();
  /** Makes an empty commit and returns its id. */
  const commit = (message: string) => {
    git('commit', '-q', '--allow-empty', '--no-verify', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  return { directory, git, commit };
}

test('a commit on a detached HEAD counts as unreferenced until a branch holds it', async (t) => {
  const { directory, git, commit } = await tempRepo(t);
  commit('init');
  git('checkout', '-q', '--detach');
  commit('work on the detached HEAD');
  const facts = await readWorktreeGit(directory, 'refs/heads/main');
  assert.equal(facts.ahead, 1);
  assert.equal(facts.referenced, false);
  git('branch', 'keep-it');
  assert.equal((await readWorktreeGit(directory, 'refs/heads/main')).referenced, true);
});

test('a squash-merged branch counts as merged only while HEAD has nothing beyond the PR head', async (t) => {
  const { directory, git, commit } = await tempRepo(t);
  commit('init');
  const first = commit('first PR commit');
  const head = commit('second PR commit');
  const absent = 'f'.repeat(40);

  // HEAD is the merged head.
  assert.equal(await readPullHead(directory, [head]), 'included');
  // The checkout never pulled the last PR commit: still nothing the PR lacks.
  git('checkout', '-q', '--detach', first);
  assert.equal(await readPullHead(directory, [absent, head]), 'included');
  // A commit made after the PR was merged would be lost with the worktree.
  git('checkout', '-q', head);
  commit('local follow-up');
  assert.equal(await readPullHead(directory, [head]), 'extra');
  assert.equal(await readPullHead(directory, [absent]), 'missing');
  assert.equal(await readPullHead(directory, []), 'missing');
});

// The sweep and the recheck before a removal both read git through `readGitFacts`. A pull head
// kept from the sweep let a commit the agent made since on the detached HEAD read as part of the
// merged pull request, and the worktree went with the commit.
test('git facts read again after a commit on the detached HEAD keep a squash-merged worktree', async (t) => {
  const { directory, git, commit } = await tempRepo(t);
  commit('init');
  // A squash merge: the pull request's head is on the detached HEAD, not on main.
  git('checkout', '-q', '--detach');
  const head = commit('the pull request');
  const settings = { ...OFF, cleanupMerged: true };
  /** The worktree's facts as the sweep and the recheck read them, with one merged pull request. */
  const facts = async () => ({
    ...worktree({ directory }),
    ...(await readGitFacts(directory, 'refs/heads/main', [head]))
  });

  // The sweep: HEAD is the merged head.
  assert.equal(decideWorktree(await facts(), settings, NOW).rule, 'merged');
  // The agent commits on the detached HEAD before the removal.
  commit('after the merge');
  assert.deepEqual(decideWorktree(await facts(), settings, NOW), {
    directory,
    action: 'keep',
    reason: 'has commits no branch or tag contains'
  });
});

test('a failed read of the default branch keeps a worktree instead of comparing with another branch', async (t) => {
  const { directory, git, commit } = await tempRepo(t);
  commit('init');
  git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('checkout', '-q', '-b', 'feature');
  commit('beyond the default branch');
  /** The ref to compare with while `broken` answers the git calls that have `argument`. */
  const base = async (argument = '', broken: Runner = run) => {
    const runner: Runner = (command, args, options) =>
      (args.includes(argument) ? broken : run)(command, args, options);
    const repos = createRepoResolver({ definitions, git: runner });
    const remote = await resolveRepo({ repos } as Runtime, directory);
    return defaultBranchRef(directory, remote, runner);
  };
  const timeout: Runner = async () => ({ code: null, stdout: '', stderr: '', failure: 'timeout' });
  const cut: Runner = async (...call) => ({ ...(await run(...call)), failure: 'overflow' });
  const fatal: Runner = async () => ({ code: 128, stdout: '', stderr: '' });

  assert.equal(await base(), 'refs/remotes/origin/main');
  for (const argument of ['remote', '--short', '--verify']) {
    assert.equal(await base(argument, timeout), undefined, argument);
    assert.equal(await base(argument, cut), undefined, argument);
  }
  assert.equal(await base('remote', fatal), undefined);
  assert.equal(await base('--verify', fatal), undefined);
  assert.equal(await base('--short', async () => ({ code: 1, stdout: '', stderr: '' })), undefined);
  assert.equal(await base('remote', () => Promise.reject(new Error('EMFILE'))), undefined);
  const facts = await readGitFacts(directory, await base('remote', timeout), undefined);
  const checked = worktree({ merged: false, ahead: undefined, contained: undefined, ...facts });
  assert.equal(decideWorktree(checked, { ...OFF, cleanupUnchanged: true }, NOW).action, 'keep');

  assert.equal(await base('--short', fatal), 'refs/heads/feature');
  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(await base(), 'refs/heads/feature');
  git('remote', 'remove', 'origin');
  assert.equal(await base(), 'refs/heads/feature');
});

test('any local change read from git status keeps a worktree, since git refuses to remove it', () => {
  // Real `git status --porcelain=v1` lines; `!!` (ignored) only appears with --ignored.
  const outputs: Array<[string, string, 'keep' | 'remove']> = [
    ['clean', '', 'remove'],
    ['ignored', '!! .env\n', 'remove'],
    ['untracked', '?? notes.md\n', 'keep'],
    ['staged', 'A  src/new.ts\n', 'keep'],
    ['edited', ' M src/app.ts\n', 'keep'],
    ['deleted', ' D src/old.ts\n', 'keep'],
    ['renamed', 'R  a.ts -> b.ts\n', 'keep'],
    ['conflict', 'UU src/app.ts\n', 'keep']
  ];
  for (const [name, output, expected] of outputs) {
    const decision = decideWorktree(
      worktree({ changed: parseStatus(output) }),
      { ...OFF, cleanupMerged: true },
      NOW
    );
    assert.equal(decision.action, expected, name);
    if (expected === 'keep') assert.equal(decision.reason, 'has local changes', name);
  }
});

test('auto-archive takes only Done sessions old enough that nothing holds', () => {
  const facts = (patch: Partial<ArchiveFacts> = {}): ArchiveFacts => ({
    sessionID: 'ses_1',
    title: 'Fix login',
    archived: false,
    running: false,
    pending: false,
    pinned: false,
    excluded: false,
    done: true,
    doneAt: NOW - 2 * DAY,
    ...patch
  });
  const cases: Array<[string, Partial<ArchiveFacts>, number | null, boolean]> = [
    ['off', {}, null, false],
    ['immediately', {}, 0, true],
    ['Done 2 days, rule 1', {}, 1, true],
    ['Done 2 days, rule 3', {}, 3, false],
    ['no close time, rule 1', { doneAt: undefined }, 1, false],
    ['no close time, immediately', { doneAt: undefined }, 0, true],
    ['not Done', { done: false }, 0, false],
    ['pinned', { pinned: true }, 0, false],
    ['running', { running: true }, 0, false],
    ['waiting on a permission', { pending: true }, 0, false],
    ['undone by the user before', { excluded: true }, 0, false],
    ['already archived', { archived: true }, 0, false]
  ];
  for (const [name, patch, days, due] of cases) {
    assert.equal(isArchiveDue(facts(patch), days, NOW), due, name);
  }
});
