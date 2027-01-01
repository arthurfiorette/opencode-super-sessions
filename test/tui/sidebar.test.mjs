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
import { createComponent, createSignal, Index } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import themeSource from '../fixtures/theme-opencode.json';
import { withBrowserEnv } from './env.mjs';

// The host's defaults, whatever the developer's own cli.json says.
process.env.OPENCODE_CONFIG_DIR = mkdtempSync(path.join(tmpdir(), 'super-sessions-cli-'));

// The OS opener is the external boundary; record what it would open instead of launching a browser.
const opened = [];
let openerPid = 1;
mock.module('node:child_process', () => ({
  ...childProcess,
  spawn: (_command, args) => {
    opened.push(args[0]);
    return { pid: openerPid, on() {}, unref() {} };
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
                checksTotal: 4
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
          {
            name: 'Typecheck',
            status: 'failure',
            url: 'https://ci.example/typecheck\x1b]8;;https://evil.example\x07/run'
          },
          { name: 'Docs', status: 'failure' }
        ]
      : []
});

// Run in reverse after each test, so a failed assertion cannot leak a renderer or a slot.
const cleanups = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()();
  openerPid = 1;
});

/**
 * Mounts the sidebar's Work rows cold and waits for them. `remote` and `hyperlinks` are the
 * renderer's capabilities, and `clipboard` what its OSC 52 copy answers; `copied` and `toasts`
 * record the copies and toasts.
 */
async function mountSidebar({ remote = false, hyperlinks = false, clipboard = true } = {}) {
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
  setRendererCapabilities(renderer, { remote, hyperlinks });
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

test('the Work rows load cold, put the status icons and the first failed check on one line under the PR line, and the rows and checks are terminal links a click opens', async () => {
  const { rendered, frame } = await mountSidebar();
  const lines = frame.split('\n');
  const pr = lines.findIndex((line) => line.includes('#4930'));
  // The PR line holds only the number and title. Under it the review icon shares a line with
  // the first failed check; the CI icon and the lines added and removed are left out, so the
  // check names keep their room.
  assert.match(lines[pr + 1], /^ {2}\uf4d2 {2}\uf467 Lint\s*$/);
  assert.equal(lines[pr + 2].indexOf('\uf467 Typecheck'), lines[pr + 1].indexOf('\uf467'));
  assert.equal(frame.split('\uf467').length - 1, 3);
  assert.ok(!frame.includes('Build') && !frame.includes('1/4'));
  // Without listed checks, the lines added and removed end the status line, compacted.
  assert.match(
    lines[lines.findIndex((line) => line.includes('#4871')) + 1],
    /^ {2}\uf421 \+12k \u22125\s*$/
  );

  const at = (x, y) => rendered.renderer.getLinkAt(x, y);
  const url = 'https://github.com/mastra-ai/mastra/pull/4930';
  assert.equal(at(lines[pr].search(/\S/), pr), url);
  assert.equal(at(lines[pr].indexOf('#4930'), pr), url);
  assert.equal(at(lines[pr].indexOf('Rspack'), pr), url);
  assert.equal(at(lines[pr + 1].indexOf('Lint'), pr + 1), 'https://ci.example/lint');
  assert.equal(at(lines[pr + 1].indexOf('\uf4d2'), pr + 1), null);
  const typecheck = lines.findIndex((line) => line.includes('Typecheck'));
  // Control characters from a forge URL reach the terminal percent-encoded, inside one link.
  assert.equal(
    at(lines[typecheck].indexOf('Typecheck'), typecheck),
    'https://ci.example/typecheck%1B]8;;https://evil.example%07/run'
  );
  const docs = lines.findIndex((line) => line.includes('Docs'));
  assert.equal(at(lines[docs].indexOf('Docs'), docs), null);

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

test('a click says so when the opener does not start', async () => {
  const { rendered, toasts } = await mountSidebar();
  openerPid = undefined;
  const second = secondRow(rendered);
  await rendered.mockMouse.click(second.x + 4, second.y);
  assert.deepEqual(toasts, [{ message: 'Could not open the browser.', variant: 'error' }]);
});

test('a click over SSH copies the link when the opener does not start', async () => {
  const { rendered, toasts, copied } = await mountSidebar({ remote: true });
  openerPid = undefined;
  await withBrowserEnv({ DISPLAY: 'localhost:10.0' }, async () => {
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y);
  });
  assert.deepEqual(copied, ['https://github.com/mastra-ai/mastra/pull/4871']);
  assert.deepEqual(toasts, [
    { message: 'Copied link. This SSH session has no browser.', variant: 'success' }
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

test("a click over SSH names the terminal's link shortcut where it draws links", async () => {
  const { rendered, toasts, copied } = await mountSidebar({ remote: true, hyperlinks: true });
  await withBrowserEnv({}, async () => {
    const second = secondRow(rendered);
    await rendered.mockMouse.click(second.x + 4, second.y);
  });
  assert.deepEqual(copied, ['https://github.com/mastra-ai/mastra/pull/4871']);
  assert.deepEqual(toasts, [
    {
      message: "Copied link. Your terminal's link shortcut opens it on your machine.",
      variant: 'success'
    }
  ]);
});

/**
 * Renders the elements `build(context)` returns in a column, outside the sidebar. `remote` and
 * `hyperlinks` are the renderer's capabilities; `copied` and `toasts` record the copies and
 * toasts.
 */
async function mountRows(build, { remote = false, hyperlinks = true } = {}) {
  let renderer;
  const toasts = [];
  const copied = [];
  const context = {
    theme: resolveThemeDocument(migrateV1(themeSource), 'dark'),
    themeMode: 'dark',
    get renderer() {
      return renderer;
    },
    ui: { toast: { show: (toast) => toasts.push(toast) } }
  };
  const rendered = await testRender(
    () =>
      jsx('box', {
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        children: build(context)
      }),
    { width: 60, height: 10 }
  );
  cleanups.push(() => rendered.renderer.destroy());
  renderer = rendered.renderer;
  setRendererCapabilities(renderer, { remote, hyperlinks });
  renderer.copyToClipboardOSC52 = (text) => {
    copied.push(text);
    return true;
  };
  opened.length = 0;
  await rendered.renderOnce();
  return { rendered, lines: rendered.captureCharFrame().split('\n'), toasts, copied };
}

/** `workRow` and `workStatus` inputs for `ref` in `state`, drawn on `context`. */
const rowInput = (context, ref, state, extra = {}) => ({
  context,
  options: parseOptions({}),
  theme: () => context.theme,
  ref: () => ref,
  state: () => state,
  width: () => 60,
  ...extra
});

test('every part of a Work row and the "+N more" line are terminal links', async () => {
  const { workRow, workStatus } = await import('../../dist/work-row.js');
  const { createMarquee } = await import('../../dist/marquee.js');
  const ref = { ...pr, number: 4930 };
  const url = 'https://github.com/mastra-ai/mastra/pull/4930';
  const checks = [1, 2, 3, 4, 5, 6].map((n) => ({
    name: `Check ${n}`,
    status: 'failure',
    url: `https://ci.example/${n}`
  }));
  const state = {
    status: 'open',
    title: 'Stacked fix',
    url,
    stack: { number: 7, position: 2, size: 4 },
    review: { checks: 'failing' }
  };
  const { rendered, lines } = await mountRows((context) => [
    workRow({
      ...rowInput(context, ref, state),
      marquee: createMarquee(),
      marker: () => 'closes'
    }),
    workStatus({ ...rowInput(context, ref, state), details: () => ({ body: '', checks }) })
  ]);
  const at = (text) => {
    const y = lines.findIndex((line) => line.includes(text));
    return rendered.renderer.getLinkAt(lines[y].indexOf(text), y);
  };
  assert.match(lines[0], /#4930 \S+ 2\/4 Stacked fix\s+closes/);
  assert.equal(rendered.renderer.getLinkAt(lines[0].search(/\S/), 0), url);
  for (const part of ['#4930', '2/4', 'Stacked fix', 'closes']) assert.equal(at(part), url, part);
  assert.equal(at('Check 1'), 'https://ci.example/1');
  assert.equal(at('+1 more'), `${url}/checks`);
});

test('a hovered title stops scrolling when its row goes away or shows another ref', async () => {
  const { workRow } = await import('../../dist/work-row.js');
  const { createMarquee } = await import('../../dist/marquee.js');
  const [first, second] = [1, 2].map((number) => ({ ...pr, number }));
  const [refs, show] = createSignal([first, second]);
  let marquee;
  const { rendered } = await mountRows((context) => {
    marquee = createMarquee();
    const state = { status: 'open', title: 'Too long for the row '.repeat(5) };
    return createComponent(Index, {
      get each() {
        return refs();
      },
      children: (ref) => workRow(rowInput(context, undefined, state, { ref, marquee }))
    });
  });
  await rendered.mockMouse.moveTo(20, 1);
  assert.match(marquee.active(), /pr\/2$/);
  show([first]);
  assert.equal(marquee.active(), undefined);

  await rendered.mockMouse.moveTo(20, 0);
  show([{ ...first }]);
  assert.match(marquee.active(), /pr\/1$/);
  show([second, first]);
  assert.equal(marquee.active(), undefined);
});

for (const [bytes, drawn] of [
  [512, true],
  [513, false]
]) {
  test(`a ${bytes}-byte link ${drawn ? 'is a terminal link and' : 'stays plain text, and'} a click over SSH copies it ${drawn ? 'with' : 'without'} the hint`, async () => {
    const { linkRow } = await import('../../dist/work-row.js');
    const { createMarquee } = await import('../../dist/marquee.js');
    const url = `https://example.com/${'a'.repeat(bytes - 'https://example.com/'.length)}`;
    assert.equal(new TextEncoder().encode(url).length, bytes);
    const { rendered, lines, toasts, copied } = await mountRows(
      (context) =>
        linkRow({
          ...rowInput(context),
          link: () => ({ key: 'link:long', provider: 'url', url, title: 'Long page' }),
          marquee: createMarquee()
        }),
      { remote: true }
    );
    const y = lines.findIndex((line) => line.includes('Long page'));
    const x = lines[y].indexOf('Long page');
    assert.equal(rendered.renderer.getLinkAt(x, y), drawn ? url : null);
    await withBrowserEnv({}, () => rendered.mockMouse.click(x, y));
    assert.deepEqual(copied, [url]);
    assert.deepEqual(toasts, [
      {
        message: drawn
          ? "Copied link. Your terminal's link shortcut opens it on your machine."
          : 'Copied link. This SSH session has no browser.',
        variant: 'success'
      }
    ]);
  });
}
