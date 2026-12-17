import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session, startWindow, unavailable } from './harness.mjs';

// Pins open with `alt+1` to `alt+9`, and every connected server learns the window's pins and open
// tabs, so auto-archive skips pinned sessions and cleanup keeps open ones.

test('pin.toggle pins the routed session and pin.open.N opens it', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a'), session('ses_b')],
    routed: 'ses_a'
  });

  // An empty slot declines the key with a literal false, so it reaches the focused field.
  assert.equal(gui.runCommand('pin.open.1'), false);
  assert.deepEqual(gui.opened, []);

  gui.runCommand('pin.toggle');
  gui.route('ses_b');
  gui.runCommand('pin.toggle');
  assert.deepEqual(gui.stores.get('pins').value, [
    { server: 'local', sessionId: 'ses_a' },
    { server: 'local', sessionId: 'ses_b' }
  ]);

  assert.equal(gui.runCommand('pin.open.2'), undefined);
  assert.deepEqual(gui.opened, [{ server: 'local', sessionId: 'ses_b', focus: true }]);
  assert.equal(gui.runCommand('pin.open.3'), false);

  // Toggling again unpins, and the next pin moves up a slot.
  gui.route('ses_a');
  gui.runCommand('pin.toggle');
  gui.runCommand('pin.open.1');
  assert.deepEqual(gui.opened.at(-1), { server: 'local', sessionId: 'ses_b', focus: true });
  assert.equal(gui.runCommand('pin.open.2'), false);
});

test('the window reports its pins and open tabs, and again after they change', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a'), session('ses_b')],
    routed: 'ses_a',
    tabs: [
      {
        id: 't1',
        kind: 'session',
        title: 'A',
        server: 'local',
        directory: '/work/repo',
        sessionId: 'ses_a',
        active: true
      },
      {
        id: 't2',
        kind: 'draft',
        title: 'New',
        server: 'local',
        directory: '/work/repo',
        active: false
      }
    ],
    rpc: { presence: () => ({}) }
  });
  // A burst of changes reports once, a second after the last.
  assert.equal(gui.callsOf('presence').length, 0);
  await gui.advance(1);
  const first = gui.callsOf('presence');
  assert.equal(first.length, 1);
  assert.deepEqual(first[0].input, { clientID: 'desktop-r4nd0m', pinned: [], open: ['ses_a'] });
  // Presence is per server, so it names no directory.
  assert.equal(first[0].place.server, 'local');
  assert.equal(first[0].place.directory, undefined);

  // A pin alone is reported too: auto-archive skips pinned sessions.
  gui.runCommand('pin.toggle');
  await gui.advance(1);
  assert.deepEqual(gui.callsOf('presence').at(-1).input, {
    clientID: 'desktop-r4nd0m',
    pinned: ['ses_a'],
    open: ['ses_a']
  });

  gui.setTabs([
    {
      id: 't1',
      kind: 'session',
      title: 'A',
      server: 'local',
      directory: '/work/repo',
      sessionId: 'ses_a',
      active: false
    },
    {
      id: 't3',
      kind: 'session',
      title: 'B',
      server: 'local',
      directory: '/work/repo',
      sessionId: 'ses_b',
      active: true
    }
  ]);
  await gui.advance(1);
  assert.deepEqual(gui.callsOf('presence').at(-1).input, {
    clientID: 'desktop-r4nd0m',
    pinned: ['ses_a'],
    open: ['ses_a', 'ses_b']
  });

  // The heartbeat reports again before the server's entry expires.
  const count = gui.callsOf('presence').length;
  await gui.advance(5 * 60);
  assert.ok(gui.callsOf('presence').length > count);
  assert.deepEqual(gui.errors, []);
});

test('a server without the server plugin stops getting presence reports', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    tabs: [
      {
        id: 't1',
        kind: 'session',
        title: 'A',
        server: 'local',
        directory: '/',
        sessionId: 'ses_a',
        active: true
      }
    ],
    rpc: {
      presence: () => {
        throw unavailable();
      }
    }
  });
  await gui.advance(1);
  assert.equal(gui.callsOf('presence').length, 1);
  await gui.advance(10 * 60);
  assert.equal(gui.callsOf('presence').length, 1);
  assert.deepEqual(gui.errors, []);
});

test('a server plugin without presence fails quietly', async () => {
  // No handler: the host answers `rpc.method_not_found`.
  const gui = await startWindow({
    sessions: [session('ses_a')],
    tabs: [
      {
        id: 't1',
        kind: 'session',
        title: 'A',
        server: 'local',
        directory: '/',
        sessionId: 'ses_a',
        active: true
      }
    ]
  });
  await gui.advance(1);
  assert.equal(gui.callsOf('presence').length, 1);
  assert.deepEqual(gui.errors, []);
});

test('a disposed window stops reporting', async () => {
  const gui = await startWindow({ rpc: { presence: () => ({}) } });
  gui.dispose();
  await gui.advance(10 * 60);
  assert.equal(gui.callsOf('presence').length, 0);
});
