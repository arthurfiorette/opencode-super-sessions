import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergedView, openView } from './fixtures.mjs';
import {
  byKey,
  find,
  RpcError,
  session,
  sessionInfo,
  sessionServer,
  startWindow,
  texts,
  unavailable
} from './harness.mjs';

// The session browser dialog: opened with its command, listing every server's sessions grouped as
// the TUI's browser does, searched, moved through with the keys, and archiving, restoring and
// marking Done through the server's HTTP routes and the server plugin.

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

/** A session listed with its activity at `at`. */
function listed(id, at, fields = {}) {
  const { time, ...rest } = fields;
  return sessionInfo(id, { ...rest, time: { created: at, updated: at, ...time } });
}

/** The session rows the open browser draws, by title, in order. */
function rowTitles(gui) {
  const list = byKey(gui.renderDialog(), 'list');
  if (list === undefined) return [];
  return list.children.filter((row) => row.props.role === 'button').map((row) => texts(row)[0]);
}

/** The group headers and row titles the open browser draws, in order. */
function lines(gui) {
  const list = byKey(gui.renderDialog(), 'list');
  if (list === undefined) return [];
  return list.children.map((row) => texts(row)[0]);
}

/** The row of a session, as the list draws it. */
function rowOf(gui, id) {
  return byKey(byKey(gui.renderDialog(), 'list'), id);
}

/** Starts a window whose local server lists `infos`, with the server plugin answering `rpc`. */
async function startBrowser(options = {}) {
  const infos = options.infos ?? {
    local: [
      listed('ses_a', NOW, { title: 'Alpha work' }),
      listed('ses_b', NOW, { title: 'Busy work' }),
      listed('ses_c', NOW - 3 * DAY, { title: 'Old work' }),
      listed('ses_d', NOW - DAY, { title: 'Archived work', time: { archived: NOW - DAY } })
    ]
  };
  const gui = await startWindow({
    sessions: options.sessions ?? [session('ses_b', { busy: true }), session('ses_c')],
    routed: options.routed,
    tabs: options.tabs,
    servers: options.servers,
    options: options.options,
    now: NOW,
    http: sessionServer(infos, options.messages),
    rpc: {
      refs: () => ({}),
      refresh: () => ({}),
      'done.facts': () => ({}),
      search: () => [],
      'activity.keep': () => ({}),
      'archive.exclude': () => ({}),
      'done.set': () => ({}),
      ...options.rpc
    }
  });
  return { gui, infos };
}

/** Opens the browser and lets its lists load. */
async function browse(gui) {
  gui.runCommand('browse');
  await gui.advance(1);
}

test('browse opens the dialog on every project, grouped with pins first, then running, then by day', async () => {
  const { gui } = await startBrowser({ routed: 'ses_c' });
  // Pin the routed session, which lists first under Pinned in the Active view.
  gui.runCommand('pin.toggle');
  // On Home, with no session open, the browser lists every project.
  gui.route(undefined);
  await browse(gui);

  assert.equal(gui.openDialog(), 'browser');
  const headers = lines(gui);
  assert.deepEqual(headers.slice(0, 5), ['Pinned', 'Old work', 'Running', 'Busy work', 'Today']);
  assert.equal(headers[5], 'Alpha work');
  // The tabs count each view's rows.
  const tabs = texts(byKey(gui.renderDialog(), 'tabs'));
  assert.deepEqual(tabs, ['Active', '3', 'Done', '0', 'Archived', '1', 'Pull requests', '0']);
  // One list per archived state, of root sessions, from the server's HTTP route.
  const lists = gui.requests.filter((r) => r.path.startsWith('/api/session?'));
  assert.ok(
    lists.some((r) => r.path.includes('archived=false') && r.path.includes('parentID=null'))
  );
  assert.ok(lists.some((r) => r.path.includes('archived=true')));
  // Pressing the keys again leaves the open browser as it is.
  gui.runCommand('browse');
  assert.equal(gui.openDialog(), 'browser');
  assert.deepEqual(gui.errors, []);
});

test("the browser opens on the open session's project unless the user picked all", async () => {
  const infos = {
    local: [
      listed('ses_a', NOW, { title: 'Here' }),
      listed('ses_x', NOW, { title: 'Elsewhere', projectID: 'prj_other' })
    ]
  };
  const { gui } = await startBrowser({ infos, sessions: [session('ses_a')], routed: 'ses_a' });
  await browse(gui);
  assert.deepEqual(rowTitles(gui), ['Here']);
  assert.ok(gui.requests.some((r) => r.path.includes('project=prj_app')));

  // alt+p switches to every project, and the next open remembers it.
  gui.runCommand('browser.scope');
  await gui.advance(1);
  assert.deepEqual(rowTitles(gui).sort(), ['Elsewhere', 'Here']);
  assert.deepEqual(gui.stores.get('browser').value, { pick: 'all' });
  gui.dismissDialog();
  await browse(gui);
  assert.equal(rowTitles(gui).length, 2);
  assert.deepEqual(gui.errors, []);
});

test("the search filters at once, then merges the server plugin's hits", async () => {
  const { gui } = await startBrowser({
    rpc: { search: () => [{ sessionID: 'ses_c', match: 'body', score: 1 }] }
  });
  await browse(gui);
  const [editor] = gui.editors;
  editor.type('alpha');
  assert.deepEqual(rowTitles(gui), ['Alpha work']);
  // The server is asked once the typing settles, for the same scope and view.
  assert.equal(gui.callsOf('search').length, 0);
  await gui.advance(0.2);
  const [call] = gui.callsOf('search');
  assert.deepEqual(call.input, {
    query: 'alpha',
    archived: false,
    scope: { type: 'all' },
    limit: 100
  });
  assert.deepEqual(rowTitles(gui), ['Alpha work', 'Old work']);
  assert.ok(lines(gui).includes('In messages'));

  // esc clears the search first, then closes the browser.
  editor.press('Escape');
  assert.equal(editor.Text(), '');
  assert.equal(rowTitles(gui).length, 3);
  editor.press('Escape');
  assert.equal(gui.openDialog(), undefined);
  assert.deepEqual(gui.errors, []);
});

test('up and down move the selection, enter opens it and mod+enter opens it in the background', async () => {
  const { gui } = await startBrowser();
  await browse(gui);
  const [editor] = gui.editors;
  // The first row is selected.
  assert.equal(rowOf(gui, 'ses_b').props.selected, true);
  editor.press('ArrowDown');
  assert.equal(rowOf(gui, 'ses_a').props.selected, true);
  assert.equal(rowOf(gui, 'ses_b').props.selected, false);
  editor.press('ArrowDown');
  editor.press('ArrowDown');
  // Clamped to the list.
  assert.equal(rowOf(gui, 'ses_c').props.selected, true);
  editor.press('ArrowUp');
  assert.equal(rowOf(gui, 'ses_a').props.selected, true);

  // The list's own keys, while the focus is on it.
  const frame = byKey(gui.renderDialog(), 'browser');
  frame.props.onKey({ keyName: 'ArrowUp' });
  assert.equal(rowOf(gui, 'ses_b').props.selected, true);

  gui.runCommand('browser.background');
  assert.deepEqual(gui.opened, [{ server: 'local', sessionId: 'ses_b', focus: false }]);
  assert.equal(gui.openDialog(), 'browser');

  const field = byKey(gui.renderDialog(), 'search-field');
  field.props.onSubmit({ text: '' });
  assert.deepEqual(gui.opened.at(-1), { server: 'local', sessionId: 'ses_b', focus: true });
  assert.equal(gui.openDialog(), undefined);
  // Its keys are off once it closed.
  assert.equal(gui.runCommand('browser.pin'), 'disabled');
  assert.deepEqual(gui.errors, []);
});

test('tab and a click on a tab switch views, and a click on a row opens its session', async () => {
  const { gui } = await startBrowser();
  await browse(gui);
  gui.runCommand('browser.next');
  assert.deepEqual(rowTitles(gui), []);
  assert.ok(texts(gui.renderDialog()).includes('No Done sessions'));
  gui.runCommand('browser.next');
  assert.deepEqual(rowTitles(gui), ['Archived work']);
  gui.runCommand('browser.previous');
  gui.runCommand('browser.previous');
  assert.equal(rowTitles(gui).length, 3);
  byKey(gui.renderDialog(), 'tab-archived').props.onPress({});
  assert.deepEqual(rowTitles(gui), ['Archived work']);
  rowOf(gui, 'ses_d').props.onPress({});
  assert.deepEqual(gui.opened, [{ server: 'local', sessionId: 'ses_d', focus: true }]);
  assert.deepEqual(gui.errors, []);
});

test("archiving keeps the date, archives over HTTP and closes the session's tab", async () => {
  const tab = (id, sessionId) => ({
    id,
    kind: 'session',
    title: sessionId,
    server: 'local',
    directory: '/work/repo',
    sessionId,
    active: false
  });
  const { gui, infos } = await startBrowser({
    routed: 'ses_a',
    sessions: [session('ses_a')],
    tabs: [tab('t1', 'ses_a'), tab('t2', 'ses_c')]
  });
  await browse(gui);
  const [editor] = gui.editors;
  editor.press('ArrowDown');
  editor.press('ArrowDown');
  assert.equal(rowOf(gui, 'ses_c').props.selected, true);
  gui.runCommand('browser.archive');
  await gui.settle();

  // The server plugin stamps the activity time on the session's Location first.
  const [keep] = gui.callsOf('activity.keep');
  assert.deepEqual(keep.input, { sessionIDs: ['ses_c'] });
  assert.equal(keep.place.server, 'local');
  assert.equal(keep.place.directory, '/work/repo');
  const patch = gui.requests.find((r) => r.method === 'PATCH');
  assert.deepEqual(patch, {
    method: 'PATCH',
    path: '/api/session/ses_c',
    body: { archived: true },
    place: { server: 'local' }
  });
  assert.equal(infos.local[2].time.archived, NOW);
  assert.deepEqual(gui.closedTabs, ['t2']);
  // The row leaves Active, and the row that took its place is selected.
  assert.deepEqual(rowTitles(gui), ['Alpha work', 'Busy work']);
  assert.equal(rowOf(gui, 'ses_b').props.selected, true);

  // Restoring from Archived keeps auto-archive from taking it again.
  gui.runCommand('browser.next');
  gui.runCommand('browser.next');
  assert.deepEqual(rowTitles(gui), ['Archived work', 'Old work']);
  byKey(rowOf(gui, 'ses_c'), 'archive').props.onPress({});
  await gui.settle();
  assert.deepEqual(gui.requests.filter((r) => r.method === 'PATCH').at(-1).body, {
    archived: false
  });
  assert.deepEqual(gui.callsOf('archive.exclude').at(-1).input, { sessionIDs: ['ses_c'] });
  assert.deepEqual(rowTitles(gui), ['Archived work']);
  assert.deepEqual(gui.errors, []);
});

test('closeTabOnArchive off leaves the tab open, and a failed archive says so', async () => {
  const { gui } = await startBrowser({
    options: { closeTabOnArchive: false },
    tabs: [
      {
        id: 't1',
        kind: 'session',
        title: 'B',
        server: 'local',
        directory: '/work/repo',
        sessionId: 'ses_b',
        active: true
      }
    ]
  });
  await browse(gui);
  gui.runCommand('browser.archive');
  await gui.settle();
  assert.deepEqual(gui.closedTabs, []);
  assert.deepEqual(rowTitles(gui), ['Alpha work', 'Old work']);

  // A server that refuses the update leaves the row where it was.
  const { gui: failing } = await startBrowser({ infos: { local: [listed('ses_z', NOW)] } });
  await browse(failing);
  const http = failing.ctx.GetService('Server');
  const request = http.RequestAsync;
  http.RequestAsync = async (method, path, body, place) =>
    method === 'PATCH' ? { ok: false, status: 404, json: {} } : request(method, path, body, place);
  failing.runCommand('browser.archive');
  await failing.settle();
  assert.deepEqual(failing.toasts, [{ kind: 'error', text: 'Could not archive the session.' }]);
  assert.deepEqual(rowTitles(failing), ['Session ses_z']);
  assert.deepEqual(failing.errors, []);
});

test('a session whose pull requests merged lists under Done, with its refs, and alt+q unmarks it', async () => {
  let marked;
  const { gui } = await startBrowser({
    rpc: {
      refs: ({ sessionIDs }) =>
        Object.fromEntries(
          sessionIDs.flatMap((id) =>
            id === 'ses_a' ? [[id, mergedView()]] : id === 'ses_c' ? [[id, openView()]] : []
          )
        ),
      refresh: ({ sessionIDs }) =>
        Object.fromEntries(
          sessionIDs.flatMap((id) =>
            id === 'ses_a' && marked !== undefined ? [[id, { ...mergedView(), done: marked }]] : []
          )
        ),
      'done.facts': ({ sessionIDs }) =>
        Object.fromEntries(sessionIDs.map((id) => [id, { pending: false }])),
      'done.set': (input) => {
        marked = input.done;
        return {};
      }
    }
  });
  await browse(gui);
  // Done sessions leave Active; an open pull request's row shows its refs.
  assert.deepEqual(rowTitles(gui), ['Busy work', 'Old work']);
  assert.ok(texts(rowOf(gui, 'ses_c')).includes('#42'));
  gui.runCommand('browser.next');
  assert.deepEqual(rowTitles(gui), ['Alpha work']);
  assert.ok(texts(rowOf(gui, 'ses_a')).includes('#11010'));
  // The Pull requests view lists each pull request a session tracks.
  gui.runCommand('browser.next');
  gui.runCommand('browser.next');
  assert.equal(texts(byKey(gui.renderDialog(), 'tabs')).at(-1), '4');

  gui.runCommand('browser.previous');
  gui.runCommand('browser.previous');
  gui.runCommand('browser.done');
  await gui.settle();
  assert.deepEqual(gui.callsOf('done.set')[0].input, { sessionID: 'ses_a', done: false });
  assert.deepEqual(rowTitles(gui), []);
  assert.deepEqual(gui.errors, []);
});

test("alt+g opens the selected session's pull request, and the preview shows its work and messages", async () => {
  const messages = {
    ses_c: [
      {
        id: 'msg_2',
        type: 'assistant',
        content: [{ type: 'text', text: 'Fixed the redirect.' }],
        time: { created: NOW }
      },
      { id: 'msg_1', type: 'user', text: 'Fix the login', time: { created: NOW - 1000 } }
    ]
  };
  const { gui } = await startBrowser({
    infos: { local: [listed('ses_c', NOW, { title: 'Login fix', cost: 1.5 })] },
    messages,
    rpc: { refs: () => ({ ses_c: openView() }) }
  });
  await browse(gui);
  gui.runCommand('browser.web');
  assert.deepEqual(gui.external, ['https://github.com/acme/app/pull/42']);

  // The preview follows the selection once it settles, as the app draws it.
  assert.ok(texts(byKey(gui.renderDialog(), 'preview')).includes('Loading messages…'));
  await gui.advance(1);
  const preview = byKey(gui.renderDialog(), 'preview');
  const words = texts(preview);
  assert.ok(words.includes('$1.50 spent'));
  assert.ok(words.includes('Fix the login'));
  assert.ok(
    find(preview, (n) => n.type === 'markdown' && n.props.source === 'Fixed the redirect.')
  );
  assert.ok(byKey(preview, 'work'), 'the Work list');
  assert.ok(gui.requests.some((r) => r.path === '/api/session/ses_c/message?limit=12&order=desc'));
  assert.deepEqual(gui.errors, []);
});

test('without the server plugin the browser lists sessions, archives them and offers no Done', async () => {
  const missing = () => {
    throw unavailable();
  };
  const { gui } = await startBrowser({
    rpc: {
      refs: missing,
      refresh: missing,
      'done.facts': missing,
      search: missing,
      'activity.keep': missing,
      'archive.exclude': missing
    }
  });
  await browse(gui);
  assert.equal(rowTitles(gui).length, 3);
  assert.ok(byKey(gui.renderDialog(), 'plugin-missing'));
  assert.equal(byKey(rowOf(gui, 'ses_a'), 'done'), undefined);
  assert.equal(byKey(gui.renderDialog(), 'hint-done'), undefined);
  // No refs, so no pull request to open.
  gui.runCommand('browser.web');
  assert.deepEqual(gui.external, []);

  // The search falls back to the server's title search.
  gui.editors[0].type('busy');
  await gui.advance(0.2);
  assert.deepEqual(rowTitles(gui), ['Busy work']);
  gui.editors[0].type('');

  const keeps = gui.callsOf('activity.keep').length;
  gui.runCommand('browser.archive');
  await gui.settle();
  assert.equal(gui.callsOf('activity.keep').length, keeps);
  assert.ok(gui.requests.some((r) => r.method === 'PATCH'));
  assert.deepEqual(gui.errors, []);
});

test('every connected server lists in All, each row on its own machine', async () => {
  const servers = [
    { key: 'local', name: 'Local', state: 'ready', isLocal: true, current: true },
    { key: 'ssh:box', name: 'Box', state: 'ready', isLocal: false, current: false },
    { key: 'ssh:off', name: 'Offline', state: 'stopped', isLocal: false, current: false }
  ];
  const { gui } = await startBrowser({
    servers,
    sessions: [],
    infos: {
      local: [listed('ses_a', NOW, { title: 'Local work' })],
      'ssh:box': [listed('ses_r', NOW, { title: 'Remote work' })]
    },
    rpc: {
      refs: (_input, place) => {
        if (place.server === 'ssh:box') throw unavailable();
        return {};
      }
    }
  });
  await browse(gui);
  assert.deepEqual(rowTitles(gui).sort(), ['Local work', 'Remote work']);
  // The other machine's name follows the project on its rows.
  assert.ok(texts(rowOf(gui, 'ses_r')).includes('repo · Box'));
  assert.ok(texts(rowOf(gui, 'ses_a')).includes('repo'));
  const dialog = gui.renderDialog();
  assert.ok(texts(byKey(dialog, 'plugin-missing'))[0].includes('Box'));
  assert.ok(byKey(dialog, 'offline-ssh:off'));

  // A remote session opens and archives on its own machine.
  const remote = rowOf(gui, 'ses_r');
  byKey(remote, 'archive').props.onPress({});
  await gui.settle();
  assert.deepEqual(gui.requests.find((r) => r.method === 'PATCH').place, { server: 'ssh:box' });
  assert.deepEqual(gui.errors, []);
});

test('a session event reloads the lists while the browser shows', async () => {
  const { gui, infos } = await startBrowser();
  await browse(gui);
  infos.local.push(listed('ses_new', NOW, { title: 'New work' }));
  gui.emit({ type: 'session.created', data: { sessionID: 'ses_new' } });
  await gui.advance(1);
  assert.ok(rowTitles(gui).includes('New work'));
  assert.deepEqual(gui.errors, []);
});

test('a failed Done mark says so', async () => {
  const { gui } = await startBrowser({
    rpc: {
      'done.set': () => {
        throw new RpcError('done.failed', undefined, 500);
      }
    }
  });
  await browse(gui);
  gui.runCommand('browser.done');
  await gui.settle();
  assert.deepEqual(gui.toasts, [{ kind: 'error', text: 'Could not mark the session Done.' }]);
  assert.deepEqual(gui.errors, []);
});
