import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDetails, openView } from './fixtures.mjs';
import {
  bundleSource,
  iconsOf,
  session,
  sessionInfo,
  sessionServer,
  shippedIcons,
  startWindow
} from './harness.mjs';

// What the window adds to the app, and that every icon it names reaches the app.

/** The app's own icons the window names, which the plugin does not ship. */
const APP_ICONS = new Set([
  'arrow-up-right',
  'chevron-down',
  'chevron-right',
  'close',
  'copy',
  'folder',
  'magnifying-glass',
  'plus',
  'refresh'
]);

test('the window adds the side tab, the session header, the composer pill and its commands', async () => {
  const gui = await startWindow();

  const side = gui.panels.get('sessions')?.spec;
  assert.ok(side, 'the side tab');
  assert.equal(side.title, 'Super Sessions');
  assert.equal(side.icon, 'git-pull-request');
  assert.equal(gui.slots.get('header')?.spec.at, 'session.header');
  assert.equal(gui.dialogs.get('browser')?.spec.size, 'x-large');
  assert.ok(gui.pills.has('pull'));

  assert.deepEqual([...gui.commands.keys()].sort(), [
    'browse',
    'browser.archive',
    'browser.background',
    'browser.done',
    'browser.new',
    'browser.next',
    'browser.pin',
    'browser.previous',
    'browser.reload',
    'browser.scope',
    'browser.web',
    'link',
    'pin.open.1',
    'pin.open.2',
    'pin.open.3',
    'pin.open.4',
    'pin.open.5',
    'pin.open.6',
    'pin.open.7',
    'pin.open.8',
    'pin.open.9',
    'pin.toggle',
    'refresh',
    'side'
  ]);
  assert.equal(gui.commands.get('pin.open.3').bind, 'alt+3');
  assert.equal(gui.commands.get('pin.open.3').title, 'Super Sessions: Open pinned session 3');
  assert.equal(gui.commands.get('side').title, 'Super Sessions: Show or hide the side tab');
  assert.equal(gui.commands.get('browse').bind, 'mod+shift+s');
  // The browser's own keys are bound only while it shows.
  assert.equal(gui.commands.get('browser.archive').bind, 'alt+s');
  assert.equal(gui.runCommand('browser.archive'), 'disabled');

  gui.runCommand('side');
  assert.deepEqual(gui.toggled, ['sessions']);
  assert.deepEqual(gui.errors, []);
});

test('every icon the window names is an app icon or ships in icons/', async () => {
  const shipped = shippedIcons();
  const named = new Set();

  // The octicons the shared look maps glyphs to, as the bundle holds them.
  const table = /var OCTICONS = \{([^}]*)\}/.exec(bundleSource());
  assert.ok(table, 'the OCTICONS table in the bundle');
  for (const [, name] of table[1].matchAll(/:\s*"([^"]+)"/g)) named.add(name);

  // Everything a full render draws: the Work list with failed checks, pins and the pill's rows.
  const gui = await startWindow({
    sessions: [session('ses_a'), session('ses_b', { busy: true })],
    routed: 'ses_a',
    rpc: {
      refs: () => ({ ses_a: openView() }),
      refresh: () => ({ ses_a: openView() }),
      'pull.details': openDetails,
      'done.facts': () => ({})
    },
    http: sessionServer({
      local: [sessionInfo('ses_a'), sessionInfo('ses_b', { time: { archived: 1_799_999_000_000 } })]
    })
  });
  gui.renderPanel();
  await gui.settle();
  gui.runCommand('pin.toggle');
  for (const name of iconsOf(gui.renderPanel())) named.add(name);
  for (const name of iconsOf(gui.renderHeader())) named.add(name);
  const pill = gui.showPill();
  named.add(pill.icon);
  for (const row of pill.rows) if (row.icon) named.add(row.icon);
  named.add(gui.panels.get('sessions').spec.icon);
  // The browser, with a pinned row, the Archived view's restore and the Pull requests view.
  gui.runCommand('browse');
  await gui.advance(1);
  for (let view = 0; view < 4; view++) {
    for (const name of iconsOf(gui.renderDialog())) named.add(name);
    gui.runCommand('browser.next');
    await gui.settle();
  }

  const missing = [...named].filter((name) => !APP_ICONS.has(name) && !shipped.has(name));
  assert.deepEqual(missing, []);
  // The render reached the icons only a full Work list draws.
  for (const name of ['git-pull-request', 'issue-opened', 'x', 'pin-slash', 'undo', 'pin-fill']) {
    assert.ok(named.has(name), name);
  }
});

test('the bundle requires only the modules the app provides', () => {
  const required = new Set(
    [...bundleSource().matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1])
  );
  assert.deepEqual([...required].sort(), ['@opencode/plugin', '@opencode/ui']);
});
