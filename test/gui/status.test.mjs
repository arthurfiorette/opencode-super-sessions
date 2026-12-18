import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { byLabel, createApp, press, settle, texts, until } from './harness.mjs';

// A session's pull request status around its timeline, from the built window half: the header
// slot and what it shares with the other surfaces of the session.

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

const SESSION = { id: 'ses_1', directory: '/work/widgets', title: 'Widgets' };
const SIDE = 'sessions';

/** The ref numbers a node draws, in order. */
const numbers = (node) => texts(node).filter((text) => /^#\d+$/.test(text));

let app;
afterEach(() => app?.dispose());

/** Starts the window on one routed session whose server answers `refs` and `refresh`. */
function start(view, options = {}) {
  const answer = ({ sessionIDs }) => ({ [sessionIDs[0]]: view() });
  app = createApp({
    sessions: [SESSION],
    routed: SESSION.id,
    rpc: { refs: answer, refresh: answer },
    ...options
  }).start();
  return app;
}

/** The header of the routed session. */
const header = (props = {}) =>
  app.slot('session.header', {
    sessionId: SESSION.id,
    directory: SESSION.directory,
    server: 'local',
    active: true,
    compact: false,
    ...props
  });

test('the header lists the tracked refs, folds to the first with +N, and +N shows and hides the side tab', async () => {
  start(() => full);
  assert.deepEqual(numbers(header()), []);
  await until(() => numbers(header()).length > 0, 'the header refs');
  // Three pull requests, the open ones first, then the tracked issue; the closed one and the
  // mention are behind +N.
  assert.deepEqual(numbers(header()), ['#100', '#101', '#90', '#55']);
  assert.deepEqual(texts(byLabel(header(), 'Show 2 more in Super Sessions')), ['+2']);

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

test('on a server without the server half the header draws nothing', async () => {
  start(() => full, { rpc: false });
  header();
  await until(() => app.requests.some((request) => request.method === 'refs'));
  await settle();
  assert.deepEqual(texts(header()), []);
});
