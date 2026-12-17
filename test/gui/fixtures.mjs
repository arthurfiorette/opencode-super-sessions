// `SessionRefView`s as the server plugin's `refs` RPC answers them (src/rpc.ts).

const repo = { provider: 'github', host: 'github.com', repo: 'acme/app' };

/** A real answer's shape: three merged pull requests the agent linked. */
export function mergedView() {
  const pr = (number) => ({ ...repo, kind: 'pr', number });
  return {
    links: [
      { ref: pr(11010), source: 'agent', linkedAt: 1797453140992 },
      { ref: pr(11011), source: 'agent', linkedAt: 1797453236241 },
      { ref: pr(11012), source: 'agent', linkedAt: 1797453263238 }
    ],
    branch: 'feature/unsaved-edits',
    defaultBranch: 'trunk',
    branchRefs: [],
    states: {
      'github:github.com/acme/app/pr/11010': {
        status: 'merged',
        title: 'Warn before reloading with unsaved edits',
        url: 'https://github.com/acme/app/pull/11010',
        mergedAt: 1797455270000,
        closedAt: 1797455270000,
        updatedAt: 1797455272000,
        closes: [],
        headSha: 'd2e7e932e2982e08293886e4cf34654ad9053bbf'
      },
      'github:github.com/acme/app/pr/11011': {
        status: 'merged',
        title: 'Teach the agent the right placeholder format',
        url: 'https://github.com/acme/app/pull/11011',
        mergedAt: 1797460480000,
        closedAt: 1797460480000,
        updatedAt: 1797460482000,
        closes: [],
        headSha: 'b585b62ce3792f8b3b653078aee8ef852515afbc'
      },
      'github:github.com/acme/app/pr/11012': {
        status: 'merged',
        title: 'Say what blocks saving the automation',
        url: 'https://github.com/acme/app/pull/11012',
        mergedAt: 1797455300000,
        closedAt: 1797455300000,
        updatedAt: 1797455301000,
        closes: [],
        headSha: 'c7c36a4607c9e887342ab561094516b6c0eb428a'
      }
    }
  };
}

/** An open pull request with failing checks that closes an issue, and a mentioned issue. */
export function openView() {
  const pr = { ...repo, kind: 'pr', number: 42 };
  const issue = { ...repo, kind: 'issue', number: 7 };
  const mentioned = { ...repo, kind: 'issue', number: 99 };
  return {
    links: [
      { ref: pr, source: 'created', linkedAt: 1797453140992 },
      {
        ref: issue,
        source: 'closes',
        linkedAt: 1797453140993,
        via: 'github:github.com/acme/app/pr/42'
      },
      { ref: mentioned, source: 'mention', linkedAt: 1797453140994 }
    ],
    branch: 'fix/login',
    defaultBranch: 'main',
    branchRefs: [],
    states: {
      'github:github.com/acme/app/pr/42': {
        status: 'open',
        title: 'Fix the login redirect',
        url: 'https://github.com/acme/app/pull/42',
        updatedAt: 1797455272000,
        closes: [issue],
        review: {
          decision: 'review_required',
          checks: 'failing',
          checksPassed: 3,
          checksTotal: 10,
          checksFailed: 7
        },
        headSha: 'd2e7e932e2982e08293886e4cf34654ad9053bbf',
        additions: 12,
        deletions: 3
      },
      'github:github.com/acme/app/issue/7': {
        status: 'open',
        title: 'Login loops back to the start page',
        url: 'https://github.com/acme/app/issues/7'
      },
      'github:github.com/acme/app/issue/99': {
        status: 'completed',
        title: 'Old login bug',
        url: 'https://github.com/acme/app/issues/99'
      }
    }
  };
}

/** `pull.details` of the open pull request: seven failed checks and three that passed. */
export function openDetails() {
  return {
    author: 'octocat',
    head: 'fix/login',
    base: 'main',
    body: '',
    checks: [
      ...Array.from({ length: 7 }, (_, i) => ({
        name: `test (${i + 1})`,
        status: 'failure',
        url: `https://github.com/acme/app/actions/runs/1/job/${i + 1}`
      })),
      { name: 'lint', status: 'success' },
      { name: 'build', status: 'success' },
      { name: 'docs', status: 'skipped' }
    ]
  };
}
