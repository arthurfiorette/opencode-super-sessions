import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createApp, failure, LOCAL, until } from './harness.mjs';

// The window's pins live in the plugin's store for the app, and auto-archive and cleanup skip
// the sessions they hold, so a pin may leave the store only on the user's word or its server's
// word that the session is gone.

let app;
afterEach(() => app?.dispose());

/** The server's copy of a session, as `GET /api/session/:id` answers it. */
const info = (id, time = {}) => ({
  id,
  title: `Title ${id}`,
  projectID: 'prj',
  location: { directory: '/work' },
  time: { created: 1, updated: 1, ...time }
});

/** The stored pins' session ids, in pin order. */
const stored = () => (app.stored('pins')?.pins ?? []).map((pin) => pin.sessionID);

test('pin.toggle pins the routed session at the end, and unpins it', () => {
  app = createApp({
    sessions: [{ id: 'ses_a', directory: '/work', title: 'A' }],
    routed: 'ses_a',
    stores: { pins: { pins: [{ server: LOCAL, sessionID: 'ses_z' }] } },
    http: { 'GET /api/session/:id': (request) => ({ data: info(request.params.id) }) }
  }).start();

  app.run('pin.toggle');
  assert.deepEqual(app.stored('pins').pins, [
    { server: LOCAL, sessionID: 'ses_z' },
    { server: LOCAL, sessionID: 'ses_a' }
  ]);
  app.run('pin.toggle');
  assert.deepEqual(stored(), ['ses_z']);
});

test('a gone pin leaves the store, an archived one stays without a slot, and the slots open their pins', async () => {
  const answers = {
    ses_gone: () => {
      throw failure('SessionNotFoundError', 'Session not found', { sessionID: 'ses_gone' }, 404);
    },
    ses_down: () => {
      throw failure('UnknownError', 'Bad gateway', undefined, 502);
    },
    ses_old: () => ({ data: info('ses_old', { archived: 5 }) }),
    ses_one: () => ({ data: info('ses_one') }),
    ses_two: () => ({ data: info('ses_two') })
  };
  const order = ['ses_gone', 'ses_one', 'ses_down', 'ses_old', 'ses_two'];
  app = createApp({
    stores: { pins: { pins: order.map((sessionID) => ({ server: LOCAL, sessionID })) } },
    http: { 'GET /api/session/:id': (request) => answers[request.params.id]() }
  }).start();

  await until(() => !stored().includes('ses_gone'), 'the gone pin to leave the store');
  await until(() => app.run('pin.open.2') !== false, 'the second slot');
  // A failure other than "not found" keeps the pin, and so does archiving.
  assert.deepEqual(stored(), ['ses_one', 'ses_down', 'ses_old', 'ses_two']);
  assert.deepEqual(app.opened.at(-1), { server: LOCAL, sessionId: 'ses_two', focus: true });

  app.run('pin.open.1');
  assert.deepEqual(app.opened.at(-1), { server: LOCAL, sessionId: 'ses_one', focus: true });
  // An empty slot declines its key, with a literal false, and opens nothing.
  const opened = app.opened.length;
  assert.equal(app.run('pin.open.3'), false);
  assert.equal(app.opened.length, opened);
});
