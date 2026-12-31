import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { all, createApp, failure, LOCAL, press, settle, until } from './harness.mjs';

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

/** Whether `node` is a list the app scrolls. */
const isList = (node) => node.kind === 'virtualList';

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

// The app's sidebar shows such a session as working, by the same rule.
test('a session whose run ended stays running while a background job of it or of a subagent runs', async () => {
  const shell = (id, sessionID, rest = {}) => ({
    kind: 'shell',
    id,
    sessionID,
    status: 'running',
    time: { started: NOW },
    ...rest
  });
  const jobs = [
    shell('job_own', 'ses_read'),
    // A dev server the agent left for the user.
    shell('job_server', 'ses_old', { persistent: true })
  ];
  start({
    running: () => [],
    http: {
      'GET /api/session': (request) => ({
        data:
          request.query.archived === 'true' ? [] : request.server === LOCAL ? LOCAL_SESSIONS : []
      }),
      'GET /api/session/:id': ({ params }) => ({
        data: LOCAL_SESSIONS.find((session) => session.id === params.id)
      }),
      'GET /api/experimental/job': (request) => ({ data: request.server === LOCAL ? jobs : [] })
    }
  });
  show();
  const lists = (id) => rows('working').includes(`${LOCAL}/${id}`);
  await until(() => lists('ses_read') && !lists('ses_run'), 'the session with a job');
  assert.ok(!lists('ses_old'));

  const update = (info) => app.emit('experimental.job.updated', { info });
  update(shell('job_child', 'ses_child', { kind: 'codemode' }));
  assert.ok(lists('ses_parent'));
  update({ ...shell('job_child', 'ses_child', { kind: 'codemode' }), status: 'completed' });
  assert.ok(!lists('ses_parent'));
  update({ ...jobs[0], status: 'completed' });
  assert.ok(!lists('ses_read'));
});

test('dragged rows keep their order: pins are numbered anew, and Working lists a session nobody placed first', async () => {
  const pin = (sessionID) => ({ server: LOCAL, sessionID });
  // The archived pin shows nowhere and keeps its place between the others.
  const gone = info('ses_gone');
  gone.time.archived = NOW;
  const pins = ['ses_old', 'ses_gone', 'ses_read'].map(pin);
  start({
    stores: { pins: { pins } },
    http: {
      'GET /api/session': (request) => ({
        data:
          request.query.archived === 'true' ? [] : request.server === LOCAL ? LOCAL_SESSIONS : []
      }),
      'GET /api/session/:id': ({ params }) => ({
        data: [...LOCAL_SESSIONS, gone].find((session) => session.id === params.id)
      })
    }
  });
  show();
  await until(() => rows('working').length === 5 && rows('pinned').length === 2, 'the rows');
  await settle(10);
  const drop = (section, dragged, target, placement) => {
    const zone = all(app.panel(SIDE), { key: `${section}:drop:${target}` })[0];
    zone.props.onDrop({ group: section, data: dragged.replace('/', '\n'), placement });
  };

  drop('pinned', `${LOCAL}/ses_read`, `${LOCAL}/ses_old`, 'before');
  assert.deepEqual(rows('pinned'), [`${LOCAL}/ses_read`, `${LOCAL}/ses_old`]);
  assert.deepEqual(app.stored('pins').pins, ['ses_read', 'ses_old', 'ses_gone'].map(pin));

  // On the middle of a row below it, it takes that row's place.
  const [first, second, third, ...rest] = rows('working');
  drop('working', first, third, 'inside');
  assert.deepEqual(rows('working'), [second, third, first, ...rest]);

  // A session that starts now was never placed, and is not lost under those that were.
  app.setSession({ id: 'ses_new', directory: '/work/shop', title: 'New', busy: true });
  app.emit('session.execution.started', { sessionID: 'ses_new' });
  assert.deepEqual(rows('working'), [`${LOCAL}/ses_new`, second, third, first, ...rest]);
});

// OpenCode Desktop 2.6.7 refuses such a copy every server's events, which ended the setup before
// the window had a tab, a browser or a command.
test('a copy the app fetched from another server starts, and follows that server alone', async () => {
  start({ origin: REMOTE, routed: 'ses_far' });
  app.setPanelState(SIDE, 'ses_far', 'visible');
  await until(() => rows('working').length > 0, 'the running row');
  assert.deepEqual(rows('working'), [`${REMOTE}/ses_far`]);

  app.setSession({ id: 'ses_far', serverId: REMOTE, title: 'Title ses_far', busy: false });
  app.emit('session.execution.succeeded', { sessionID: 'ses_far' }, REMOTE);
  await until(() => rows('working').length === 0, 'the finished row to leave');
  assert.deepEqual(
    app.requests.filter((request) => request.server !== REMOTE),
    []
  );
});

// Splitting the app's label on `+` alone drew "Ctrl+K Ctrl+C" as three keys, one of them "K Ctrl".
test('a pin bound to two strokes shows each stroke as its own keys, on Linux and on macOS', async () => {
  const pinned = { pins: [{ server: LOCAL, sessionID: 'ses_unread' }] };
  const keys = () =>
    all(row('pinned', `${LOCAL}/ses_unread`), { key: 'hint' })[0].children.map((stroke) =>
      all(stroke, (node) => node.kind === 'text').map((t) => t.value)
    );
  for (const [platform, label, strokes] of [
    [
      'linux',
      'Ctrl+K Ctrl+C',
      [
        ['Ctrl', 'K'],
        ['Ctrl', 'C']
      ]
    ],
    [
      'macos',
      '⌃K ⌃C',
      [
        ['⌃', 'K'],
        ['⌃', 'C']
      ]
    ]
  ]) {
    start({
      platform,
      stores: { pins: pinned },
      keybinds: { 'opencode-super-sessions.pin.open.1': label }
    });
    show();
    await until(() => rows('pinned').length === 1, 'the pinned row');
    assert.deepEqual(keys(), strokes, platform);
    app.dispose();
  }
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

// A shelf cut between two rows scrolled to its end with its first row cut through the title, which
// read as a pinned row drawn without its first line.
// The app draws each session's tab with its lists at the top, so a session opened from a row far
// down Pinned lost that row.
test('a switch of session leaves Pinned where it was scrolled, moved only to show the row of the session opened', async () => {
  const pins = ['ses_wait', 'ses_run', 'ses_parent', 'ses_unread', 'ses_old'];
  start({ stores: { pins: { pins: pins.map((sessionID) => ({ server: LOCAL, sessionID })) } } });
  show();
  await until(() => rows('pinned').length === pins.length, 'the pins');
  await settle(10);
  const pinned = (height) => all(app.panel(SIDE, { height }), { key: 'side:pinned' })[0];
  const list = () => all(pinned(520), isList)[0].props;
  const pitch = all(pinned(4000), { key: 'row' })[0].props.h + list().gap;
  // A pane nobody dragged opens on whole rows, and its list names the last one it shows.
  const shown = list().scrollToIndex + 1;
  assert.ok(shown >= 2 && shown <= pins.length - 2, `${shown} rows shown`);

  // Two rows down, the view starts at ses_parent, which the user opens from its row.
  const before = list();
  before.onScroll({ y: 2 * pitch });
  app.route('ses_parent');
  const kept = list();
  assert.notEqual(kept.key, before.key);
  assert.equal(kept.scrollToIndex, 2 + shown - 1);

  // The first pin is above that view: the list moves up to it and no further.
  app.route('ses_wait');
  assert.equal(list().scrollToIndex, shown - 1);
});

// The shelves' height followed each session's linked work, so they moved on every switch.
test('a drag of the divider under Work holds in every session', async () => {
  start({ stores: { pins: { pins: [{ server: LOCAL, sessionID: 'ses_unread' }] } } });
  show();
  await until(() => rows('working').length === 4 && rows('pinned').length === 1, 'the rows');
  await settle(10);
  const node = (key, sessionId = 'ses_read') =>
    all(app.panel(SIDE, { sessionId, height: 700 }), { key })[0].props;
  const shelves = (sessionId) => node('side:shelves', sessionId).h;
  const drag = (phase, dy = 0) => node('side:divider').onDrag({ phase, dx: 0, dy });
  const before = shelves();
  assert.equal(shelves('ses_unread'), before);

  drag('down');
  drag('move', 60);
  assert.equal(shelves(), before - 60, 'the pane follows the pointer');
  drag('up', 60);
  assert.equal(shelves(), before - 60);
  assert.equal(shelves('ses_unread'), before - 60);
  assert.equal(app.stored('side').shelves, before - 60);

  // A collapsed shelf gives its room to Work, and takes it back once expanded.
  const toggle = () => node('side:working:toggle').onPress({});
  toggle();
  const collapsed = shelves();
  const pinnedOnly = node('side:pinned').maxH + node('side:working').maxH;
  assert.equal(collapsed, pinnedOnly);
  assert.ok(collapsed < before - 60);
  toggle();
  assert.equal(shelves(), before - 60);

  // One click leaves the divider alone; two fit the pane to what it lists again.
  const click = () => {
    drag('down');
    drag('up');
  };
  click();
  assert.equal(shelves(), before - 60);
  click();
  assert.equal(shelves(), before);
  assert.equal(app.stored('side').shelves, undefined);
});

// The app's own handle on that edge ignores a double click and tells the plugin nothing.
test('the edge of the side panel resizes it, and a double click gives it the tab its width', async () => {
  start({ sideWidth: 420 });
  const strip = () => all(app.slot('window.overlay', { width: 1440 }), { key: 'side-edge' })[0];
  assert.equal(strip(), undefined, 'the app keeps its handle while the tab is hidden');
  show();
  app.panel(SIDE);
  await until(() => app.resized.length === 1, 'the first width');
  assert.equal(strip().props.pin.left, 1440 - 360 - 16);

  const drag = (phase, dx = 0) => strip().props.onDrag({ phase, dx, dy: 0 });
  drag('down');
  drag('move', -100);
  drag('up', -120);
  assert.deepEqual(app.resized, [360, 460, 480]);
  assert.equal(strip().props.pin.left, 1440 - 480 - 16);

  for (const phase of ['down', 'up', 'down', 'up']) drag(phase);
  assert.deepEqual(app.resized, [360, 460, 480, 360]);
});

test('viewing a session elsewhere takes its unread row out of Working without asking the server', async () => {
  start();
  show();
  await until(() => rows('working').includes(`${LOCAL}/ses_unread`), 'the unread row');
  await settle(10);
  const before = sessionReads().length;

  // Another client looked at it after its run ended.
  app.emit('session.viewed', { sessionID: 'ses_unread', idle: NOW - HOUR / 2 });
  assert.ok(!rows('working').includes(`${LOCAL}/ses_unread`));
  assert.ok(rows('working').includes(`${LOCAL}/ses_run`));
  await settle(10);
  assert.deepEqual(sessionReads().slice(before), []);
});

// A failed read left the list's copy from before the run, so a finished session could drop out
// of Working until another event came; asking again from a render would ask on every redraw.
test('a failed read of a session is asked again at the next minute, not on every redraw', async () => {
  let fail = true;
  const done = info('ses_run', { ran: 0.5, idle: 0.1 });
  start({
    fakeTimers: true,
    http: {
      'GET /api/session': (request) => ({
        data:
          request.query.archived === 'true' ? [] : request.server === LOCAL ? LOCAL_SESSIONS : []
      }),
      'GET /api/session/:id': (request) => {
        if (request.params.id !== 'ses_run') return { data: info(request.params.id) };
        if (fail) throw failure('bad_gateway', 'Bad gateway', undefined, 502);
        return { data: done };
      },
      'GET /api/project': () => []
    }
  });
  show();
  await until(() => rows('working').includes(`${LOCAL}/ses_run`), 'the running row');
  await settle(10);
  const first = sessionReads().length;
  const runReads = () =>
    sessionReads()
      .slice(first)
      .filter((path) => path.endsWith('/ses_run')).length;

  app.setSession({ id: 'ses_run', busy: false, status: 'idle' });
  app.emit('session.execution.succeeded', { sessionID: 'ses_run' });
  app.panel(SIDE);
  await until(() => runReads() === 1, 'the read after the run');
  await settle(10);
  for (let i = 0; i < 3; i++) app.panel(SIDE);
  await settle(10);
  assert.equal(runReads(), 1);

  fail = false;
  app.advance(60_000);
  app.panel(SIDE);
  await until(() => runReads() === 2, 'the read at the next minute');
  // The finished, unread copy keeps it in Working.
  await until(() => rows('working').includes(`${LOCAL}/ses_run`), 'the unread row');
});

// The events of a server that dropped are lost, so a copy read before it dropped can say a
// session the user has since looked at is unread.
test('a server that comes back gets its sessions read again', async () => {
  const remote = [info('ses_far', { ran: 0.5, idle: 0.2 })];
  start({
    http: {
      'GET /api/session': (request) => ({
        data:
          request.query.archived === 'true'
            ? []
            : request.server === LOCAL
              ? LOCAL_SESSIONS
              : remote
      }),
      'GET /api/session/:id': (request) => ({
        data: (request.server === LOCAL ? LOCAL_SESSIONS : remote).find(
          (session) => session.id === request.params.id
        )
      }),
      'GET /api/project': () => []
    }
  });
  show();
  await until(() => rows('working').includes(`${REMOTE}/ses_far`), 'the running remote row');
  await settle(10);
  app.setSession({ id: 'ses_far', serverId: REMOTE, busy: false, status: 'idle' });
  app.emit('session.execution.succeeded', { sessionID: 'ses_far' }, REMOTE);
  app.panel(SIDE);
  await until(
    () => sessionReads().includes(`${REMOTE} /api/session/ses_far`),
    'the read after the run'
  );
  await settle(10);
  assert.ok(rows('working').includes(`${REMOTE}/ses_far`));

  // Another session there starts while the window works with this machine.
  remote.push(info('ses_far_new'));
  app.setSession({ id: 'ses_far_new', serverId: REMOTE, busy: true, status: 'busy' });
  app.emit('session.execution.started', { sessionID: 'ses_far_new' }, REMOTE);
  app.panel(SIDE);
  await until(() => rows('working').includes(`${REMOTE}/ses_far_new`), 'the started remote row');

  const servers = (healthy) => [
    { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true },
    { key: REMOTE, name: 'Far box', state: 'ready', isLocal: false, health: { healthy } }
  ];
  app.setServers(servers(false));
  await settle();
  // Viewed in a terminal while the window could not hear it.
  remote[0] = info('ses_far', { ran: 0.5, idle: 0.2, viewed: 0.1 });
  app.setServers(servers(true));
  app.panel(SIDE);
  await until(() => !rows('working').includes(`${REMOTE}/ses_far`), 'the row to leave');
  assert.ok(rows('working').includes(`${LOCAL}/ses_unread`));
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
  // The app's copy changed before the event said why, so the tab also checks what runs.
  assert.deepEqual(sessionReads().slice(before).sort(), [
    `${LOCAL} /api/session/active`,
    `${LOCAL} /api/session/ses_run`
  ]);
});

// The app tells the window of no change on a server it does not work with but the server's own
// events, which are lost with a connection: a row kept its running mark for good after one.
test('what a server says it runs beats an event that was lost and a copy the app never updated', async () => {
  let far = ['ses_far'];
  const defaults = { [LOCAL]: LOCAL_SESSIONS, [REMOTE]: REMOTE_SESSIONS };
  start({
    fakeTimers: true,
    running: (server) => (server === REMOTE ? far : ['ses_run']),
    http: {
      'GET /api/session': (request) => ({
        data: request.query.archived === 'true' ? [] : defaults[request.server]
      }),
      'GET /api/session/:id': ({ server, params }) => ({
        data:
          params.id === 'ses_sub'
            ? { ...info('ses_sub'), parentID: 'ses_far' }
            : defaults[server].find((session) => session.id === params.id)
      })
    }
  });
  const listsFar = () => rows('working').includes(`${REMOTE}/ses_far`);
  const checks = () => sessionReads().filter((read) => read === `${REMOTE} /api/session/active`);
  show();
  await until(() => listsFar() && checks().length === 1, 'the running row');
  await settle(10);

  // It ended, and nobody said so: no event, and the app's copy stays busy.
  far = [];
  app.advance(15_000);
  await until(() => !listsFar(), 'the ended row to leave');

  // A subagent of it runs, which the app never loaded.
  far = ['ses_sub'];
  app.advance(15_000);
  await until(listsFar, 'the row of the running subagent');
  assert.ok(!rows('working').includes(`${REMOTE}/ses_sub`));

  // The server still lists a run for a moment after the event of its end.
  app.emit('session.execution.succeeded', { sessionID: 'ses_sub' }, REMOTE);
  assert.ok(!listsFar());
  const before = checks().length;
  app.advance(15_000);
  await until(() => checks().length > before, 'the check after the end');
  await settle(10);
  assert.ok(!listsFar());
});
