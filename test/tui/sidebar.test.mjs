import { afterEach, mock, test } from 'bun:test';
import assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrateV1, resolveThemeDocument } from '@opencode/theme/tui';
import { MouseButton } from '@opentui/core';
import { setRendererCapabilities } from '@opentui/core/testing';
import { testRender } from '@opentui/solid';
import { jsx } from '@opentui/solid/jsx-runtime';
import { createStore, produce } from 'solid-js/store';
import themeSource from '../fixtures/theme-opencode.json';
import { withBrowserEnv } from './env.mjs';

// The host's defaults, whatever the developer's own cli.json says.
process.env.OPENCODE_CONFIG_DIR = mkdtempSync(path.join(tmpdir(), 'super-sessions-cli-'));

// The OS opener is the external boundary; record what it would open instead of launching a browser.
const opened = [];
mock.module('node:child_process', () => ({
  ...childProcess,
  spawn: (_command, args) => {
    opened.push(args[0]);
    return { on() {}, unref() {} };
  }
}));
const { installSidebar } = await import('../../dist/sidebar.js');
const { createTuiSettings } = await import('../../dist/settings/store.js');
const { parseOptions } = await import('../../dist/config.js');

const pr = { provider: 'github', host: 'github.com', repo: 'mastra-ai/mastra', kind: 'pr' };
const view = {
  links: [
    { ref: { ...pr, number: 4930 }, source: 'agent', linkedAt: 2 },
    { ref: { ...pr, number: 4871 }, source: 'manual', linkedAt: 1 }
  ],
  branchRefs: [],
  states: Object.fromEntries(
    [
      [4930, 'Migrate build to Rspack'],
      [4871, 'Rollup plugin order']
    ].map(([number, title]) => [
      `github:github.com/mastra-ai/mastra/pr/${number}`,
      {
        status: 'open',
        title,
        url: `https://github.com/mastra-ai/mastra/pull/${number}`,
        additions: 12345,
        deletions: 5,
        ...(number === 4930
          ? {
              review: {
                decision: 'changes_requested',
                checks: 'failing',
                checksPassed: 1,
                checksTotal: 3
              }
            }
          : // Conflicts alone still earn the status line.
            { review: { conflicts: true } })
      }
    ])
  )
};

const details = async ({ ref }) => ({
  body: '',
  checks:
    ref.number === 4930
      ? [
          { name: 'Lint', status: 'failure', url: 'https://ci.example/lint' },
          { name: 'Build', status: 'success' },
          { name: 'Typecheck', status: 'failure', url: 'https://ci.example/typecheck' }
        ]
      : []
});

// Run in reverse after each test, so a failed assertion cannot leak a renderer or a slot.
const cleanups = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()();
});

/**
 * Mounts the sidebar's Work rows cold and waits for them. `remote` is the renderer's
 * `capabilities.remote`, and `clipboard` what its OSC 52 copy answers; `copied` and `toasts`
 * record the copies and toasts.
 */
async function mountSidebar({ remote = false, clipboard = true } = {}) {
  let claim;
  let renderer;
  const toasts = [];
  const copied = [];
  const answer = async ({ sessionIDs }) => Object.fromEntries(sessionIDs.map((id) => [id, view]));
  const context = {
    location: { directory: '/repo' },
    theme: resolveThemeDocument(migrateV1(themeSource), 'dark'),
    themeMode: 'dark',
    get renderer() {
      return renderer;
    },
    client: { rpc: () => ({ refs: answer, refresh: answer, 'pull.details': details }) },
    data: {
      on: () => () => {},
      session: { get: () => undefined },
      location: { default: () => ({ directory: '/repo' }) }
    },
    keymap: { layer() {} },
    storage: {
      store(_name, options) {
        const [store, set] = createStore(structuredClone(options.initial));
        return [store, async (mutation) => set(produce(mutation))];
      }
    },
    ui: {
      slot(value) {
        claim = value;
        return () => {};
      },
      toast: { show: (toast) => toasts.push(toast) }
    }
  };
  const options = parseOptions({});
  // The plugin entry creates these before the sidebar; the view reads them for title scrolling.
  createTuiSettings(context, options);
  cleanups.push(installSidebar(context, options));
  const rendered = await testRender(
    () =>
      jsx('box', { width: '100%', height: '100%', children: claim.render({ sessionID: 'work' }) }),
    { width: 50, height: 20 }
  );
  cleanups.push(() => rendered.renderer.destroy());
  renderer = rendered.renderer;
  // The test renderer detects a remote session from the developer's shell.
  setRendererCapabilities(renderer, { remote });
  renderer.copyToClipboardOSC52 = (text) => {
    copied.push(text);
    return clipboard;
  };
  opened.length = 0;
  // Mount cold first, then wait for the lazy module; renderer idle does not mean it loaded.
  await import('../../dist/sidebar-view.js');
  const frame = await rendered.waitForFrame(
    (frame) =>
      frame.includes('#4930 Migrate build to Rspack') &&
      frame.includes('#4871') &&
      frame.includes('Typecheck')
  );
  return { rendered, frame, toasts, copied };
}

/** The second Work row, #4871, which has no failed checks under it. */
const secondRow = (rendered) =>
  rendered.renderer.root.findDescendantById('super-sessions-sidebar-ref-1');

test('the Work rows load cold, put the status icons and the first failed check on one line under the PR line, and a click on a row or a check opens its own URL', async () => {
  const { rendered, frame } = await mountSidebar();
  const lines = frame.split('\n');
  const pr = lines.findIndex((line) => line.includes('#4930'));
  // The PR line holds only the number and title. Under it the review icon shares a line with
  // the first failed check; the CI icon and the lines added and removed are left out, so the
  // check names keep their room.
  assert.match(lines[pr + 1], /^ {2}\uf4d2 {2}\uf467 Lint\s*$/);
  assert.equal(lines[pr + 2].indexOf('\uf467 Typecheck'), lines[pr + 1].indexOf('\uf467'));
  assert.equal(frame.split('\uf467').length - 1, 2);
  assert.ok(!frame.includes('Build') && !frame.includes('1/3'));
  // Without listed checks, the lines added and removed end the status line, compacted.
  assert.match(
    lines[lines.findIndex((line) => line.includes('#4871')) + 1],
    /^ {2}\uf421 \+12k \u22125\s*$/
  );

  await withBrowserEnv({}, async () => {
    await rendered.mockMouse.click(lines[pr + 1].indexOf('Lint') + 1, pr + 1);
    await rendered.mockMouse.click(lines[pr + 1].indexOf('\uf4d2'), pr + 1);
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y);
  });
  assert.deepEqual(opened, [
    'https://ci.example/lint',
    'https://github.com/mastra-ai/mastra/pull/4871'
  ]);
});

test('a click over SSH without a display copies the link instead of opening it', async () => {
  const { rendered, toasts, copied } = await mountSidebar({ remote: true });
  await withBrowserEnv({}, async () => {
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y);
  });
  assert.deepEqual(opened, []);
  assert.deepEqual(copied, ['https://github.com/mastra-ai/mastra/pull/4871']);
  assert.deepEqual(toasts, [
    { message: 'Copied link. This SSH session has no browser.', variant: 'success' }
  ]);
});

test('a click over SSH with a display opens the link', async () => {
  const { rendered, toasts, copied } = await mountSidebar({ remote: true });
  await withBrowserEnv({ DISPLAY: 'localhost:10.0' }, async () => {
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y);
  });
  assert.deepEqual(opened, ['https://github.com/mastra-ai/mastra/pull/4871']);
  assert.deepEqual(copied, []);
  assert.deepEqual(toasts, []);
});

test('a click over SSH in a terminal that refuses OSC 52 says neither works', async () => {
  const { rendered, toasts } = await mountSidebar({ remote: true, clipboard: false });
  await withBrowserEnv({}, async () => {
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y);
  });
  assert.deepEqual(opened, []);
  assert.deepEqual(toasts, [
    {
      message: 'This SSH session has no browser, and this terminal does not allow copying.',
      variant: 'error'
    }
  ]);
});

for (const remote of [false, true]) {
  test(`releasing a text selection over a Work title neither copies nor opens it (${remote ? 'over SSH' : 'local'})`, async () => {
    const { rendered, frame, toasts, copied } = await mountSidebar({ remote });
    const lines = frame.split('\n');
    const pr = lines.findIndex((line) => line.includes('#4930'));
    const x = lines[pr].indexOf('Migrate');
    await withBrowserEnv({}, async () => {
      await rendered.mockMouse.drag(x, pr, x + 6, pr);
    });
    assert.equal(rendered.renderer.getSelection()?.getSelectedText(), 'Migrate');
    assert.deepEqual(opened, []);
    assert.deepEqual(copied, []);
    assert.deepEqual(toasts, []);
  });
}

test('a ctrl+click copies the link without opening it', async () => {
  const { rendered, toasts, copied } = await mountSidebar();
  await withBrowserEnv({}, async () => {
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y, MouseButton.LEFT, {
      modifiers: { ctrl: true }
    });
  });
  assert.deepEqual(opened, []);
  assert.deepEqual(copied, ['https://github.com/mastra-ai/mastra/pull/4871']);
  assert.deepEqual(toasts, [{ message: 'Copied link', variant: 'success' }]);
});
