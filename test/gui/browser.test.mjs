import { afterEach, jest, test } from 'bun:test';
import assert from 'node:assert/strict';
import {
  createClient,
  createData,
  createServer,
  rpcUnavailable,
  startGui,
  until
} from './harness.mjs';

const { sessionRefViewSchema } = await import('../../dist/rpc.js');

// The session browser dialog in the built bundle, against a fake server: what the user sees in
// the list, and what the keys and buttons ask of the server and the app.

const NOW = Date.now();
const HOUR = 3_600_000;
const pr = (number) => ({
  provider: 'github',
  host: 'github.com',
  repo: 'acme/widgets',
  kind: 'pr',
  number
});
const issue = (number) => ({ ...pr(number), kind: 'issue' });
const key = (ref) => `${ref.provider}:${ref.host}/${ref.repo}/${ref.kind}/${ref.number}`;
const state = (ref, extra = {}) => ({
  status: 'open',
  title: `Title of ${ref.number}`,
  url: `https://github.com/acme/widgets/${ref.kind === 'pr' ? 'pull' : 'issues'}/${ref.number}`,
  ...extra
});

const session = (id, title, time = {}) => ({
  id,
  title,
  projectID: 'proj',
  location: { directory: '/work/widgets' },
  time: { created: NOW - 2 * HOUR, updated: NOW - HOUR, ...time }
});

// Four open pull requests, one a stack's second layer, and an issue: the row shows three pull
// requests, folds the fourth into `+1`, and lists the issue under them.
const stackPrs = [pr(4930), pr(4931), pr(4932), pr(4933)];
const busy = sessionRefViewSchema.parse({
  links: [
    ...stackPrs.map((ref, index) => ({ ref, source: 'agent', linkedAt: 10 - index })),
    { ref: issue(77), source: 'prompt', linkedAt: 1 }
  ],
  branchRefs: [],
  states: {
    ...Object.fromEntries(stackPrs.map((ref) => [key(ref), state(ref)])),
    [key(pr(4930))]: state(pr(4930), { stack: { number: 9, position: 2, size: 4 } }),
    [key(issue(77))]: state(issue(77))
  }
});
// Its only pull request merged after the user's last message: Done.
const merged = sessionRefViewSchema.parse({
  links: [{ ref: pr(4800), source: 'agent', linkedAt: 1 }],
  branchRefs: [],
  states: { [key(pr(4800))]: state(pr(4800), { status: 'merged', mergedAt: NOW - HOUR }) }
});

const SESSIONS = [
  session('ses_busy', 'Split the build'),
  session('ses_merged', 'Rollup plugin order', { created: NOW - 5 * HOUR }),
  session('ses_plain', 'Read the logs', { created: NOW - 3 * HOUR })
];
const ARCHIVED = [session('ses_old', 'Old spike', { archived: NOW - HOUR })];
// A session of another project, older than every session of the routed one.
const OTHER = {
  ...session('ses_other', 'Other repo work', { created: NOW - 10 * HOUR, updated: NOW - 9 * HOUR }),
  projectID: 'other',
  location: { directory: '/work/other' }
};
// It tracks nothing: the server answers an empty view.
const plain = sessionRefViewSchema.parse({ links: [], branchRefs: [], states: {} });
const VIEWS = { ses_busy: busy, ses_merged: merged, ses_plain: plain };

/** The fixture views of the given sessions, as the `refs` and `refresh` RPCs answer. */
const viewsOf = (ids) =>
  Object.fromEntries(ids.flatMap((id) => (VIEWS[id] ? [[id, VIEWS[id]]] : [])));

/** A server with the fixtures and the server plugin, unless `handlers` replace its RPCs. */
function fixtureServer(handlers = {}, data = {}) {
  const client = createClient({
    'session.get': ({ sessionID }) =>
      [...SESSIONS, ...ARCHIVED, OTHER].find((item) => item.id === sessionID),
    // The host's project filter; a list without one has every project's sessions.
    'session.list': ({ archived, project }) => ({
      data: (archived ? ARCHIVED : [...SESSIONS, OTHER]).filter(
        (item) => project === undefined || item.projectID === project
      )
    }),
    'session.update': () => undefined,
    // The preview's page: nothing to draw.
    'message.list': () => ({ data: [], cursor: {} }),
    // Nothing waits on the user, who last wrote before the pull request merged.
    'rpc.done.facts': ({ sessionIDs }) =>
      Object.fromEntries(
        sessionIDs.map((id) => [id, { pending: false, lastUserMessageAt: NOW - 2 * HOUR }])
      ),
    'rpc.refs': ({ sessionIDs }) => viewsOf(sessionIDs),
    'rpc.refresh': ({ sessionIDs }) => viewsOf(sessionIDs),
    'rpc.search': () => [],
    ...handlers
  });
  return createServer({ client, data: createData(data) });
}

let gui;
afterEach(() => {
  jest.useRealTimers();
  gui?.dispose();
});

/** Starts the GUI with `ses_busy` routed, opens the browser and waits for its first row. */
async function openBrowser(handlers, data) {
  const server = fixtureServer(handlers, data);
  gui = await startGui({
    session: { server, id: 'ses_busy', key: `${server.id}\nses_busy`, directory: '/work/widgets' },
    servers: [server]
  });
  await gui.command('browse').run();
  await until(() => row('ses_busy'), 'the first row');
  return server.client;
}

const row = (id) => document.querySelector(`[data-session="${id}"]`);
const listed = () =>
  [...document.querySelectorAll('[role="listbox"] [data-session]')].map(
    (node) => node.dataset.session
  );
const tab = (view) => document.querySelector(`[data-view="${view}"]`);
const count = (view) => tab(view).querySelector('.ss-tab-count').textContent;
const search = () => document.querySelector('[role="dialog"] input');
const press = (init) =>
  search().dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  );

// OpenCode Desktop 2.4 binds the same keys to "Archive session", and its keymap runs first in the
// capture phase on the document root. A user pressing the browser's keys archived the session on
// screen instead, once per press.
test('the browser keys open one browser and never reach the app command under them', async () => {
  const server = fixtureServer();
  gui = await startGui({
    session: { server, id: 'ses_busy', key: `${server.id}\nses_busy`, directory: '/work/widgets' },
    servers: [server]
  });
  const app = [];
  const archive = (event) => app.push(event.key);
  document.documentElement.addEventListener('keydown', archive, { capture: true });
  try {
    const keys = { key: 's', metaKey: true, shiftKey: true, bubbles: true, cancelable: true };
    document.body.dispatchEvent(new KeyboardEvent('keydown', keys));
    await until(() => row('ses_busy'), 'the first row');
    // Pressed again over the open browser, from its search field.
    search().dispatchEvent(new KeyboardEvent('keydown', keys));
    assert.deepEqual(app, []);
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
    assert.equal(gui.dialogs.length, 1);
    assert.equal(server.client.calls.filter((call) => call.name === 'session.update').length, 0);
  } finally {
    document.documentElement.removeEventListener('keydown', archive, { capture: true });
  }
});

test('sessions sort into the views by their refs, and tab moves between the views', async () => {
  const client = await openBrowser();

  // The merged session waits in Done, not in Active; the archived one in Archived. Every
  // tracked pull request counts in Pull requests, the merged one too.
  await until(() => count('done') === '1', 'the Done count');
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  // A session without refs is its title line alone, with no empty block under it.
  assert.ok(row('ses_busy').querySelector('.ss-row-lines .ss-ref'));
  assert.equal(row('ses_plain').querySelector('.ss-row-lines'), null);
  assert.deepEqual(['active', 'done', 'archived', 'pulls'].map(count), ['2', '1', '1', '5']);
  // Done came from the server's facts in one call: asking the host per session booted every
  // evicted Location on the way, for up to 1.4 s each.
  assert.deepEqual(
    client.calls.filter((call) => call.name === 'rpc.done.facts').map((call) => call.input),
    [{ sessionIDs: ['ses_merged'] }]
  );
  assert.deepEqual(gui.ctx.servers.get('sidecar').data.synced, []);
  assert.equal(
    client.calls.some((call) => call.name === 'message.list' && call.input.type === 'user'),
    false
  );
  tab('done').click();
  await until(() => listed().join() === 'ses_merged', 'the Done view');
  press({ key: 'Tab' });
  await until(() => listed().join() === 'ses_old', 'the Archived view');

  // The routed session's own Location answers for its project, for the list and the preview.
  const locations = client.calls
    .filter((call) => call.name === 'rpc.refs')
    .map((call) => call.options.location);
  assert.ok(locations.length > 0);
  for (const location of locations) {
    assert.deepEqual(location, { directory: '/work/widgets' });
  }
});

// Marking a session Done dated its row from the mark, so it read "just now" in Done.
test('marking a session Done keeps the date its row showed in Active', async () => {
  let marked = false;
  // After the mark the server answers the user's Done, marked now. Copies, since the browser's
  // store merges a newer view into the object it holds, which would mark the shared fixture.
  const views = (ids) =>
    structuredClone({
      ...viewsOf(ids),
      ...(marked && ids.includes('ses_plain')
        ? { ses_plain: { ...plain, done: true, doneAt: Date.now() } }
        : {})
    });
  await openBrowser({
    'rpc.done.set': () => {
      marked = true;
      return {};
    },
    'rpc.refs': ({ sessionIDs }) => views(sessionIDs),
    'rpc.refresh': ({ sessionIDs }) => views(sessionIDs)
  });
  const age = () => row('ses_plain').querySelector('.ss-row-meta').textContent;
  press({ key: 'ArrowDown' });
  await until(() => row('ses_plain')?.getAttribute('aria-selected') === 'true', 'the selection');
  const before = age();
  assert.equal(before, '1h ago');

  press({ key: 'œ', code: 'KeyQ', altKey: true });
  await until(() => count('done') === '2', 'the Done mark');
  tab('done').click();
  await until(() => listed().includes('ses_plain'), 'the Done view');
  assert.equal(age(), before);
});

// A machine running an older plugin has no `done.facts`, and its merged sessions stayed in
// Active, asked about again on every reclassify.
test('a server whose plugin lacks done.facts still sorts a merged session into Done', async () => {
  const client = await openBrowser({
    'rpc.done.facts': () =>
      Promise.reject(
        Object.assign(new Error('Unknown RPC method'), { type: 'rpc.method_not_found' })
      ),
    'message.list': ({ type }) => ({
      data:
        type === 'user'
          ? [{ id: 'msg_user', type: 'user', time: { created: NOW - 2 * HOUR } }]
          : [],
      cursor: {}
    })
  });
  await until(() => count('done') === '1', 'the Done count');
  const userReads = () =>
    client.calls.filter((call) => call.name === 'message.list' && call.input.type === 'user')
      .length;
  assert.equal(userReads(), 1);
  // A metadata event looks the session up again, without the RPC this server lacks.
  gui.ctx.servers.get('sidecar').data.emit({
    type: 'session.metadata.updated',
    data: { sessionID: 'ses_merged' }
  });
  await until(() => userReads() === 2, 'the second lookup');
  await until(() => count('done') === '1', 'Done after the lookup');
  assert.equal(client.calls.filter((call) => call.name === 'rpc.done.facts').length, 1);
});

/** Closes the open browser with its `esc` button. */
const closeBrowser = () => document.querySelector('[role="dialog"] .ss-esc').click();
/** The model's loads of the routed project; the rail lists every project on its own. */
const listLoads = (client) =>
  client.calls.filter((call) => call.name === 'session.list' && call.input.project === 'proj')
    .length;

// Each open loaded the lists afresh, so cmd+shift+s showed a spinner for 0.65 s to 2 s.
test('a reopen draws the cached rows at once, before asking the server again', async () => {
  const client = await openBrowser();
  await until(() => count('done') === '1', 'the first open to settle');
  closeBrowser();
  const loads = listLoads(client);

  await gui.command('browse').run();
  // Synchronously, in the render the command started: no list load came before the rows.
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  assert.ok(row('ses_busy').querySelector('.ss-ref'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(listLoads(client), loads);
});

// The window's `t` answers undefined for a key no catalog has, so a header named by its date
// string came out empty and the older days ran together under Today.
test('every day group has a header: Today, Yesterday, the weekday, then the date', async () => {
  /** Local noon `days` days back, well inside its day. */
  const noon = (days) => {
    const date = new Date(NOW);
    date.setDate(date.getDate() - days);
    date.setHours(12, 0, 0, 0);
    return date.getTime();
  };
  const days = [0, 1, 3, 40];
  const dated = days.map((back) =>
    session(`ses_day${back}`, `Back ${back}`, { created: noon(back), updated: noon(back) })
  );
  const server = fixtureServer({
    'session.get': ({ sessionID }) => dated.find((item) => item.id === sessionID),
    'session.list': ({ archived }) => ({ data: archived ? [] : dated })
  });
  gui = await startGui({
    session: { server, id: 'ses_day0', key: `${server.id}\nses_day0`, directory: '/work/widgets' },
    servers: [server]
  });
  await gui.command('browse').run();
  await until(() => listed().length === days.length, 'every row');

  const headers = [...document.querySelectorAll('[role="listbox"] .ss-group')].map(
    (group) => group.querySelector('.ss-group-title')?.textContent ?? ''
  );
  assert.equal(headers.length, days.length);
  assert.deepEqual(headers.slice(0, 2), ['Today', 'Yesterday']);
  assert.match(headers[2], /^(Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day$/);
  assert.match(headers[3], /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
});

// Every other test lists a handful of rows, all inside the first window.
test('a long list draws its first rows at open and every session once scrolled toward', async () => {
  // happy-dom's IntersectionObserver never reports, so this one reports when the test says the
  // spacer under the mounted rows came near the visible list.
  const observers = [];
  const original = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      observers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    disconnect() {
      this.targets = [];
    }
  };
  try {
    const many = Array.from({ length: 100 }, (_, index) =>
      session(`ses_${String(index).padStart(3, '0')}`, `Session ${index}`, {
        created: NOW - (index + 2) * HOUR,
        updated: NOW - (index + 2) * HOUR
      })
    );
    const server = fixtureServer({
      'session.get': ({ sessionID }) => many.find((item) => item.id === sessionID),
      'session.list': ({ archived }) => ({ data: archived ? [] : many })
    });
    gui = await startGui({
      session: { server, id: 'ses_000', key: `${server.id}\nses_000`, directory: '/work/widgets' },
      servers: [server]
    });
    await gui.command('browse').run();
    await until(() => row('ses_000'), 'the first row');
    const first = listed().length;
    assert.ok(first > 0 && first < many.length, `${first} rows at open`);
    assert.equal(count('active'), String(many.length));

    // The keys reach a row below the mounted ones.
    for (let index = 0; index < first + 2; index++) press({ key: 'ArrowDown' });
    const below = many[first + 2].id;
    await until(() => row(below)?.getAttribute('aria-selected') === 'true', 'the selection');

    const near = () => observers.find((observer) => observer.targets.length > 0);
    await until(near, 'the spacer to be watched');
    near().callback([{ isIntersecting: true, target: near().targets[0] }]);
    await until(() => listed().length === many.length, 'every session');
    assert.deepEqual(
      listed(),
      many.map((item) => item.id)
    );
  } finally {
    globalThis.IntersectionObserver = original;
  }
});

test('a cold open draws the titles before the refs answer', async () => {
  let listsAsked = () => {};
  const asked = new Promise((resolve) => {
    listsAsked = resolve;
  });
  let answerLists = () => {};
  const lists = new Promise((resolve) => {
    answerLists = resolve;
  });
  let answer = () => {};
  const refs = new Promise((resolve) => {
    answer = resolve;
  });
  const server = fixtureServer({
    'session.list': (input) => {
      if (input.project === undefined) return { data: [...SESSIONS, OTHER] };
      listsAsked();
      return lists.then(() => ({ data: input.archived ? ARCHIVED : SESSIONS }));
    },
    'rpc.refs': ({ sessionIDs }) => refs.then(() => viewsOf(sessionIDs))
  });
  gui = await startGui({
    session: { server, id: 'ses_busy', key: `${server.id}\nses_busy`, directory: '/work/widgets' },
    servers: [server]
  });
  await gui.command('browse').run();
  await asked;
  answerLists();
  // One timer turn: the rows are on screen without waiting for the refs or for a hold timer.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(listed(), ['ses_busy', 'ses_merged', 'ses_plain']);
  assert.equal(row('ses_busy').querySelector('.ss-ref'), null);
  answer();
  await until(() => row('ses_busy').querySelector('.ss-ref'), 'the ref lines');
  await until(() => count('done') === '1', 'the merged session to move to Done');
});

// A forge refresh can take seconds, and the app runs four requests per server at once: one left
// running after the dialog closed held a slot every other read of the window waited for.
test('closing the browser aborts its forge refreshes', async () => {
  // The rows' refresh; the routed session's own, for its header and pill, outlives the browser.
  let signal;
  await openBrowser({
    'rpc.refresh': ({ sessionIDs }, options) => {
      if (sessionIDs.includes('ses_plain')) signal = options.signal;
      return new Promise(() => {});
    }
  });
  await until(() => signal, 'the rows to be refreshed');
  assert.equal(signal.aborted, false);
  closeBrowser();
  assert.equal(signal.aborted, true);
});

test('search narrows the list and adds message hits under In messages', async () => {
  await openBrowser({
    'rpc.search': ({ query }) =>
      query === 'logs' ? [{ sessionID: 'ses_merged', match: 'body', score: 1 }] : []
  });

  const input = search();
  input.value = 'logs';
  input.dispatchEvent(new Event('input', { bubbles: true }));

  await until(() => listed().join() === 'ses_plain,ses_merged', 'the search results');
  assert.equal(groupOf('ses_merged'), 'In messages');
  assert.notEqual(groupOf('ses_plain'), 'In messages');
});

/** The title of the group a row is listed under: the nearest header before it. */
function groupOf(id) {
  let node = row(id)?.previousElementSibling;
  while (node && !node.classList.contains('ss-group-title')) node = node.previousElementSibling;
  return node?.textContent;
}

test('the keys archive the selected session and open one in a focused tab', async () => {
  // A server plugin from before `activity.keep`: the archive goes ahead without the stamp.
  const client = await openBrowser({
    'rpc.activity.keep': () =>
      Promise.reject(
        Object.assign(new Error('Unknown RPC method'), { type: 'rpc.method_not_found' })
      )
  });

  press({ key: 'ArrowDown' });
  await until(() => row('ses_plain')?.getAttribute('aria-selected') === 'true', 'the selection');
  // alt+s types `ß` on macOS, so the browser matches the key by its code.
  press({ key: 'ß', code: 'KeyS', altKey: true });
  await until(() => !listed().includes('ses_plain'), 'the archived row to leave');
  assert.deepEqual(
    client.calls.filter((call) => call.name === 'session.update').map((call) => call.input),
    [{ sessionID: 'ses_plain', archived: true }]
  );

  press({ key: 'ArrowUp' });
  await until(() => row('ses_busy')?.getAttribute('aria-selected') === 'true', 'the selection');
  // mod+enter opens in the background and keeps the browser open for the next one.
  press({ key: 'Enter', ctrlKey: true });
  assert.deepEqual(gui.tabs, [{ server: 'sidecar', id: 'ses_busy', focus: false }]);
  assert.ok(document.querySelector('[role="dialog"]'));
  press({ key: 'Enter' });
  assert.deepEqual(gui.tabs.at(-1), { server: 'sidecar', id: 'ses_busy', focus: true });
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test('alt+f pins the selected session into Pinned at the top of Active, and again unpins it', async () => {
  await openBrowser();
  press({ key: 'ArrowDown' });
  await until(() => row('ses_plain')?.getAttribute('aria-selected') === 'true', 'the selection');
  const day = groupOf('ses_plain');

  // alt+f types `ƒ` on macOS, so the browser matches the key by its code.
  press({ key: 'ƒ', code: 'KeyF', altKey: true });
  await until(() => groupOf('ses_plain') === 'Pinned', 'the Pinned group');
  assert.deepEqual(listed(), ['ses_plain', 'ses_busy']);
  assert.equal(groupOf('ses_busy'), day);
  assert.equal(document.querySelectorAll('[data-session="ses_plain"]').length, 1);
  assert.ok(row('ses_plain').querySelector('[data-marker="pinned"]'));
  assert.equal(row('ses_busy').querySelector('[data-marker="pinned"]'), null);

  press({ key: 'ƒ', code: 'KeyF', altKey: true });
  await until(() => groupOf('ses_plain') === day, 'the day group again');
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  assert.equal(document.querySelector('[data-marker="pinned"]'), null);
});

/** Moves the pointer onto an element, as the window reports it: pointerenter does not bubble. */
const enter = (element) => element.dispatchEvent(new PointerEvent('pointerenter'));
/** Moves the pointer off an element. */
const leave = (element) => element.dispatchEvent(new PointerEvent('pointerleave'));
/** The first pull request line of a row. */
const prLine = (id) => row(id).querySelector('.ss-ref');

test('a click on a row opens its session, on its pull request line too until the pointer rested there', async () => {
  await openBrowser();
  await until(() => prLine('ses_busy'), 'the ref lines');

  prLine('ses_busy').click();
  assert.deepEqual(gui.tabs, [{ server: 'sidecar', id: 'ses_busy', focus: true }]);
  assert.deepEqual(gui.linked, []);
  assert.equal(document.querySelector('[role="dialog"]'), null);

  await gui.command('browse').run();
  const line = prLine('ses_busy');
  jest.useFakeTimers();
  enter(line);
  jest.advanceTimersByTime(399);
  line.click();
  assert.equal(gui.tabs.length, 2);
  assert.deepEqual(gui.linked, []);

  await gui.command('browse').run();
  const rested = prLine('ses_busy');
  enter(rested);
  jest.advanceTimersByTime(400);
  rested.click();
  assert.deepEqual(
    gui.linked.map((link) => link.href),
    ['https://github.com/acme/widgets/pull/4930']
  );
  assert.equal(gui.tabs.length, 2);
  assert.ok(document.querySelector('[role="dialog"]'));
});

test('resting the pointer on a row selects and previews it, passing over one does not', async () => {
  const client = await openBrowser();
  const title = () => document.querySelector('.ss-preview-title')?.textContent;
  const previewed = () =>
    client.calls.filter((call) => call.name === 'message.list').map((call) => call.input.sessionID);
  await until(() => previewed().includes('ses_busy'), 'the first preview');
  jest.useFakeTimers();

  enter(row('ses_plain'));
  jest.advanceTimersByTime(200);
  leave(row('ses_plain'));
  jest.advanceTimersByTime(1000);
  enter(row('ses_plain'));
  jest.advanceTimersByTime(299);
  assert.equal(title(), 'Split the build');
  assert.equal(row('ses_plain').getAttribute('aria-selected'), 'false');

  jest.advanceTimersByTime(1);
  assert.equal(row('ses_plain').getAttribute('aria-selected'), 'true');
  assert.equal(title(), 'Read the logs');
  // The messages load once the selection settled, as after a key.
  jest.advanceTimersByTime(150);
  jest.useRealTimers();
  await until(() => previewed().includes('ses_plain'), 'the preview of the rested row');
});

test('restoring a session also keeps auto-archive from taking it again', async () => {
  const client = await openBrowser({
    'rpc.archive.exclude': () => ({}),
    'rpc.activity.keep': () => ({})
  });

  tab('archived').click();
  await until(() => row('ses_old')?.getAttribute('aria-selected') === 'true', 'the Archived view');
  press({ key: 'å', code: 'KeyS', altKey: true });

  await until(() => !listed().includes('ses_old'), 'the restored row to leave');
  // The server stamps the session's activity time before the restore moves `time.updated`.
  assert.deepEqual(
    client.calls
      .filter((call) => call.name === 'session.update' || call.name === 'rpc.activity.keep')
      .map((call) => [call.name, call.input]),
    [
      ['rpc.activity.keep', { sessionIDs: ['ses_old'] }],
      ['session.update', { sessionID: 'ses_old', archived: false }]
    ]
  );
  await until(
    () => client.calls.some((call) => call.name === 'rpc.archive.exclude'),
    'the exclusion'
  );
  assert.deepEqual(
    client.calls.filter((call) => call.name === 'rpc.archive.exclude').map((call) => call.input),
    [{ sessionIDs: ['ses_old'] }]
  );
});

test('without the server plugin, sessions still list, with a note', async () => {
  await openBrowser({
    'rpc.refs': () => Promise.reject(rpcUnavailable()),
    'rpc.refresh': () => Promise.reject(rpcUnavailable())
  });

  await until(
    () =>
      [...document.querySelectorAll('.ss-note')].some((note) =>
        note.textContent.includes('server plugin is not installed')
      ),
    'the note'
  );
  assert.deepEqual(listed(), ['ses_busy', 'ses_merged', 'ses_plain']);
  assert.equal(row('ses_busy').querySelector('.ss-ref'), null);
  // Archiving needs no server plugin; Done is its mark, so there is no Done button to fail.
  assert.ok(row('ses_busy').querySelector('[aria-label="Archive"]'));
  assert.equal(row('ses_busy').querySelector('[aria-label="Mark Done"]'), null);
});

/** The picker's row of a project, by its key on its server (`project:<id>`), or All. */
const option = (key) =>
  [...document.querySelectorAll('[data-option]')].find(
    (node) => node.dataset.option === key || node.dataset.option.endsWith(`\n${key}`)
  );
/** Opens the project picker from its trigger, if it is closed. */
const openPicker = () => {
  const trigger = document.querySelector('.ss-picker-trigger');
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
};
/** Picks a project, or All, through the picker. */
const pickProject = (key) => {
  openPicker();
  option(key).click();
};
const runningBadge = (key) => option(key)?.querySelector('.ss-picker-running')?.textContent;

test('a picked project shows at once from memory, then its whole list merges in', async () => {
  // An older session of the other project, past what the rail's list of every project holds.
  const older = { ...OTHER, id: 'ses_other_old', title: 'Older other work' };
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const client = await openBrowser(
    {
      'session.list': async ({ archived, project }) => {
        if (archived) return { data: project === undefined ? ARCHIVED : [] };
        if (project === 'other') return held.then(() => ({ data: [OTHER, older] }));
        return {
          data: [...SESSIONS, OTHER].filter(
            (item) => project === undefined || item.projectID === project
          )
        };
      }
    },
    { running: ['ses_other'] }
  );
  const filters = () =>
    client.calls
      .filter((call) => call.name === 'session.list')
      .map((call) => [call.input.archived, call.input.project, call.input.subpath]);

  // The routed session's project, with every worktree and subfolder: no subpath. `alt+p` opens
  // the picker; on macOS it types `π`, so the browser matches the key by its code.
  press({ key: 'π', code: 'KeyP', altKey: true });
  await until(() => option('project:other'), 'the other project');
  assert.deepEqual(listed(), ['ses_busy', 'ses_plain']);
  assert.equal(option('project:proj').getAttribute('aria-selected'), 'true');
  assert.ok(filters().some((item) => item.join() === [false, 'proj', undefined].join()));

  // Records every list loader drawn from the click on; the list must never fall back to it.
  const loaders = [];
  const observer = new MutationObserver(() => {
    if (document.querySelector('[role="listbox"] [role="progressbar"]')) loaders.push(true);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    pickProject('project:other');
    // On screen before the project's own list answers.
    await until(() => listed().join() === 'ses_other', 'the other project from memory');
    await until(
      () => filters().some((item) => item.join() === [false, 'other', undefined].join()),
      "the project's own list"
    );
    const kept = row('ses_other');
    release();
    await until(() => listed().join() === 'ses_other,ses_other_old', 'the whole project');
    // The row that stayed is the same element, not drawn again.
    assert.equal(row('ses_other'), kept);
    assert.deepEqual(loaders, []);
  } finally {
    observer.disconnect();
  }

  pickProject('all');
  await until(() => listed().length >= 3, 'every project');
  assert.deepEqual(listed().sort(), ['ses_busy', 'ses_other', 'ses_plain']);
  await until(
    () => filters().at(-1)?.join() === [true, undefined, undefined].join(),
    'the All list'
  );
  assert.deepEqual(filters().slice(-2), [
    [false, undefined, undefined],
    [true, undefined, undefined]
  ]);

  // A project visited a moment ago comes back from its cache, without a request.
  const asked = filters().length;
  pickProject('project:other');
  await until(() => listed().join() === 'ses_other,ses_other_old', 'the cached project');
  assert.equal(filters().length, asked);
});

test("the picker counts each project's running sessions", async () => {
  await openBrowser(undefined, { running: ['ses_other', 'ses_plain', 'ses_busy'] });

  openPicker();
  await until(() => runningBadge('project:other'), 'the counts');
  assert.equal(runningBadge('project:other'), '1');
  assert.equal(runningBadge('project:proj'), '2');
});

const MODEL = { providerID: 'acme', id: 'large' };
/** A session's exchange, oldest first: a prompt, then a reply that read a file and ran a test. */
const exchange = (id, prompt) => [
  { id: `${id}_u`, type: 'user', text: prompt, time: { created: NOW - HOUR } },
  {
    id: `${id}_a`,
    type: 'assistant',
    model: MODEL,
    time: { created: NOW - HOUR, completed: NOW - HOUR },
    tokens: { input: 12_000, output: 345, reasoning: 0, cache: { read: 0, write: 0 } },
    content: [
      { type: 'text', text: `Answer to ${prompt}` },
      {
        type: 'tool',
        id: 't1',
        name: 'read',
        time: { created: NOW - HOUR },
        state: { status: 'completed', input: { path: '/work/widgets/src/build.ts' } }
      },
      {
        type: 'tool',
        id: 't2',
        name: 'bash',
        time: { created: NOW - HOUR },
        state: { status: 'completed', input: { command: 'pnpm test\npnpm lint' } }
      }
    ]
  }
];
/**
 * `message.list` with the browser's Done lookup (`type: 'user'`) and the preview's page, which the
 * server answers newest first.
 */
const messages = (pages) => (input) =>
  input.type === 'user'
    ? { data: [{ time: { created: NOW - 2 * HOUR } }], cursor: {} }
    : Promise.resolve(pages(input.sessionID)).then((page) => ({
        data: [...page].reverse(),
        cursor: {}
      }));
const chat = () =>
  [...document.querySelectorAll('.ss-preview [data-chat]')].map((node) => [
    node.dataset.chat,
    node.textContent
  ]);

test('the preview shows the context usage and the latest messages, tools in one line', async () => {
  await openBrowser(
    { 'message.list': messages((id) => exchange(id, 'Split the build')) },
    { models: [{ ...MODEL, limit: { context: 100_000 } }] }
  );

  await until(() => chat().length > 0, 'the transcript');
  assert.deepEqual(chat(), [
    ['user', 'Split the build'],
    ['text', 'Answer to Split the build'],
    ['tool', 'Read src/build.ts'],
    ['tool', '$ pnpm test…']
  ]);
  // 12,000 input and 345 output tokens of a 100,000 token window.
  const context = [...document.querySelectorAll('.ss-context-item')].map(
    (node) => node.textContent
  );
  assert.deepEqual(context, ['12,345 tokens', '12% used', 'idle']);
});

test('moving the selection on never shows a slower answer for the row passed', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let answered = false;
  await openBrowser({
    'message.list': messages((id) =>
      id === 'ses_busy'
        ? gate.then(() => {
            answered = true;
            return exchange(id, 'Busy prompt');
          })
        : exchange(id, 'Plain prompt')
    )
  });

  press({ key: 'ArrowDown' });
  await until(() => chat()[0]?.[1] === 'Plain prompt', 'the second session in the preview');
  release();
  await until(() => answered, 'the first answer');
  // Its reply settles in the tasks queued before this one.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(chat()[0]?.[1], 'Plain prompt');
  assert.ok(!document.querySelector('.ss-preview').textContent.includes('Busy prompt'));
});

// A second machine the app is connected to: its session, in a project of its own, tracks a pull
// request of its own.
const WINDOWS_ID = 'http://192.168.1.20:4096';
const WIN = {
  ...session('ses_win', 'Port the installer', {
    created: NOW - 6 * HOUR,
    updated: NOW - 6 * HOUR
  }),
  projectID: 'winproj',
  location: { directory: 'C:\\Users\\me\\installer' }
};
const winView = sessionRefViewSchema.parse({
  links: [{ ref: pr(5100), source: 'agent', linkedAt: 1 }],
  branchRefs: [],
  states: { [key(pr(5100))]: state(pr(5100)) }
});

/** The Windows machine: another server than the app's own, with its sessions and the plugin. */
function windowsServer(handlers = {}) {
  const client = createClient({
    'session.get': () => WIN,
    'session.list': ({ archived }) => ({ data: archived ? [] : [WIN] }),
    'session.update': () => undefined,
    'message.list': () => ({ data: [], cursor: {} }),
    'rpc.done.facts': () => ({}),
    'rpc.refs': ({ sessionIDs }) => (sessionIDs.includes('ses_win') ? { ses_win: winView } : {}),
    'rpc.refresh': ({ sessionIDs }) => (sessionIDs.includes('ses_win') ? { ses_win: winView } : {}),
    'rpc.search': () => [],
    ...handlers
  });
  return {
    ...createServer({ id: WINDOWS_ID, client, builtin: false }),
    name: 'Windows',
    url: WINDOWS_ID,
    local: false
  };
}

/**
 * Starts the GUI on Home with both machines and opens the browser on every project. `options`
 * go to the fake window context (see `createContext` in harness.mjs).
 */
async function openOnBoth(windowsHandlers, options = {}) {
  const local = fixtureServer();
  const windows = windowsServer(windowsHandlers);
  gui = await startGui({ servers: [local, windows], ...options });
  await gui.command('browse').run();
  await until(() => row('ses_win') && row('ses_busy'), 'both machines');
  return { local, windows };
}

test('All lists every machine, and a remote row opens and archives on its own server', async () => {
  const { local, windows } = await openOnBoth();

  // The picker lists both machines' projects in one list by latest activity, after All and
  // before Add project, and marks only the remote one with its machine; the remote session row
  // names its machine and the local one does not, as the app's sidebar labels them.
  openPicker();
  await until(() => option('project:winproj'), 'the Windows project');
  assert.deepEqual(
    [...document.querySelectorAll('[data-option]')].map((node) => [
      node.dataset.option.split('\n').at(-1),
      node.querySelector('[data-machine-mark]')?.textContent
    ]),
    [
      ['all', undefined],
      ['project:proj', undefined],
      ['project:winproj', 'Windows'],
      ['project:other', undefined],
      ['add', undefined]
    ]
  );
  document.querySelector('.ss-picker-trigger').click();
  assert.equal(
    row('ses_win').querySelector('.ss-row-description').textContent,
    'installer · Windows'
  );
  assert.equal(row('ses_busy').querySelector('.ss-row-description').textContent, 'widgets');
  await until(() => row('ses_win').querySelector('.ss-ref'), 'the remote ref line');

  // ctrl+click opens in the background and keeps the browser open on that row.
  row('ses_win').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  assert.deepEqual(gui.tabs, [{ server: WINDOWS_ID, id: 'ses_win', focus: false }]);
  assert.equal(row('ses_win').getAttribute('aria-selected'), 'true');

  row('ses_win').querySelector('[aria-label="Archive"]').click();
  await until(() => !listed().includes('ses_win'), 'the archived row to leave');
  const updates = (server) =>
    server.client.calls.filter((call) => call.name === 'session.update').map((call) => call.input);
  assert.deepEqual(updates(windows), [{ sessionID: 'ses_win', archived: true }]);
  assert.deepEqual(updates(local), []);
});

test("the Projects view lists every machine's projects, and enter lists one in Active", async () => {
  const { windows } = await openOnBoth();

  tab('projects').click();
  await until(() => document.querySelector('[data-project$="project:winproj"]'), 'the projects');
  // One list, newest activity first, the remote project marked with its machine.
  assert.deepEqual(
    [...document.querySelectorAll('[data-project]')].map((node) => [
      node.dataset.project.split('\n').at(-1),
      node.querySelector('[data-machine-mark]')?.textContent
    ]),
    [
      ['project:proj', undefined],
      ['project:winproj', 'Windows'],
      ['project:other', undefined]
    ]
  );

  // The search matches the machine's name too.
  const input = search();
  input.value = 'windows';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await until(() => document.querySelectorAll('[data-project]').length === 1, 'the match');
  press({ key: 'Enter' });

  await until(() => tab('active').getAttribute('aria-selected') === 'true', 'the Active view');
  await until(() => listed().join() === 'ses_win', "the project's sessions");
  assert.equal(search().value, '');
  await until(
    () =>
      windows.client.calls.some(
        (call) => call.name === 'session.list' && call.input.project === 'winproj'
      ),
    "the project's own list"
  );
});

/** The picker's search field, while the picker is open. */
const pickerField = () => document.querySelector('.ss-project-search input');
/** The picker's rows, by their key on their server, `all`, `other` or `add`. */
const pickerRows = () =>
  [...document.querySelectorAll('.ss-project-search [data-option]')].map((node) =>
    node.dataset.option.split('\n').at(-1)
  );
/** Types `text` into the picker's field. */
const typeInPicker = (text) => {
  pickerField().value = text;
  pickerField().dispatchEvent(new Event('input', { bubbles: true }));
};
const pressInPicker = (init) =>
  pickerField().dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  );
/** Whether `server` was asked for the sessions of project `id`. */
const listedProject = (server, id) =>
  server.client.calls.some((call) => call.name === 'session.list' && call.input.project === id);

test('typing in the picker filters by name and by machine, and enter picks the first match', async () => {
  const { local, windows } = await openOnBoth();

  press({ key: 'π', code: 'KeyP', altKey: true });
  await until(() => pickerField(), 'the picker');
  assert.equal(document.activeElement, pickerField());

  // `/work/other` holds "oth" too; the widgets project holds it nowhere.
  typeInPicker('oth');
  assert.deepEqual(pickerRows(), ['project:other', 'add']);
  pressInPicker({ key: 'Enter' });
  await until(() => pickerField() === null, 'the picker to close');
  await until(() => listedProject(local, 'other'), "the other project's list");
  await until(() => listed().join() === 'ses_other', "the other project's sessions");

  // The Windows project is named "installer"; only its machine's name holds the query.
  press({ key: 'π', code: 'KeyP', altKey: true });
  await until(() => pickerField(), 'the picker again');
  typeInPicker('windows');
  assert.deepEqual(pickerRows(), ['project:winproj', 'add']);
  pressInPicker({ key: 'Enter' });
  await until(() => listedProject(windows, 'winproj'), "the Windows project's list");
  await until(() => listed().join() === 'ses_win', "the Windows project's sessions");
  assert.equal(listedProject(local, 'winproj'), false);
});

/** Starts the GUI on Home with one session in each of fifteen projects, and opens the browser. */
async function openOnManyProjects() {
  // Newest first: twelve recent ones, then three older ones out of name order.
  const names = [
    ...Array.from({ length: 12 }, (_, index) => `p${String(index + 1).padStart(2, '0')}`),
    'zeta',
    'alpha',
    'mid'
  ];
  const sessions = names.map((name, index) => ({
    ...session(`ses_${name}`, `Work in ${name}`, { created: NOW - (index + 1) * HOUR }),
    projectID: name,
    location: { directory: `/work/${name}` }
  }));
  const server = createServer({
    client: createClient({
      'session.get': ({ sessionID }) => sessions.find((item) => item.id === sessionID),
      'session.list': ({ archived, project }) => ({
        data: archived
          ? []
          : sessions.filter((item) => project === undefined || item.projectID === project)
      }),
      'message.list': () => ({ data: [], cursor: {} }),
      'rpc.done.facts': () => ({}),
      'rpc.refs': () => ({}),
      'rpc.refresh': () => ({}),
      'rpc.search': () => []
    })
  });
  gui = await startGui({ servers: [server] });
  await gui.command('browse').run();
  await until(() => row('ses_p01'), 'the first row');
  return { server, names };
}

test('without a query the picker lists the recent projects, then Other projects reveals the rest by name', async () => {
  const { names } = await openOnManyProjects();

  openPicker();
  await until(() => pickerRows().includes('other'), 'the Other projects row');
  assert.deepEqual(pickerRows(), [
    'all',
    ...names.slice(0, 12).map((name) => `project:${name}`),
    'other',
    'add'
  ]);
  assert.equal(option('other').querySelector('.ss-picker-count').textContent, '3');

  option('other').click();
  assert.deepEqual(pickerRows().slice(13), ['project:alpha', 'project:mid', 'project:zeta', 'add']);
  // The keys go on from the first of them.
  pressInPicker({ key: 'Enter' });
  await until(() => listed().join() === 'ses_alpha', "alpha's sessions");
});

test("Add project closes the browser and opens the app's folder picker on the machine", async () => {
  const { server } = await openOnManyProjects();

  openPicker();
  await until(() => option('add'), 'the Add project row');
  // `mod+o`, as in the app's own dialog.
  pressInPicker({ key: 'o', metaKey: true });
  assert.deepEqual(gui.projects, [{ server: server.id, title: 'Open project' }]);
  assert.ok(gui.dialogs.every((dialog) => !dialog.container.isConnected));
});

test("+ opens a new session with the search in the picked project's draft, on its machine", async () => {
  // `tab.new` is the app's own "New session" command (NEW_TAB_COMMAND in src/host/gui.ts).
  await openOnBoth(undefined, { commands: ['tab.new'] });
  const type = (text) => {
    search().value = text;
    search().dispatchEvent(new Event('input', { bubbles: true }));
  };
  const closed = () => gui.dialogs.every((dialog) => !dialog.container.isConnected);

  pickProject('project:winproj');
  await until(() => listed().join() === 'ses_win', "the Windows project's sessions");
  type('fix the cache');
  document.querySelector('[aria-label="New session from the search"]').click();
  assert.deepEqual(gui.drafts, [
    { server: WINDOWS_ID, directory: 'C:\\Users\\me\\installer', prompt: 'fix the cache' }
  ]);
  assert.deepEqual(gui.ran, []);
  assert.ok(closed());

  // On Home with All only the app knows where its next session goes: its own command opens the
  // draft, which no plugin API can type into, so the search waits on the clipboard.
  await gui.command('browse').run();
  await until(() => row('ses_busy'), 'the browser again');
  type('fix the cache');
  // `alt+n` is a dead key on macOS, so the browser matches it by its code.
  press({ key: 'Dead', code: 'KeyN', altKey: true });
  assert.deepEqual(gui.ran, ['tab.new']);
  assert.equal(gui.drafts.length, 1);
  assert.ok(closed());
  await until(() => gui.copied.length > 0, 'the copied search');
  assert.deepEqual(gui.copied, ['fix the cache']);
  await until(
    () => gui.toasts.at(-1)?.title === 'Search copied. Paste it in the new session.',
    'the paste hint'
  );
});

test('a machine without the server plugin lists its sessions bare, the others keep theirs', async () => {
  await openOnBoth({
    'rpc.refs': () => Promise.reject(rpcUnavailable()),
    'rpc.refresh': () => Promise.reject(rpcUnavailable()),
    'rpc.done.facts': () => Promise.reject(rpcUnavailable()),
    'rpc.search': () => Promise.reject(rpcUnavailable())
  });

  const note = await until(
    () => document.querySelector('[data-note="plugin-missing"]'),
    'the missing plugin note'
  );
  assert.ok(note.textContent.includes('not installed on Windows'));
  assert.equal(document.querySelectorAll('[data-note="plugin-missing"]').length, 1);
  await until(() => row('ses_busy').querySelector('.ss-ref'), 'the local ref lines');
  await until(() => count('done') === '1', 'the local Done session');
  assert.equal(row('ses_win').querySelector('.ss-ref'), null);
  // Done is the server plugin's mark, so only the local row offers it.
  assert.ok(row('ses_busy').querySelector('[aria-label="Mark Done"]'));
  assert.equal(row('ses_win').querySelector('[aria-label="Mark Done"]'), null);
});
