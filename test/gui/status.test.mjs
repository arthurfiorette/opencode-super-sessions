import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergedView, openDetails, openView } from './fixtures.mjs';
import { byKey, session, startWindow, texts, unavailable } from './harness.mjs';

// The session header's refs and the composer pill of the main open pull request.

const views = (view) => ({ refs: () => ({ ses_a: view() }), refresh: () => ({ ses_a: view() }) });

test("the header shows the session's pull requests, and the side tab toggle for the rest", async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: views(openView)
  });
  assert.equal(gui.renderHeader(), null);
  await gui.settle();

  const tree = gui.renderHeader();
  const words = texts(tree);
  assert.ok(words.includes('#42'));
  assert.ok(words.includes('#7'));
  // The mention is behind `+1`, which shows the side tab.
  const more = byKey(tree, 'more');
  assert.equal(more.props.label, 'Show 1 more in Super Sessions');
  more.props.onPress();
  assert.deepEqual(gui.toggled, ['sessions']);
  assert.equal(byKey(gui.renderHeader(), 'more').props.label, 'Hide Super Sessions');

  // A click on a ref opens its page.
  byKey(tree, 'header:github:github.com/acme/app/pr/42').props.onPress();
  assert.deepEqual(gui.external, ['https://github.com/acme/app/pull/42']);

  // A right-click offers to open the page or copy its address, as a link did in the old app.
  const ref = byKey(gui.renderHeader(), 'header:github:github.com/acme/app/pr/42');
  gui.pickMenu('copy');
  ref.props.onContextMenu({ kind: 'context-menu' });
  await gui.settle();
  assert.deepEqual(
    gui.menus.at(-1).items.map((item) => item.id),
    ['open', 'copy']
  );
  assert.deepEqual(gui.copied, ['https://github.com/acme/app/pull/42']);
  gui.pickMenu('open');
  ref.props.onContextMenu({ kind: 'context-menu' });
  await gui.settle();
  assert.deepEqual(gui.external, [
    'https://github.com/acme/app/pull/42',
    'https://github.com/acme/app/pull/42'
  ]);

  // The compact form keeps the first ref only.
  const compact = texts(gui.renderHeader({ compact: true }));
  assert.ok(compact.includes('#42'));
  assert.ok(!compact.includes('#7'));
});

test('the header draws nothing while its timeline is hidden', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: views(openView)
  });
  assert.equal(gui.renderHeader({ active: false }), null);
  await gui.settle();
  assert.equal(gui.callsOf('refs').length, 0);
});

test('the composer pill shows the main open pull request and its checks', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: { ...views(openView), 'pull.details': openDetails }
  });
  assert.equal(gui.showPill(), null);
  await gui.settle();
  // Each answer asks the host to show the pill again.
  assert.ok(gui.pills.get('pull').refreshes > 0);

  let pill = gui.showPill();
  assert.equal(pill.label, '#42');
  assert.equal(pill.title, 'Fix the login redirect');
  assert.equal(pill.icon, 'git-pull-request');
  await gui.settle();

  pill = gui.showPill();
  assert.equal(pill.rows[0].label, 'Open pull request');
  assert.deepEqual(
    pill.rows.slice(1).map((row) => row.label),
    [
      'test (1)',
      'test (2)',
      'test (3)',
      'test (4)',
      'test (5)',
      'test (6)',
      'test (7)',
      'lint',
      'build',
      'docs'
    ]
  );
  assert.equal(pill.rows[1].tone, 'danger');
  pill.rows[0].run();
  assert.deepEqual(gui.external, ['https://github.com/acme/app/pull/42']);
  assert.deepEqual(gui.errors, []);
});

test('the composer pill hides without an open pull request', async () => {
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: views(mergedView)
  });
  gui.showPill();
  await gui.settle();
  assert.equal(gui.showPill(), null);
  // The header still shows the merged ones.
  assert.ok(texts(gui.renderHeader()).includes('#11010'));
});

test('the pill and the header stay empty without the server plugin', async () => {
  const fail = () => {
    throw unavailable();
  };
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: { refs: fail, refresh: fail }
  });
  gui.showPill();
  await gui.settle();
  assert.equal(gui.showPill(), null);
  assert.equal(gui.renderHeader(), null);
  assert.deepEqual(gui.errors, []);
});

test('a link change reloads the refs every surface shows', async () => {
  let view = mergedView;
  const gui = await startWindow({
    sessions: [session('ses_a')],
    routed: 'ses_a',
    rpc: { refs: () => ({ ses_a: view() }), refresh: () => ({ ses_a: view() }) }
  });
  gui.showPill();
  await gui.settle();
  assert.equal(gui.showPill(), null);

  view = openView;
  gui.emit({ type: 'session.metadata.updated', data: { sessionID: 'ses_a' } });
  await gui.settle();
  assert.equal(gui.showPill().label, '#42');
  assert.ok(texts(gui.renderHeader()).includes('#42'));
});
