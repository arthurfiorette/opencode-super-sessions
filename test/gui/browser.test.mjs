import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  all,
  byKey,
  createApp,
  describe,
  failure,
  find,
  LOCAL,
  line,
  press,
  rpcUnavailable,
  settle,
  until
} from './harness.mjs';

// The session browser dialog in the built window half, against a fake app and its servers: what
// the list shows, and what the keys and buttons ask of each server and of the app.

const { sessionRefViewSchema } = await import('../../dist/rpc.js');

const NOW = Date.now();
const HOUR = 3_600_000;
const REMOTE = 'remote';
const pr = (number) => ({
  provider: 'github',
  host: 'github.com',
  repo: 'acme/widgets',
  kind: 'pr',
  number
});
const issue = (number) => ({ ...pr(number), kind: 'issue' });
const refKey = (ref) => `${ref.provider}:${ref.host}/${ref.repo}/${ref.kind}/${ref.number}`;
const state = (ref, extra = {}) => ({
  status: 'open',
  title: `Title of ${ref.number}`,
  url: `https://github.com/acme/widgets/${ref.kind === 'pr' ? 'pull' : 'issues'}/${ref.number}`,
  ...extra
});

/** A session as the server lists it. */
const session = (id, title, time = {}, directory = '/work/widgets') => ({
  id,
  title,
  projectID: 'proj',
  location: { directory },
  time: { created: NOW - 2 * HOUR, updated: NOW - HOUR, ...time }
});

// Four open pull requests and an issue; one merged pull request after the user's last message,
// which is Done; and a session that tracks nothing.
const stack = [pr(4930), pr(4931), pr(4932), pr(4933)];
const busy = sessionRefViewSchema.parse({
  links: [
    ...stack.map((ref, index) => ({ ref, source: 'agent', linkedAt: 10 - index })),
    { ref: issue(77), source: 'prompt', linkedAt: 1 }
  ],
  branchRefs: [],
  states: {
    ...Object.fromEntries(stack.map((ref) => [refKey(ref), state(ref)])),
    [refKey(issue(77))]: state(issue(77))
  }
});
const merged = sessionRefViewSchema.parse({
  links: [{ ref: pr(4800), source: 'agent', linkedAt: 1 }],
  branchRefs: [],
  states: { [refKey(pr(4800))]: state(pr(4800), { status: 'merged', mergedAt: NOW - HOUR }) }
});
const plain = sessionRefViewSchema.parse({ links: [], branchRefs: [], states: {} });
const VIEWS = { ses_busy: busy, ses_merged: merged, ses_plain: plain };

const ACTIVE = [
  session('ses_busy', 'Split the build'),
  session('ses_merged', 'Rollup plugin order', { created: NOW - 5 * HOUR }),
  session('ses_plain', 'Read the logs', { created: NOW - 3 * HOUR })
];
const ARCHIVED = [session('ses_old', 'Old spike', { archived: NOW - HOUR })];
// Newer than every local session, so it lists first.
const WIN = session(
  'ses_win',
  'Sign the installer',
  { updated: NOW - HOUR / 2 },
  'C:/work/installer'
);

/** Copies of the fixture views of the given sessions, as `refs` and `refresh` answer. */
const viewsOf = (ids) =>
  structuredClone(Object.fromEntries(ids.flatMap((id) => (VIEWS[id] ? [[id, VIEWS[id]]] : []))));

/**
 * A server's routes over its sessions: `GET /api/session` filters by `archived` and by a title
 * search, as the host does.
 */
function sessionRoutes(byServer) {
  const lists = (server) => byServer[server] ?? { active: [], archived: [] };
  return {
    'GET /api/session': ({ server, query }) => {
      const { active, archived } = lists(server);
      const search = query.search?.toLowerCase();
      return {
        data: (query.archived === 'true' ? archived : active).filter(
          (item) => search === undefined || item.title.toLowerCase().includes(search)
        )
      };
    },
    'GET /api/session/:id': ({ server, params }) => {
      const { active, archived } = lists(server);
      return { data: [...active, ...archived].find((item) => item.id === params.id) };
    },
    'PATCH /api/session/:id': () => undefined
  };
}

/** The server plugin's RPC over the fixtures, with `rpc` replacing some methods. */
const fixtureRpc = (rpc = {}) => ({
  refs: ({ sessionIDs }) => viewsOf(sessionIDs),
  refresh: ({ sessionIDs }) => viewsOf(sessionIDs),
  // Nothing waits on the user, who last wrote before the pull request merged.
  'done.facts': ({ sessionIDs }) =>
    Object.fromEntries(
      sessionIDs.map((id) => [id, { pending: false, lastUserMessageAt: NOW - 2 * HOUR }])
    ),
  search: () => [],
  'activity.keep': () => undefined,
  'archive.exclude': () => undefined,
  ...rpc
});

let app;
afterEach(() => app?.dispose());

/** Starts the window with `ses_busy` routed on the app's own server. */
function start({ rpc, options, ...given } = {}) {
  app = createApp({
    sessions: ACTIVE.map((item) => ({
      id: item.id,
      directory: item.location.directory,
      title: item.title
    })),
    routed: 'ses_busy',
    http: sessionRoutes({ [LOCAL]: { active: ACTIVE, archived: ARCHIVED } }),
    rpc: fixtureRpc(rpc),
    options,
    ...given
  }).start();
  return app;
}

/** What the open dialog draws now. A render also starts the work it calls for. */
const dialog = () => app.dialog()?.node;
/** The session rows the list draws, by id, in order. */
const listed = () =>
  all(dialog(), (node) => node.props.key?.startsWith('s:') && node.kind === 'option').map((node) =>
    node.props.key.split('\n').at(-1)
  );
/** A session's row. */
const row = (id) =>
  find(dialog(), (node) => node.props.role === 'button' && node.props.key?.endsWith(`\n${id}`));
/** The count on a view's tab. */
const count = (view) => byKey(byKey(dialog(), `tab:${view}`), 'count').value;
/** The browser's search field's editor. */
const search = () => byKey(dialog(), 'search-field').props.editor;
/** A key the search field hands to the browser, by its name in the field's `keys`. */
const key = (name) => search().KeyPressed.Fire(name);
/** The title of the group a row is listed under: the nearest header before it. */
const groupOf = (id) => {
  const items = byKey(dialog(), 'list').children;
  const at = items.findIndex((node) => node.props.key?.endsWith(`\n${id}`));
  return items
    .slice(0, at)
    .findLast((node) => node.props.key?.startsWith('h:'))
    ?.props.key.split(':')
    .slice(2)
    .join(':');
};
/** The requests that changed a session or stamped it, in order. */
const writes = () =>
  app.requests
    .filter(
      (request) =>
        request.method === 'PATCH' ||
        ['activity.keep', 'archive.exclude', 'done.set'].includes(request.method)
    )
    .map((request) =>
      request.kind === 'rpc'
        ? [request.server, request.method, request.input]
        : [request.server, request.method, request.path, request.body]
    );

/** Opens the browser and waits until the list shows `ids` and the Done count is in. */
async function openBrowser(ids = ['ses_busy', 'ses_plain']) {
  app.run('browse');
  await until(() => listed().join() === ids.join(), `the rows ${ids}`).catch((error) => {
    throw new Error(`${error.message}; the list shows ${listed()}:\n${describe(dialog())}`);
  });
}

test('sessions sort into the views by their refs, and tab moves between the views', async () => {
  start();
  await openBrowser();

  // The merged session waits in Done, not in Active; the archived one in Archived. Every
  // tracked pull request counts in Pull requests, the merged one too.
  await until(() => count('done') === '1', 'the Done count');
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  assert.deepEqual(['active', 'done', 'archived', 'pulls'].map(count), ['2', '1', '1', '5']);

  key('Tab');
  await until(() => listed().join() === 'ses_merged', 'the Done view');
  key('Tab');
  await until(() => listed().join() === 'ses_old', 'the Archived view');
  key('Shift+Tab');
  await until(() => listed().join() === 'ses_merged', 'Done again');
});

test('archiving keeps the date on the row server and closes its tab, restoring keeps auto-archive off it', async () => {
  start({ tabs: ['ses_plain'] });
  await openBrowser();

  key('ArrowDown');
  await until(() => row('ses_plain').props.selected, 'the selection');
  key('alt+s');
  await until(() => !listed().includes('ses_plain'), 'the archived row to leave');
  // The server stamps the session's activity before the archive moves `time.updated`.
  assert.deepEqual(writes(), [
    [LOCAL, 'activity.keep', { sessionIDs: ['ses_plain'] }],
    [LOCAL, 'PATCH', '/api/session/ses_plain', { archived: true }]
  ]);
  assert.deepEqual(app.closed, [`tab-${LOCAL}-ses_plain`]);

  app.requests.length = 0;
  key('Tab');
  key('Tab');
  // The session archived last tops Archived.
  await until(() => listed().join() === 'ses_plain,ses_old', 'the Archived view');
  key('alt+s');
  await until(() => !listed().includes('ses_plain'), 'the restored row to leave');
  await until(() => writes().length === 3, 'the exclusion');
  assert.deepEqual(writes(), [
    [LOCAL, 'activity.keep', { sessionIDs: ['ses_plain'] }],
    [LOCAL, 'PATCH', '/api/session/ses_plain', { archived: false }],
    [LOCAL, 'archive.exclude', { sessionIDs: ['ses_plain'] }]
  ]);
});

test('with closeTabOnArchive off, an archive keeps the tab', async () => {
  start({ tabs: ['ses_plain'], options: { closeTabOnArchive: false } });
  await openBrowser();

  press(byKey(row('ses_plain'), `s:${LOCAL}\nses_plain:archive`));
  await until(() => !listed().includes('ses_plain'), 'the archived row to leave');
  assert.deepEqual(writes().at(-1), [LOCAL, 'PATCH', '/api/session/ses_plain', { archived: true }]);
  assert.deepEqual(app.closed, []);
});

// Marking a session Done dated its row from the mark, so it read "just now" in Done.
test('marking a session Done keeps the date its row showed in Active', async () => {
  let marked = false;
  const views = (ids) => ({
    ...viewsOf(ids),
    ...(marked && ids.includes('ses_plain')
      ? { ses_plain: { ...plain, done: true, doneAt: Date.now() } }
      : {})
  });
  start({
    rpc: {
      'done.set': () => {
        marked = true;
      },
      refs: ({ sessionIDs }) => views(sessionIDs),
      refresh: ({ sessionIDs }) => views(sessionIDs)
    }
  });
  await openBrowser();
  await until(() => count('done') === '1', 'the Done count');
  const age = () => line(byKey(row('ses_plain'), 'age'));
  const before = age();
  assert.equal(before, '1h ago');

  key('ArrowDown');
  key('alt+q');
  await until(() => count('done') === '2', 'the Done mark');
  assert.deepEqual(writes(), [[LOCAL, 'done.set', { sessionID: 'ses_plain', done: true }]]);
  key('Tab');
  await until(() => listed().includes('ses_plain'), 'the Done view');
  assert.equal(age(), before);
});

test('a reopen draws the cached rows at once, before asking the server again', async () => {
  start();
  await openBrowser();
  await until(() => count('done') === '1', 'the first open to settle');
  press(byKey(dialog(), 'close'));
  assert.equal(app.dialog(), undefined);
  await settle();
  const asked = app.requests.length;

  app.run('browse');
  // In the render the command started: no request came before the rows and their refs.
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  assert.ok(line(row('ses_busy')).includes('#4930'));
  assert.equal(app.requests.length, asked);
});

test('search narrows the list and adds message hits under In messages', async () => {
  start({
    rpc: {
      search: ({ query }) =>
        query === 'logs' ? [{ sessionID: 'ses_merged', match: 'body', score: 1 }] : []
    }
  });
  await openBrowser();

  search().SetText('logs');
  await until(() => listed().join() === 'ses_plain,ses_merged', 'the search results');
  assert.equal(groupOf('ses_merged'), 'In messages');
  assert.notEqual(groupOf('ses_plain'), 'In messages');
});

// A reopen drew the last showing's search results first, and the selection stayed on their top
// row once the full list came, below the first row.
test('a reopen after a search lists and selects from the top of the full list', async () => {
  start();
  await openBrowser();
  search().SetText('logs');
  await until(() => listed().join() === 'ses_plain', 'the search results');
  press(byKey(dialog(), 'close'));

  app.run('browse');
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  await settle();
  assert.ok(row('ses_busy').props.selected);
  assert.ok(!row('ses_plain').props.selected);
});

test('a row draws its project as the project list names it, once the list answers', async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  start({
    http: {
      ...sessionRoutes({ [LOCAL]: { active: ACTIVE, archived: ARCHIVED } }),
      'GET /api/project': async () => {
        await held;
        return [
          { id: 'proj', canonical: '/work/widgets', name: 'Gadgets', time: {}, sandboxes: [] }
        ];
      }
    }
  });
  await openBrowser();
  await until(() => count('done') === '1', 'the lists to settle');
  await settle();
  const tile = () => byKey(row('ses_busy'), 'project').props.label;
  assert.equal(tile(), 'widgets');
  release();
  await until(() => tile() === 'Gadgets', 'the project name from the list');
});

// The app refuses an image in a list row and draws its error where the row was.
test('a row of a project with an image draws its letter, and the picker draws the image', async () => {
  const opencode = '4b0ea68d7af9a6031a7ffda7ad66e0cb83315750';
  start({
    http: {
      ...sessionRoutes({
        [LOCAL]: { active: ACTIVE.map((item) => ({ ...item, projectID: opencode })), archived: [] }
      }),
      'GET /api/project': () => [
        { id: opencode, canonical: '/work/widgets', name: 'opencode', time: {}, sandboxes: [] }
      ]
    }
  });
  await openBrowser();
  const image = (root) =>
    root === undefined ? undefined : all(root, (node) => node.kind === 'image')[0]?.props.src;
  const tile = () => byKey(row('ses_busy'), 'project');
  await until(() => tile().props.label === 'opencode', 'the project name from the list');
  assert.equal(image(tile()), undefined);

  key('alt+p');
  await until(() => image(app.popover()?.node) !== undefined, 'the picker with the project');
  assert.match(image(app.popover().node), /^data:image\/svg\+xml;utf8,<svg /);
});

test('with no server connected the list says so, and fills once one connects', async () => {
  const server = { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true };
  // Home: no routed session, so the browser lists every connected server.
  start({ routed: undefined, servers: [{ ...server, health: { healthy: false } }] });
  app.run('browse');
  await settle();
  assert.ok(line(dialog()).includes('No server is connected yet.'));
  assert.deepEqual(
    all(dialog(), (node) => node.kind === 'loader'),
    []
  );

  app.setServers([{ ...server, health: { healthy: true } }]);
  await until(() => listed().join() === 'ses_busy,ses_plain', 'the rows');
});

// Every busy flip of any live session redrew every row, so a subagent's steps rebuilt the list.
test('a live change that leaves every row running or waiting as it was rebuilds no row', async () => {
  start({
    sessions: [
      { id: 'ses_busy', directory: '/work/widgets', title: 'Split the build', busy: true },
      { id: 'ses_plain', directory: '/work/widgets', title: 'Read the logs' },
      { id: 'ses_sub', directory: '/work/widgets', title: 'Sub', parentId: 'ses_busy', busy: true }
    ]
  });
  await openBrowser();
  await until(() => count('done') === '1', 'the lists to settle');
  await settle();
  const drawn = row('ses_busy');
  assert.equal(row('ses_busy'), drawn);

  // The subagent stops and starts again, and the session takes its next step: still running.
  app.setSession({ id: 'ses_sub', busy: false });
  app.setSession({ id: 'ses_sub', busy: true });
  app.setSession({ id: 'ses_busy', busy: true, status: 'busy' });
  await settle();
  assert.equal(row('ses_busy'), drawn);

  // It waits on a question: its row changes.
  app.setSession({ id: 'ses_busy', status: 'waiting-question' });
  await settle();
  assert.notEqual(row('ses_busy'), drawn);
});

// A forge refresh can take seconds, and the app runs a few requests per server at once: one
// still asked for after the dialog closed held a slot every other read of the window waited for.
test('closing the browser ends its forge refreshes', async () => {
  start({ fakeTimers: true });
  await openBrowser();
  await settle(20);
  // The preview's Work list reads the routed session through the window's refs store, which
  // keeps it fresh for the side tab too; that read is the window's, not the browser's.
  const refreshes = () =>
    app.requests.filter(
      (request) => request.method === 'refresh' && request.input.sessionIDs.join() !== 'ses_busy'
    ).length;

  let before = refreshes();
  app.advance(60_000);
  await settle(20);
  assert.ok(refreshes() > before, 'the open browser asks again each minute');

  press(byKey(dialog(), 'close'));
  before = refreshes();
  app.advance(5 * 60_000);
  await settle(20);
  assert.equal(refreshes(), before);
});

/** Starts the window on Home, where the browser lists every machine. */
function startOnBoth(remoteRpc) {
  app = createApp({
    servers: [
      { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true },
      { key: REMOTE, name: 'Windows', state: 'ready', isLocal: false }
    ],
    sessions: [
      { id: 'ses_win', directory: 'C:/work/installer', title: WIN.title, serverId: REMOTE }
    ],
    http: sessionRoutes({
      [LOCAL]: { active: ACTIVE, archived: ARCHIVED },
      [REMOTE]: { active: [WIN], archived: [] }
    }),
    rpc: Object.fromEntries(
      Object.entries(fixtureRpc()).map(([method, local]) => [
        method,
        (input, request) =>
          request.server === REMOTE ? (remoteRpc?.[method] ?? local)(input, request) : local(input)
      ])
    )
  }).start();
  return app;
}

test('All lists every machine, and a remote row opens and archives on its own server', async () => {
  startOnBoth();
  await openBrowser(['ses_win', 'ses_busy', 'ses_plain']);
  assert.equal(line(byKey(row('ses_win'), 'description')), 'installer · Windows');
  assert.equal(line(byKey(row('ses_busy'), 'description')), 'widgets');

  // A click with cmd or ctrl opens it in the background and keeps the browser open.
  press(row('ses_win'), { mod: true });
  assert.deepEqual(app.opened, [{ server: REMOTE, sessionId: 'ses_win', focus: false }]);
  assert.ok(app.dialog());

  press(byKey(row('ses_win'), `s:${REMOTE}\nses_win:archive`));
  await until(() => !listed().includes('ses_win'), 'the archived row to leave');
  assert.deepEqual(writes(), [
    [REMOTE, 'activity.keep', { sessionIDs: ['ses_win'] }],
    [REMOTE, 'PATCH', '/api/session/ses_win', { archived: true }]
  ]);
});

test('a machine without the server plugin lists its sessions bare, the others keep theirs', async () => {
  const missing = () => {
    throw rpcUnavailable();
  };
  startOnBoth({ refs: missing, refresh: missing, 'done.facts': missing, search: missing });
  await openBrowser(['ses_win', 'ses_busy', 'ses_plain']);

  await until(() => line(dialog()).includes('Windows'), 'the missing plugin note');
  assert.ok(line(byKey(dialog(), 'note:plugin')).includes('Windows'));
  await until(() => line(row('ses_busy')).includes('#4930'), 'the local ref lines');
  await until(() => count('done') === '1', 'the local Done session');
  assert.ok(!line(row('ses_win')).includes('#'));
  // Done is the server plugin's mark, so only the local row offers it.
  assert.ok(line(row('ses_busy')).includes('Mark Done'));
  assert.ok(!line(row('ses_win')).includes('Mark Done'));
});

/** What the project picker's card draws now. */
const card = () => app.popover()?.node;
/** A row of the picker's card by its key. */
const pickerRow = (id) => byKey(card(), `picker:${id}`);

test('a project pick narrows the list on its machine, survives a reopen, and starts sessions there', async () => {
  app = createApp({
    servers: [
      { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true },
      { key: REMOTE, name: 'Windows', state: 'ready', isLocal: false }
    ],
    sessions: [
      ...ACTIVE.map((item) => ({
        id: item.id,
        directory: item.location.directory,
        title: item.title
      })),
      { id: 'ses_win', directory: 'C:/work/installer', title: WIN.title, serverId: REMOTE }
    ],
    routed: 'ses_busy',
    http: sessionRoutes({
      [LOCAL]: { active: ACTIVE, archived: ARCHIVED },
      [REMOTE]: { active: [WIN], archived: [] }
    }),
    rpc: fixtureRpc()
  }).start();
  // The routed session's project first.
  await openBrowser(['ses_busy', 'ses_plain']);

  key('alt+p');
  await until(() => pickerRow(`${REMOTE}\nproject:proj`) !== undefined, 'the remote project');
  press(pickerRow('all'));
  await until(() => listed().join() === 'ses_win,ses_busy,ses_plain', 'every machine');
  assert.deepEqual(app.stored('browser'), { pick: 'all' });
  press(byKey(dialog(), 'close'));
  app.run('browse');
  await until(() => listed().join() === 'ses_win,ses_busy,ses_plain', 'All after a reopen');

  key('alt+p');
  press(pickerRow(`${REMOTE}\nproject:proj`));
  await until(() => listed().join() === 'ses_win', 'the remote project');
  assert.deepEqual(app.stored('browser'), { pick: 'project' });

  // The search goes to a draft in the picked project, on its machine.
  search().SetText('sign the driver');
  key('alt+n');
  assert.equal(app.dialog(), undefined);
  assert.deepEqual(app.layout.at(-1), {
    call: 'draft',
    serverKey: REMOTE,
    directory: 'C:/work/installer',
    prompt: 'sign the driver'
  });
});

test('enter on a project in Projects narrows the list to it and goes back to Active', async () => {
  startOnBoth();
  await openBrowser(['ses_win', 'ses_busy', 'ses_plain']);
  press(byKey(dialog(), 'tab:projects'));
  const projectRow = (server) => all(dialog(), { key: `${server}\nproject:proj` })[0];
  await until(() => projectRow(LOCAL) !== undefined, 'the local project');
  // The remote project lists first, its session the newest; the local one is picked.
  key('ArrowDown');
  await until(() => projectRow(LOCAL).props.selected, 'the local project selected');
  // Enter, which the search field takes.
  byKey(dialog(), 'search-field').props.onSubmit();
  await until(() => listed().join() === 'ses_busy,ses_plain', 'the local project sessions');
  assert.equal(byKey(dialog(), 'tab:active').props.selected, true);
  assert.deepEqual(app.stored('browser'), { pick: 'project' });
});

test('the pin and page keys act on the selected row with control on macOS and alt on Linux', async () => {
  for (const [platform, pin, web] of [
    ['linux', 'alt+f', 'alt+g'],
    ['macos', 'ctrl+f', 'ctrl+g']
  ]) {
    start({ platform });
    await openBrowser();
    await until(() => line(row('ses_busy')).includes('#4930'), 'the ref lines');
    key(pin);
    await until(() => app.stored('pins')?.pins.length === 1, `the pin on ${platform}`);
    assert.deepEqual(app.stored('pins').pins, [{ server: LOCAL, sessionID: 'ses_busy' }]);
    // The session's main pull request, the bottom of its stack.
    key(web);
    assert.deepEqual(app.external, [state(pr(4930)).url], platform);
    app.dispose();
  }
});

test('the title row keeps clear of the window buttons, and takes their room back in full screen', async () => {
  // The app draws the window's buttons over the dialog, which sits 16 points from the window's
  // edges: macOS's traffic lights, 14 points on a 23-point pitch, close at (20, 25) with side
  // tabs, and Windows' three 46-point caption buttons at the right. A control keeps 4 points
  // clear of them, as the app's engine checks.
  const clear = 4;
  for (const [platform, fullScreen, room] of [
    ['macos', false, { left: 20 + 2 * 23 + 14 + clear, right: 0 }],
    ['windows', false, { left: 0, right: 3 * 46 + clear }],
    ['macos', true, { left: 0, right: 0 }]
  ]) {
    start({ platform, fullScreen });
    await openBrowser();
    const frame = byKey(dialog(), 'browser').props;
    const bar = byKey(dialog(), 'bar').props;
    const left = 16 + frame.px + (bar.pl ?? 0);
    const right = 16 + frame.px + (bar.pr ?? 0);
    const label = `${platform}${fullScreen ? ' in full screen' : ''}`;
    assert.ok(left >= room.left && right >= room.right, `${label}: ${left}, ${right}`);
    // No more room than the buttons take: the row starts within its own gap of them.
    assert.ok(
      left <= Math.max(room.left, 32) + 16 && right <= Math.max(room.right, 32) + 16,
      label
    );
    app.dispose();
  }
});

test('a list that failed to load says so, and Retry asks the server again', async () => {
  let fail = true;
  const routes = sessionRoutes({ [LOCAL]: { active: ACTIVE, archived: ARCHIVED } });
  start({
    http: {
      ...routes,
      'GET /api/session': (request) => {
        if (fail) throw failure('internal', 'down', {}, 500);
        return routes['GET /api/session'](request);
      }
    }
  });
  app.run('browse');
  const lists = () =>
    app.requests.filter((request) => request.kind === 'http' && request.path === '/api/session')
      .length;
  await until(() => all(dialog(), { key: 'retry' }).length === 1, 'the Retry button');
  assert.ok(line(dialog()).includes('Could not load the sessions.'));
  const before = lists();

  fail = false;
  press(byKey(dialog(), 'retry'));
  await until(() => listed().join() === 'ses_busy,ses_plain', 'the rows');
  assert.ok(lists() > before);
});

test('Add project asks for the machine, then closes the browser for the folder picker', async () => {
  startOnBoth();
  await openBrowser(['ses_win', 'ses_busy', 'ses_plain']);
  key('alt+p');
  await until(() => card() !== undefined, 'the picker');
  byKey(card(), 'picker:field').props.editor.KeyPressed.Fire('mod+o');
  await until(() => pickerRow(`server:${REMOTE}`) !== undefined, 'the machines');
  assert.ok(app.dialog(), 'the browser waits for the machine');

  press(pickerRow(`server:${REMOTE}`));
  assert.equal(app.dialog(), undefined);
  assert.deepEqual(app.layout.at(-1), {
    call: 'project',
    serverKey: REMOTE,
    title: 'Open project'
  });
});

test('the preview never shows the work or messages of the row the selection left', async () => {
  // The routed session's messages answer only once the test lets them.
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const message = (id, text) => ({ data: [{ id, type: 'user', text, time: { created: NOW } }] });
  start({
    http: {
      ...sessionRoutes({ [LOCAL]: { active: ACTIVE, archived: ARCHIVED } }),
      'GET /api/session/:id/message': async ({ params }) => {
        if (params.id !== 'ses_busy') return message('msg_plain', 'Read the build log');
        await held;
        return message('msg_busy', 'Split the build in two');
      }
    }
  });
  await openBrowser();
  const preview = () => line(byKey(dialog(), 'preview-pane'));
  await until(() => preview().includes('#4930'), 'the routed session work');

  key('ArrowDown');
  assert.ok(!preview().includes('#4930'));
  await until(() => preview().includes('Read the build log'), 'the second row messages');
  release();
  await settle(10);
  assert.ok(preview().includes('Read the build log'));
  assert.ok(!preview().includes('Split the build in two'));
  assert.ok(!preview().includes('#4930'));
});

test('the preview folds each run of tool calls into one line worded as the app words it', async () => {
  const at = { created: NOW };
  const tool = (id, name, input, state = {}) => ({
    type: 'tool',
    id,
    name,
    time: at,
    state: { status: 'completed', input, content: [{ type: 'text', text: 'ok' }], ...state }
  });
  const assistant = (id, content) => ({
    id,
    type: 'assistant',
    agent: 'build',
    model: { providerID: 'demo', id: 'demo' },
    time: { created: NOW, completed: NOW },
    content
  });
  const messages = [
    { id: 'msg_u1', type: 'user', text: 'Rebuild the summary step', time: at },
    // A thought, the same file read twice, a search, a command, two edited files and an MCP
    // tool, across two steps: one run, which the reply's text ends.
    assistant('msg_a1', [
      { type: 'reasoning', text: 'Look at the totals first.', time: { created: NOW } },
      tool('t1', 'read', { filePath: '/work/widgets/src/totals.ts' }),
      tool('t2', 'read', { filePath: '/work/widgets/src/totals.ts' }),
      tool('t3', 'grep', { pattern: 'Totals' })
    ]),
    assistant('msg_a2', [
      tool('t4', 'bash', { command: 'pnpm test' }),
      tool('t5', 'edit', { filePath: '/work/widgets/src/SummaryStep.tsx' }),
      tool('t6', 'write', { filePath: '/work/widgets/src/totals.ts' }),
      tool('t7', 'github_get_issue', { number: 4 }),
      { type: 'text', text: 'The summary step now uses the new totals.' },
      // A command that has not started yet counts for nothing, a fetched page does.
      tool(
        't8',
        'shell',
        { command: 'pnpm lint' },
        {
          status: 'running',
          metadata: {},
          content: undefined
        }
      ),
      tool('t9', 'webfetch', { url: 'https://example.com' })
    ])
  ];
  start({
    http: {
      ...sessionRoutes({ [LOCAL]: { active: ACTIVE, archived: ARCHIVED } }),
      'GET /api/session/:id/message': () => ({ data: messages.toReversed() })
    }
  });
  await openBrowser();
  const summary = (key) => line(byKey(dialog(), key));
  await until(() => all(dialog(), { key: 'msg_a1:0' }).length === 1, 'the transcript');
  assert.equal(
    summary('msg_a1:0'),
    'Edited SummaryStep.tsx, totals.ts · Ran 1 command · Used github_get_issue · Read 1 file, 1 search'
  );
  assert.equal(summary('msg_a2:5'), 'Explored 1 page');
});

test('the first row shows from the top of a new list, its group header above it', async () => {
  start();
  await openBrowser();
  /** The box of the session list, whose key the app keeps the list's scroll under. */
  const box = () => find(dialog(), (node) => node.props.key?.startsWith('list-box:'));
  const opened = box().props.key;
  key('ArrowDown');
  await until(() => row('ses_plain').props.selected, 'the second row');
  assert.ok(byKey(dialog(), 'list').props.scrollToIndex > 0);
  const scrolled = box().props.key;
  assert.notEqual(scrolled, opened);
  key('ArrowUp');
  await until(() => row('ses_busy').props.selected, 'the first row');
  // The host would align the row itself with the top, under its header: a new list starts at 0.
  assert.notEqual(box().props.key, scrolled);
  assert.equal(byKey(dialog(), 'list').props.scrollToIndex, undefined);
});

test('on macOS the row keys take control, which alt only types over', async () => {
  start({ platform: 'macos' });
  await openBrowser();
  key('ArrowDown');
  await until(() => row('ses_plain').props.selected, 'the selection');

  key('alt+s');
  key('ctrl+r');
  await until(
    () =>
      app.requests.some(
        (request) => request.method === 'refresh' && request.input.sessionIDs.join() === 'ses_plain'
      ),
    'the refresh of the selected session'
  );
  assert.deepEqual(writes(), []);
  key('ctrl+s');
  await until(() => !listed().includes('ses_plain'), 'the archived row to leave');
  assert.deepEqual(writes().at(-1), [LOCAL, 'PATCH', '/api/session/ses_plain', { archived: true }]);
  // The footer names the keys that act here, in the chips of the mac's key names.
  assert.ok(all(byKey(dialog(), 'hints'), (node) => node.props.label === '⌃ S').length > 0);
});
