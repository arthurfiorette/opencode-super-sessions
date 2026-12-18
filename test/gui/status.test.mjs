import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  all,
  byKey,
  byLabel,
  createApp,
  failure,
  press,
  rpcUnavailable,
  settle,
  texts,
  until
} from './harness.mjs';

// A session's pull request status around its timeline, from the built window half: the header
// slot, the side tab's Work section and its actions, and the composer pill.

const { sessionRefViewSchema } = await import('../../dist/rpc.js');

const github = { provider: 'github', host: 'github.com', repo: 'acme/widgets' };
const pr = (number) => ({ ...github, kind: 'pr', number });
const issue = (number) => ({ ...github, kind: 'issue', number });
const key = (ref) => `${ref.provider}:${ref.host}/${ref.repo}/${ref.kind}/${ref.number}`;
const pageOf = (ref) =>
  `https://github.com/acme/widgets/${ref.kind === 'pr' ? 'pull' : 'issues'}/${ref.number}`;

// Two layers of one stack, open; a merged and a closed pull request; a linked issue; a mention.
const top = pr(101);
const bottom = pr(100);
const merged = pr(90);
const closed = pr(80);
const bug = issue(55);
const mentioned = issue(999);

const state = (ref, fields) => ({ title: `Title ${ref.number}`, url: pageOf(ref), ...fields });

// Parsed, so the fixture stays a view the server could send.
const full = sessionRefViewSchema.parse({
  links: [
    { ref: top, source: 'agent', linkedAt: 6 },
    { ref: bottom, source: 'agent', linkedAt: 5 },
    { ref: merged, source: 'manual', linkedAt: 4 },
    { ref: closed, source: 'manual', linkedAt: 3 },
    { ref: bug, source: 'manual', linkedAt: 2 },
    { ref: mentioned, source: 'mention', linkedAt: 1 }
  ],
  branchRefs: [],
  states: {
    [key(top)]: state(top, {
      status: 'open',
      stack: { number: 7, position: 2, size: 3 },
      review: {
        decision: 'changes_requested',
        checks: 'failing',
        checksPassed: 1,
        checksSkipped: 0,
        checksFailed: 2,
        checksTotal: 3
      }
    }),
    [key(bottom)]: state(bottom, {
      status: 'open',
      stack: { number: 7, position: 1, size: 3 },
      review: { decision: 'approved', checks: 'passing' }
    }),
    [key(merged)]: state(merged, { status: 'merged' }),
    [key(closed)]: state(closed, { status: 'closed' }),
    [key(bug)]: state(bug, { status: 'open' })
  }
});

// The checks of every pull request, in the forge's order.
const checks = [
  { name: 'build', status: 'success', url: 'https://ci.example/build' },
  { name: 'lint', status: 'failure', url: 'https://ci.example/lint' },
  { name: 'e2e', status: 'pending', url: 'https://ci.example/e2e' },
  { name: 'deploy', status: 'action_required', url: 'https://ci.example/deploy' }
];

const SESSION = { id: 'ses_1', directory: '/work/widgets', title: 'Widgets' };
const SIDE = 'sessions';

/** The ref numbers a node draws, in order. */
const numbers = (node) => texts(node).filter((text) => /^#\d+$/.test(text));

let app;
afterEach(() => app?.dispose());

/**
 * Starts the window on one routed session whose server answers `refs` and `refresh` with
 * `view()` and `pull.details` with `checks`; `options.rpc` adds or replaces answers.
 */
function start(view, options = {}) {
  const answer = ({ sessionIDs }) => ({ [sessionIDs[0]]: view() });
  app = createApp({
    sessions: [SESSION],
    routed: SESSION.id,
    ...options,
    rpc:
      options.rpc === false
        ? false
        : {
            refs: answer,
            refresh: answer,
            'pull.details': () => ({ body: '', checks }),
            ...options.rpc
          }
  }).start();
  return app;
}

/** The side tab's Work section of the routed session, once its list is drawn. */
const work = () => app.panel(SIDE);

/** The composer pill above the routed session's composer. */
const pill = () => app.pill('pull');

/** The rows of the pill's menu, none while it has no menu. */
const menuRows = () => {
  const menu = pill().menu();
  return menu === null ? [] : all(menu, { role: 'button' });
};

/** The header of the routed session, with the props the app's slot passes (slots.rs:292-298). */
const header = (props = {}) =>
  app.slot('session.header', {
    sessionId: SESSION.id,
    directory: SESSION.directory,
    active: true,
    compact: false,
    ...props
  });

test('the header lists the tracked refs, folds to the first with +N, and +N shows and hides the side tab', async () => {
  start(() => full);
  assert.deepEqual(numbers(header()), []);
  await until(() => numbers(header()).length > 0, 'the header refs');
  // The open pull requests in stack order, then the tracked issue; the merged one, the closed
  // one and the mention are behind +N.
  assert.deepEqual(numbers(header()), ['#100', '#101', '#55']);
  assert.deepEqual(texts(byLabel(header(), 'Show 3 more in Super Sessions')), ['+3']);

  const compact = header({ compact: true });
  assert.deepEqual(numbers(compact), ['#100']);
  const more = byLabel(compact, 'Show 5 more in Super Sessions');
  assert.deepEqual(texts(more), ['+5']);

  press(more);
  assert.equal(app.services.Layout.PanelState(SIDE, SESSION.id), 'visible');
  // The same press hides the region again; the pinned tab itself never closes.
  press(byLabel(header({ compact: true }), 'Hide Super Sessions'));
  assert.deepEqual(
    app.layout.map((call) => call.call),
    ['open', 'hide']
  );
});

test('a session whose pull requests all landed keeps the first one in the header', async () => {
  const landed = sessionRefViewSchema.parse({
    ...full,
    links: full.links.filter((link) => [merged, closed].some((ref) => key(ref) === key(link.ref)))
  });
  start(() => landed);
  await until(() => numbers(header()).length > 0, 'the header refs');
  assert.deepEqual(numbers(header()), ['#90']);
  assert.deepEqual(texts(byLabel(header(), 'Show 1 more in Super Sessions')), ['+1']);
});

test('a ref opens in the system browser, and with Shift in its session browser pane', async () => {
  let pane = true;
  start(() => full, { links: () => pane });
  const link = await until(
    () => header().children.length > 0 && byLabel(header(), '#101 Title 101'),
    'the pull request'
  );

  press(link);
  assert.deepEqual(app.external, [pageOf(top)]);
  assert.deepEqual(app.linked, []);

  press(link, { shift: true });
  assert.deepEqual(
    app.linked.map((item) => [item.href, item.sessionId]),
    [[pageOf(top), SESSION.id]]
  );
  assert.deepEqual(app.external, [pageOf(top)]);

  // No pane took it: the link still opens somewhere.
  pane = false;
  press(link, { shift: true });
  assert.deepEqual(app.external, [pageOf(top), pageOf(top)]);
});

test('a session is asked once for all its surfaces, at its own Location, until its tab closes', async () => {
  start(() => full);
  header();
  header({ compact: true });
  await until(() => numbers(header()).length > 0, 'the header refs');
  await settle();
  const asked = app.requests.filter((request) => request.kind === 'rpc');
  assert.deepEqual(
    asked.map((request) => [request.method, request.server, request.directory]),
    [
      ['refs', 'local', SESSION.directory],
      ['refresh', 'local', SESSION.directory]
    ]
  );

  // A run that ended may have opened or merged something: the forge is asked again.
  app.emit('session.execution.succeeded', { sessionID: SESSION.id });
  await until(() => app.requests.filter((request) => request.method === 'refresh').length === 2);

  app.closeTab(SESSION.id);
  app.emit('session.execution.succeeded', { sessionID: SESSION.id });
  await settle();
  assert.equal(app.requests.filter((request) => request.method === 'refresh').length, 2);
  assert.deepEqual(app.unhandled, []);
});

// One version for every session's refs rebuilt the routed session's header and Work list
// whenever any open tab's refresh answered.
test('a refresh of a background tab rebuilds neither the header nor the Work list of the routed session', async () => {
  const other = { id: 'ses_2', directory: '/work/other', title: 'Other' };
  start(() => full, { sessions: [SESSION, other], tabs: [other.id] });
  const otherHeader = () =>
    app.slot('session.header', { sessionId: other.id, directory: other.directory, active: true });
  otherHeader();
  await until(() => numbers(otherHeader()).length > 0, 'the other session refs');
  await until(() => numbers(header()).length > 0, 'the header refs');
  app.setPanelState(SIDE, SESSION.id, 'visible');
  await until(() => numbers(work()).length > 0, 'the Work list');
  await settle();
  // What the memos built, kept as the same objects while their versions hold.
  const built = () => ({
    header: header().children[0],
    work: all(work(), { key: 'side:work' })[0]
  });
  const drawn = built();
  const refreshes = () =>
    app.requests.filter(
      (request) => request.method === 'refresh' && request.input.sessionIDs[0] === other.id
    ).length;
  const before = refreshes();

  app.emit('session.execution.succeeded', { sessionID: other.id });
  await until(() => refreshes() === before + 1, 'the other session refresh');
  await settle();
  assert.equal(built().header, drawn.header);
  assert.equal(built().work, drawn.work);

  // Its own refresh does rebuild them.
  app.emit('session.execution.succeeded', { sessionID: SESSION.id });
  await until(() => built().header !== drawn.header, 'the header rebuilt');
  assert.notEqual(built().work, drawn.work);
});

test('on a server without the server half the header draws nothing and Work says why', async () => {
  start(() => full, { rpc: false });
  header();
  await until(() => app.requests.some((request) => request.method === 'refs'));
  await settle();
  assert.deepEqual(texts(header()), []);
  // The unavailable state, not a load or an error that also leaves the header empty.
  await until(
    () => texts(work()).some((text) => text.includes('server plugin is not installed')),
    'the unavailable note'
  );
});

test('unlinking asks first, then unlinks the ref on its session, and the item leaves the list', async () => {
  let view = full;
  const unlinked = [];
  start(() => view, {
    rpc: {
      unlink: (input, request) => {
        unlinked.push([input, request.server, request.directory]);
        view = sessionRefViewSchema.parse({
          ...full,
          links: full.links.filter((link) => key(link.ref) !== input.key)
        });
      }
    }
  });
  const unlink = () => byKey(work(), `side:work:list:${key(merged)}:unlink`);
  await until(() => all(work(), { key: `side:work:list:${key(merged)}:unlink` }).length === 1);

  // Dismissed: nothing leaves.
  press(unlink());
  await until(() => app.asked.length === 1, 'the question');
  await settle();
  assert.deepEqual(unlinked, []);

  app.replies.push(true);
  press(unlink());
  await until(() => !numbers(work()).includes('#90'), 'the unlink');
  assert.equal(app.asked[1].title, 'Unlink PR #90?');
  assert.deepEqual(unlinked, [
    [{ sessionID: SESSION.id, key: key(merged) }, 'local', SESSION.directory]
  ]);
  assert.ok(numbers(work()).includes('#55'));
});

test('a link the server refuses becomes an error toast that says why', async () => {
  const refusals = [
    [
      failure('invalid_reference', 'invalid', {}),
      'Not a URL or a pull request or issue reference.'
    ],
    [failure('not_found', 'not found', {}), 'Pull request or issue not found.'],
    [
      failure('unavailable', 'unavailable', { reason: 'disabled', provider: 'gitlab' }),
      'GitLab is not enabled. Add it to the plugin\'s "providers" option, or turn it on with /super-sessions settings in the terminal.'
    ],
    [
      failure('unavailable', 'unavailable', { reason: 'unauthenticated', provider: 'github' }),
      'GitHub is unavailable. Check that its CLI is installed and signed in.'
    ],
    [
      rpcUnavailable(),
      'Could not link. The opencode-super-sessions server plugin is not installed on this server.'
    ],
    // Only a missing server plugin is blamed on the server plugin.
    [failure('internal'), 'Could not link.']
  ];
  let refusal;
  start(() => full, {
    rpc: {
      link: () => {
        throw refusal;
      }
    }
  });
  await until(() => all(work(), { key: 'side:work:list:link' }).length === 1, 'the Link button');

  for (const [error, message] of refusals) {
    refusal = error;
    const before = app.toasts.length;
    app.replies.push(' #5 ');
    press(byKey(work(), 'side:work:list:link'));
    const toast = await until(() => app.toasts[before], message);
    assert.deepEqual(toast, { title: message, variant: 'error' });
  }
  const asked = app.requests.filter((request) => request.method === 'link');
  assert.deepEqual(
    asked.map((request) => request.input),
    refusals.map(() => ({ sessionID: SESSION.id, reference: '#5' }))
  );
});

test('Refresh asks the forges once while a refresh runs, and a forge that failed becomes an error toast', async () => {
  let release;
  let answer = full;
  start(() => full, {
    rpc: {
      refresh: async ({ sessionIDs, force }) => {
        if (force) {
          await new Promise((resolve) => {
            release = resolve;
          });
        }
        return { [sessionIDs[0]]: answer };
      }
    }
  });
  const button = () => all(work(), { key: 'side:work:list:refresh' })[0];
  await until(() => button() !== undefined, 'the Refresh button');
  const forced = () => app.requests.filter((request) => request.input?.force === true).length;

  // The second press comes before the first answer, on the button as it was drawn.
  const drawn = button();
  press(drawn);
  press(drawn);
  await until(() => release !== undefined, 'the forced refresh');
  await settle();
  assert.equal(forced(), 1);
  assert.equal(button(), undefined);
  assert.equal(all(work(), { key: 'side:work:list:refreshing' }).length, 1);
  release();
  await until(() => button() !== undefined, 'the button back');
  assert.deepEqual(app.toasts, []);

  answer = { ...full, failed: ['github'] };
  release = undefined;
  press(button());
  await until(() => release !== undefined, 'the second forced refresh');
  release();
  const toast = await until(() => app.toasts[0], 'the failure toast');
  assert.deepEqual(toast, { title: 'Could not refresh from GitHub.', variant: 'error' });
  assert.equal(forced(), 2);
});

test('the composer pill shows the main pull request in its tone, failed checks first, and hides without an open one', async () => {
  let view = full;
  start(() => view);
  const rows = await until(() => {
    const current = menuRows();
    return current.length > 1 && current;
  }, 'the check rows');
  // The stack's bottom layer is the session's main pull request: approved and passing.
  const shown = pill().view;
  assert.equal(shown.label, '#100');
  assert.equal(shown.tone, 'success');
  assert.deepEqual(texts(pill().menu()).slice(0, 1), [shown.title]);
  assert.deepEqual(
    rows.map((row) => row.props.label),
    ['Open pull request #100', 'lint', 'deploy', 'e2e', 'build']
  );
  press(rows[1]);
  assert.deepEqual(app.external, ['https://ci.example/lint']);

  view = sessionRefViewSchema.parse({
    links: [
      { ref: merged, source: 'agent', linkedAt: 2 },
      { ref: bug, source: 'manual', linkedAt: 1 }
    ],
    branchRefs: [],
    states: { [key(merged)]: full.states[key(merged)], [key(bug)]: full.states[key(bug)] }
  });
  app.emit('session.metadata.updated', { sessionID: SESSION.id });
  await until(() => numbers(header()).join() === '#90,#55', 'the merged pull request');
  assert.equal(pill().view, null);
});

test('the pill of a session on another machine than the app works with asks that machine at the session directory', async () => {
  const far = { id: 'ses_far', directory: '/srv/widgets', title: 'Far', serverId: 'remote' };
  start(() => full, {
    servers: [
      { key: 'local', name: 'This machine', state: 'ready', isLocal: true },
      { key: 'remote', name: 'Far box', state: 'ready', isLocal: false }
    ],
    sessions: [far],
    routed: far.id,
    current: 'local'
  });
  await until(() => pill().view !== null, 'the pill');
  assert.equal(pill().view.label, '#100');
  const asked = app.requests.find((request) => request.method === 'refs');
  assert.deepEqual([asked.server, asked.directory], ['remote', far.directory]);
});

test('pull.details is asked once per pull request, one at a time, and not again on a redraw', async () => {
  let running = 0;
  let most = 0;
  start(() => full, {
    rpc: {
      'pull.details': async () => {
        running++;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 20));
        running--;
        return { body: '', checks };
      }
    }
  });
  // The Work list lists the failing #101's checks, the pill the main #100's.
  await until(() => texts(work()).includes('lint') && menuRows().length > 1, 'the checks of both');
  const reads = app.requests.filter((request) => request.method === 'refs').length;
  app.emit('session.metadata.updated', { sessionID: SESSION.id });
  await until(() => app.requests.filter((request) => request.method === 'refs').length > reads);
  for (let round = 0; round < 3; round++) {
    work();
    pill();
    await settle();
  }
  const asked = app.requests.filter((request) => request.method === 'pull.details');
  assert.deepEqual(asked.map((request) => request.input.ref.number).toSorted(), [100, 101]);
  assert.equal(most, 1);
});

test('after a session switch the Work section never shows the previous session work', async () => {
  const OTHER = { id: 'ses_2', directory: '/work/other', title: 'Other' };
  const seven = pr(7);
  const other = sessionRefViewSchema.parse({
    links: [{ ref: seven, source: 'agent', linkedAt: 1 }],
    branchRefs: [],
    states: { [key(seven)]: state(seven, { status: 'open' }) }
  });
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const answer = async ({ sessionIDs: [id] }) => {
    if (id === SESSION.id) return { [id]: full };
    await held;
    return { [id]: other };
  };
  start(() => full, { sessions: [SESSION, OTHER], rpc: { refs: answer, refresh: answer } });
  await until(() => numbers(work()).includes('#101'), 'the first session work');

  app.route(OTHER.id);
  const switched = work();
  assert.deepEqual(numbers(switched), []);
  // Neither the old work nor a "Nothing linked" that the answer would take back.
  assert.equal(texts(switched).includes('Nothing linked'), false);
  assert.ok(texts(switched).includes('Work'));

  release();
  await until(() => numbers(work()).includes('#7'), 'the second session work');
  assert.equal(numbers(work()).includes('#101'), false);
});
