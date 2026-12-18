import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { all, createApp, LOCAL, press, settle, until } from './harness.mjs';

// The side tab's Pinned and Working sections, from the built window half: which sessions on
// which machine need the user, where a pinned one lists, what a row opens, the collapsed state
// the app keeps, and what the tab asks of the servers while it is hidden.

const REMOTE = 'remote';
const SIDE = 'sessions';
const NOW = Date.now();
const HOUR = 3_600_000;

/** A server's copy of a root session; `ran`, `idle` and `viewed` are hours ago. */
const info = (id, { ran = 3, idle, viewed, directory = '/work/shop' } = {}) => ({
  id,
  title: `Title ${id}`,
  projectID: 'prj_shop',
  location: { directory },
  time: {
    created: NOW - 72 * HOUR,
    updated: NOW,
    busy: NOW - ran * HOUR,
    ...(idle === undefined ? {} : { idle: NOW - idle * HOUR }),
    ...(viewed === undefined ? {} : { viewed: NOW - viewed * HOUR })
  }
});

// This machine: one waiting on a question, two running (one through a subagent), one finished
// an hour ago unread, one finished unread two days ago, one read.
const LOCAL_SESSIONS = [
  info('ses_wait', { ran: 0.1 }),
  info('ses_run', { ran: 0.5 }),
  info('ses_parent', { ran: 0.4 }),
  info('ses_unread', { ran: 2, idle: 1 }),
  info('ses_old', { ran: 49, idle: 48 }),
  info('ses_read', { ran: 2, idle: 1, viewed: 0.5 })
];
// Another machine: one running.
const REMOTE_SESSIONS = [info('ses_far', { ran: 0.2, directory: '/srv/far' })];

let app;
afterEach(() => app?.dispose());

/** Starts the window with ses_read routed, on both machines, with `options` over the defaults. */
function start(options = {}) {
  const copies = { [LOCAL]: LOCAL_SESSIONS, [REMOTE]: REMOTE_SESSIONS };
  app = createApp({
    servers: [
      { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true },
      { key: REMOTE, name: 'Far box', state: 'ready', isLocal: false }
    ],
    sessions: [
      ...LOCAL_SESSIONS.map((session) => ({
        id: session.id,
        title: session.title,
        directory: session.location.directory,
        projectId: 'prj_shop'
      })),
      {
        id: 'ses_wait',
        directory: '/work/shop',
        title: 'Title ses_wait',
        status: 'waiting-question'
      },
      {
        id: 'ses_run',
        directory: '/work/shop',
        title: 'Title ses_run',
        busy: true,
        status: 'busy'
      },
      {
        id: 'ses_child',
        directory: '/work/shop',
        title: 'Child',
        parentId: 'ses_parent',
        busy: true
      },
      { id: 'ses_far', directory: '/srv/far', title: 'Title ses_far', serverId: REMOTE, busy: true }
    ],
    routed: 'ses_read',
    http: {
      'GET /api/session': (request) => ({
        data: request.query.archived === 'true' ? [] : copies[request.server]
      }),
      'GET /api/session/:id': (request) => {
        const found = copies[request.server].find((session) => session.id === request.params.id);
        return { data: found };
      },
      'GET /api/project': () => [
        { id: 'prj_shop', canonical: '/work/shop', name: 'Shop', time: {}, sandboxes: [] }
      ]
    },
    ...options
  }).start();
  return app;
}

/** Shows the side tab in the routed session, as the user's toggle does. */
const show = () => app.setPanelState(SIDE, 'ses_read', 'visible');

/** The rows of a section (`pinned` or `working`), as `server/id`, in order. */
function rows(section) {
  const root = app.panel(SIDE);
  const frame = all(root, { key: `side:${section}` })[0];
  if (frame === undefined) return [];
  return all(
    frame,
    (node) => typeof node.props.key === 'string' && node.props.key.includes('\n')
  ).map((node) => node.props.key.replace('\n', '/'));
}

/** A row's node of a section by `server/id`. */
function row(section, key) {
  const frame = all(app.panel(SIDE), { key: `side:${section}` })[0];
  return all(frame, { key: key.replace('/', '\n') })[0];
}

/** The requests for sessions the window sent, as `server path`. */
const sessionReads = () =>
  app.requests
    .filter((request) => request.kind === 'http' && request.path.startsWith('/api/session'))
    .map((request) => `${request.server} ${request.path}`);

test('Working lists waiting, then running, then unread from the last day, on both machines, and the pin buttons move a row between Working and Pinned', async () => {
  start();
  show();
  await until(() => rows('working').includes(`${LOCAL}/ses_unread`), 'the unread row');
  await settle(10);

  // The parent runs through its subagent; the far machine's running session sorts by its start.
  assert.deepEqual(rows('working'), [
    `${LOCAL}/ses_wait`,
    `${REMOTE}/ses_far`,
    `${LOCAL}/ses_parent`,
    `${LOCAL}/ses_run`,
    `${LOCAL}/ses_unread`
  ]);
  assert.deepEqual(rows('pinned'), []);

  press(all(row('working', `${REMOTE}/ses_far`), { key: 'action' })[0]);
  await until(() => rows('pinned').length === 1, 'the pinned row');
  assert.deepEqual(app.stored('pins').pins, [{ server: REMOTE, sessionID: 'ses_far' }]);
  assert.deepEqual(rows('pinned'), [`${REMOTE}/ses_far`]);
  assert.equal(rows('working').includes(`${REMOTE}/ses_far`), false);

  press(all(row('pinned', `${REMOTE}/ses_far`), { key: 'action' })[0]);
  await until(() => rows('working').includes(`${REMOTE}/ses_far`), 'the row back in Working');
  assert.deepEqual(rows('pinned'), []);
  assert.deepEqual(app.stored('pins').pins, []);
});

test('a session routed without the tab gets it in its strip, and a tab on screen only as the fallback becomes the selection', async () => {
  start();
  app.setPanelState(SIDE, 'ses_unread', 'closed');
  app.route('ses_unread');
  await settle(10);
  assert.deepEqual(app.layout.at(-1), {
    call: 'open',
    panelId: SIDE,
    sessionId: 'ses_unread',
    instance: SIDE,
    background: true
  });

  // The app draws the listed tab on screen as its pane's fallback.
  app.panel(SIDE, { sessionId: 'ses_unread' });
  await settle(10);
  assert.deepEqual(app.layout.at(-1), {
    call: 'open',
    panelId: SIDE,
    sessionId: 'ses_unread',
    instance: SIDE,
    background: true,
    mode: 'select'
  });
  const calls = app.layout.length;
  app.panel(SIDE, { sessionId: 'ses_unread' });
  await settle(10);
  assert.equal(app.layout.length, calls);
});

test('a Working or Pinned row opens its session focused on its own server and selects the tab there, opening its region', async () => {
  start({ stores: { pins: { pins: [{ server: LOCAL, sessionID: 'ses_unread' }] } } });
  show();
  await until(() => row('working', `${REMOTE}/ses_far`), 'the far row');
  // A background open without `select` would only list the tab, leaving the region shut.
  const selected = (sessionId) => ({
    call: 'open',
    panelId: SIDE,
    sessionId,
    instance: SIDE,
    background: true,
    mode: 'select'
  });

  press(all(row('working', `${REMOTE}/ses_far`), { key: 'row' })[0]);
  assert.deepEqual(app.opened.at(-1), { server: REMOTE, sessionId: 'ses_far', focus: true });
  assert.deepEqual(app.layout.at(-1), selected('ses_far'));

  app.route('ses_read');
  show();
  await until(() => row('pinned', `${LOCAL}/ses_unread`), 'the pinned row');
  press(all(row('pinned', `${LOCAL}/ses_unread`), { key: 'row' })[0]);
  assert.deepEqual(app.opened.at(-1), { server: LOCAL, sessionId: 'ses_unread', focus: true });
  assert.deepEqual(app.layout.at(-1), selected('ses_unread'));
});

test('a collapsed section stays collapsed when the window sets up again on the same store', async () => {
  start({ stores: { pins: { pins: [{ server: LOCAL, sessionID: 'ses_unread' }] } } });
  show();
  await until(() => rows('pinned').length === 1, 'the pinned row');
  press(all(app.panel(SIDE), { key: 'side:pinned:toggle' })[0]);
  press(all(app.panel(SIDE), { key: 'side:working:toggle' })[0]);
  assert.deepEqual(rows('pinned'), []);
  const stored = { side: app.stored('side'), pins: app.stored('pins') };
  app.dispose();

  start({ stores: stored });
  show();
  await until(() => all(app.panel(SIDE), { key: 'side:pinned' }).length === 1, 'the Pinned header');
  await settle(10);
  assert.deepEqual(rows('pinned'), []);
  assert.deepEqual(rows('working'), []);

  press(all(app.panel(SIDE), { key: 'side:pinned:toggle' })[0]);
  assert.deepEqual(rows('pinned'), [`${LOCAL}/ses_unread`]);
});

// A window resize or the app's sidebar toggling changes the region the same way a drag does, and
// the tab took it for the user's width in every later session.
test('the tab sets the side region to 360 points once per session, and never over a later width', async () => {
  start();
  show();
  // The app ignores the panel's width and opens the region at what the chat leaves of the row.
  app.panel(SIDE);
  await until(() => app.resized.length === 1, 'the resize');
  assert.deepEqual(app.resized, [360]);

  // The region moves under the tab, by a drag or a wider window: the tab leaves it.
  app.services.Layout.ResizeSide(620);
  app.panel(SIDE);
  await settle();
  app.route('ses_wait');
  show();
  app.panel(SIDE);
  await until(() => app.resized.length === 3, 'the second session resize');
  assert.deepEqual(app.resized, [360, 620, 360]);

  // A reload, or another window, remembers the sessions already sized.
  const stored = app.stored('side');
  app.dispose();
  start({ stores: { side: stored } });
  show();
  app.panel(SIDE);
  await settle();
  assert.deepEqual(app.resized, []);
});

test('while the tab is hidden a run that ends asks nothing, and the tab reads it once it shows', async () => {
  start();
  show();
  await until(() => rows('working').includes(`${LOCAL}/ses_run`), 'the running row');
  await settle(10);
  app.setPanelState(SIDE, 'ses_read', 'selected');
  const before = sessionReads().length;

  app.setSession({ id: 'ses_run', busy: false, status: 'idle' });
  app.emit('session.execution.succeeded', { sessionID: 'ses_run' });
  app.emit('session.created', { sessionID: 'ses_new' });
  app.panel(SIDE);
  await settle(10);
  assert.deepEqual(sessionReads().slice(before), []);

  show();
  app.panel(SIDE);
  await until(() => sessionReads().length > before, 'the read once shown');
  await settle(10);
  assert.deepEqual(sessionReads().slice(before), [`${LOCAL} /api/session/ses_run`]);
});
