import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergedView, openDetails, openView } from './fixtures.mjs';
import { byKey, RpcError, session, startWindow, texts, unavailable } from './harness.mjs';

// The side tab: the routed session's Work section from the server plugin's `refs`, then the
// window's pins and the sessions that need the user.

const SESSION = 'ses_d7fe02a01ffey6bvZD41MfkRev';

test('the Work section lists the pull requests the server answers for the routed session', async () => {
  const gui = await startWindow({
    sessions: [session(SESSION, { directory: '/work/app' })],
    routed: SESSION,
    rpc: { refs: () => ({ [SESSION]: mergedView() }), refresh: () => ({ [SESSION]: mergedView() }) }
  });

  // The first render starts the read and shows a loader.
  assert.ok(byKey(gui.renderPanel(), 'work-loading'));
  await gui.settle();

  const refs = gui.callsOf('refs');
  assert.equal(refs.length, 1);
  assert.deepEqual(refs[0].input, { sessionIDs: [SESSION] });
  assert.equal(refs[0].rpcId, 'opencode-super-sessions');
  assert.equal(refs[0].place.server, 'local');
  assert.equal(refs[0].place.directory, '/work/app');

  const words = texts(gui.renderPanel());
  assert.ok(words.includes('Work'));
  assert.ok(words.includes(' · 3 PRs'));
  for (const number of ['#11010', '#11011', '#11012']) assert.ok(words.includes(number), number);
  assert.ok(words.includes('Warn before reloading with unsaved edits'));
  assert.deepEqual(gui.errors, []);
});

test('an open pull request lists its failed checks, the issue it closes and the mentions', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: {
      refs: () => ({ ses_a: openView() }),
      refresh: () => ({ ses_a: openView() }),
      'pull.details': openDetails
    }
  });
  gui.renderPanel();
  await gui.settle();
  // The checks load once the list showed the pull request.
  gui.renderPanel();
  await gui.settle();
  assert.equal(gui.callsOf('pull.details').length, 1);

  const tree = gui.renderPanel();
  const words = texts(tree);
  assert.ok(words.includes(' · 1 PR · 1 issue'));
  assert.ok(words.includes('Fix the login redirect'));
  assert.ok(words.includes('Login loops back to the start page'));
  assert.ok(words.includes('Mentioned'));
  assert.ok(words.includes('#99'));
  // Five failed checks, then the rest fold.
  for (let i = 1; i <= 5; i++) assert.ok(words.includes(`test (${i})`));
  assert.ok(!words.includes('test (6)'));
  assert.ok(words.includes('+2 more'));
  assert.ok(!words.includes('lint'));

  byKey(tree, 'check-0').props.onPress();
  assert.deepEqual(gui.external, ['https://github.com/acme/app/actions/runs/1/job/1']);
  assert.deepEqual(gui.errors, []);
});

test('a session that tracks nothing says so', async () => {
  const empty = { links: [], branchRefs: [], states: {} };
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: { refs: () => ({ ses_a: empty }), refresh: () => ({ ses_a: empty }) }
  });
  gui.renderPanel();
  await gui.settle();
  const words = texts(gui.renderPanel());
  assert.ok(words.includes('Nothing linked'));
  assert.ok(words.includes('This session tracks no pull requests, issues or links.'));
});

test('without the server plugin the side tab says so and keeps the sessions sections', async () => {
  const gui = await startWindow({
    sessions: [
      session('ses_a'),
      session('ses_b', { status: 'waiting-permission', title: 'Deploy' })
    ],
    routed: 'ses_a',
    rpc: {
      refs: () => {
        throw unavailable();
      },
      refresh: () => {
        throw unavailable();
      }
    }
  });
  gui.renderPanel();
  await gui.settle();
  const tree = gui.renderPanel();
  const words = texts(tree);
  assert.ok(
    words.includes('The opencode-super-sessions server plugin is not installed on this server.')
  );
  // Nothing to link or refresh with.
  assert.equal(byKey(tree, 'work-link'), undefined);
  assert.equal(byKey(byKey(tree, 'working'), 'local\nses_b').props.help, 'Waiting for you');

  // The refresh tick leaves a server without the plugin alone.
  const asked = () => gui.callsOf('refs').length + gui.callsOf('refresh').length;
  const before = asked();
  await gui.advance(60);
  assert.equal(asked(), before);
  assert.deepEqual(gui.errors, []);
});

test('a server plugin without a method degrades to an error note', async () => {
  // No `refs` handler: the host answers `rpc.method_not_found`, as for an older server plugin.
  const gui = await startWindow({ sessions: [session('ses_a')], routed: 'ses_a', rpc: {} });
  gui.renderPanel();
  await gui.settle();
  assert.ok(texts(gui.renderPanel()).includes('Could not load what this session tracks.'));
  assert.deepEqual(gui.errors, []);
});

test('Refresh asks the forge again and reports a forge that failed', async () => {
  let refreshes = 0;
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: {
      refs: () => ({ ses_a: mergedView() }),
      refresh: (input) => {
        refreshes++;
        if (input.force) return { ses_a: { ...mergedView(), failed: ['github'] } };
        return { ses_a: mergedView() };
      }
    }
  });
  gui.renderPanel();
  await gui.settle();
  const before = refreshes;
  byKey(gui.renderPanel(), 'work-refresh').props.onPress();
  await gui.settle();
  assert.equal(refreshes, before + 1);
  assert.deepEqual(gui.toasts, [{ kind: 'error', text: 'Could not refresh from GitHub.' }]);
});

test('Link sends what the user typed and words the forge error it answers', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    prompt: '  #12 ',
    rpc: {
      refs: () => ({ ses_a: mergedView() }),
      refresh: () => ({ ses_a: mergedView() }),
      link: () => {
        throw new RpcError('unavailable', { provider: 'github', reason: 'disabled' });
      }
    }
  });
  gui.runCommand('link');
  await gui.settle();
  assert.deepEqual(gui.callsOf('link')[0].input, { sessionID: 'ses_a', reference: '#12' });
  assert.equal(gui.toasts.length, 1);
  assert.match(gui.toasts[0].text, /^GitHub is not enabled\./);
});

test('the Pinned and Working sections list sessions and fold', async () => {
  const gui = await startWindow({
    sessions: [
      session('ses_a', { title: 'Routed' }),
      session('ses_run', { title: 'Builds', busy: true, directory: '/work/api' }),
      session('ses_wait', { title: 'Asks', status: 'waiting-question' }),
      session('ses_idle', { title: 'Idle' })
    ],
    routed: 'ses_a',
    rpc: { refs: () => ({}), refresh: () => ({}) }
  });
  gui.runCommand('pin.toggle');
  let tree = gui.renderPanel();
  assert.deepEqual(texts(byKey(tree, 'pinned')).slice(0, 2), ['Routed', 'repo']);
  // Waiting first, then running; idle sessions are not listed.
  const working = texts(byKey(tree, 'working'));
  assert.ok(working.indexOf('Asks') < working.indexOf('Builds'));
  assert.ok(working.includes('api'));
  assert.ok(!working.includes('Idle'));

  byKey(tree, 'working-head').props.onPress();
  tree = gui.renderPanel();
  assert.equal(byKey(tree, 'working'), undefined);
  assert.deepEqual(gui.stores.get('side').value, { workingCollapsed: true });

  // A session the window saw running lists as finished once it stops, until opened.
  gui.setSessions([
    session('ses_a', { title: 'Routed' }),
    session('ses_run', { title: 'Builds', busy: true, directory: '/work/api' })
  ]);
  gui.setSessions([
    session('ses_a', { title: 'Routed' }),
    session('ses_run', { title: 'Builds', directory: '/work/api' }),
    session('ses_wait', { title: 'Asks', status: 'waiting-question' }),
    session('ses_idle', { title: 'Idle' })
  ]);
  byKey(gui.renderPanel(), 'working-head').props.onPress();
  const row = byKey(byKey(gui.renderPanel(), 'working'), 'local\nses_run');
  assert.equal(row.props.help, 'Finished');
  row.props.onPress();
  assert.deepEqual(gui.opened, [{ server: 'local', sessionId: 'ses_run', focus: true }]);
});
