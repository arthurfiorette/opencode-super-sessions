import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createApp, LOCAL, rpcUnavailable, settle } from './harness.mjs';

// Auto-archive and worktree cleanup skip sessions a client reports as open or pinned, and
// removal has no undo, so each server must hear of the window's tabs and pins on it, and only
// of those, each server knowing only its own session ids.

const REMOTE = 'remote';

let app;
afterEach(() => app?.dispose());

test('each server gets its open tabs and its pins once a burst settles, and again after a change', async () => {
  const reports = [];
  app = createApp({
    fakeTimers: true,
    servers: [
      { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true },
      { key: REMOTE, name: 'Remote', state: 'ready', isLocal: false }
    ],
    sessions: [
      { id: 'ses_a', directory: '/work/a', title: 'A' },
      { id: 'ses_b', directory: '/work/b', title: 'B' },
      { id: 'ses_x', directory: '/srv/x', title: 'X', serverId: REMOTE }
    ],
    tabs: ['ses_a'],
    stores: {
      pins: {
        pins: [
          { server: LOCAL, sessionID: 'ses_b' },
          { server: REMOTE, sessionID: 'ses_x' },
          { server: LOCAL, sessionID: 'ses_a' }
        ]
      }
    },
    http: { 'GET /api/session/:id': () => ({ data: {} }) },
    rpc: {
      presence: (input, request) => {
        reports.push({ server: request.server, ...input });
      }
    }
  }).start();
  /** The latest report each server got. */
  const latest = () =>
    Object.fromEntries(reports.map(({ server, open, pinned }) => [server, { open, pinned }]));

  app.openTab('ses_x', REMOTE);
  app.advance(999);
  await settle();
  assert.deepEqual(reports, [], 'nothing before the burst settled');

  app.advance(1);
  await settle(20);
  assert.deepEqual(latest(), {
    [LOCAL]: { open: ['ses_a'], pinned: ['ses_b', 'ses_a'] },
    [REMOTE]: { open: ['ses_x'], pinned: ['ses_x'] }
  });

  reports.length = 0;
  app.openTab('ses_b');
  app.services.Store.Value('pins', {}).Set({ pins: [{ server: LOCAL, sessionID: 'ses_a' }] });
  app.advance(1000);
  await settle(20);
  assert.deepEqual(latest(), {
    [LOCAL]: { open: ['ses_a', 'ses_b'], pinned: ['ses_a'] },
    [REMOTE]: { open: ['ses_x'], pinned: [] }
  });
  // One window, one client id, across its reports and servers.
  assert.equal(new Set(reports.map((report) => report.clientID)).size, 1);
});

test('a server without the server half is not asked again', async () => {
  const asked = [];
  app = createApp({
    fakeTimers: true,
    servers: [
      { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true },
      { key: REMOTE, name: 'Remote', state: 'ready', isLocal: false }
    ],
    sessions: [{ id: 'ses_a', directory: '/work/a', title: 'A' }],
    rpc: {
      presence: (_input, request) => {
        asked.push(request.server);
        if (request.server === REMOTE) throw rpcUnavailable();
      }
    }
  }).start();

  app.advance(1000);
  await settle(20);
  assert.deepEqual(asked.toSorted(), [LOCAL, REMOTE]);

  asked.length = 0;
  app.openTab('ses_a');
  app.advance(1000);
  await settle(20);
  assert.deepEqual(asked, [LOCAL]);
});
