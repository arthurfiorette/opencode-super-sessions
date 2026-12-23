import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { withBrowserEnv } from './env.mjs';

const { copyLink, openLink } = await import('../../dist/link.js');

/** A remote session's context whose OSC 52 copies and toasts are recorded. */
function remoteContext() {
  const toasts = [];
  const copied = [];
  const context = {
    ui: { toast: { show: (toast) => toasts.push(toast) } },
    renderer: {
      capabilities: { remote: true },
      copyToClipboardOSC52: (text) => {
        copied.push(text);
        return true;
      }
    }
  };
  return { context, toasts, copied };
}

test('over SSH without a display, openLink refuses a URL that is not http(s)', async () => {
  const { context, toasts, copied } = remoteContext();
  await withBrowserEnv({}, () => openLink(context, 'javascript:alert(1)'));
  assert.deepEqual(toasts, [{ message: 'Could not open the browser.', variant: 'error' }]);
  assert.deepEqual(copied, []);
});

test('over SSH without a display, openLink copies the normalized link', async () => {
  const { context, copied } = remoteContext();
  await withBrowserEnv({}, () => openLink(context, 'https://Example.com/a b'));
  assert.deepEqual(copied, ['https://example.com/a%20b']);
});

test('copyLink copies only http(s) links, without credentials', () => {
  const { context, toasts, copied } = remoteContext();
  copyLink(context, 'https://user:token@ci.example/run');
  copyLink(context, 'file:///etc/passwd');
  assert.deepEqual(copied, ['https://ci.example/run']);
  assert.deepEqual(toasts, [
    { message: 'Copied link', variant: 'success' },
    { message: 'Could not copy the link.', variant: 'error' }
  ]);
});
