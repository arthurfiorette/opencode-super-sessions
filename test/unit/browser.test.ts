import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canOpenBrowser, openUrl, webUrl } from '../../src/browser.js';

// A ref's URL comes from the forge or from text, and the OS opener runs whatever handler a scheme
// maps to, so anything but http(s) must stop before a process starts.
const REJECTED = [
  'file:///etc/passwd',
  'javascript:alert(1)',
  'ssh://git@github.com/acme/app',
  'vscode://file/etc/passwd',
  'not a url'
];

test('the opener refuses every scheme but http and https, which have no web URL', () => {
  for (const url of REJECTED) {
    assert.equal(webUrl(url), undefined, url);
    assert.equal(openUrl(url), false, url);
  }
});

test('a web URL is normalized, with control characters encoded and credentials dropped', () => {
  assert.equal(
    webUrl('https://ci.example/a\x1b]8;;evil\x07b'),
    'https://ci.example/a%1B]8;;evil%07b'
  );
  assert.equal(webUrl('HTTPS://GitHub.com/x y'), 'https://github.com/x%20y');
  assert.equal(
    webUrl('https://user:pass@CI.example/test?a=b#anchor'),
    'https://ci.example/test?a=b#anchor'
  );
});

test('only a remote session without a display skips the opener', () => {
  assert.equal(canOpenBrowser(false, {}), true);
  assert.equal(canOpenBrowser(true, {}), false);
  assert.equal(canOpenBrowser(true, { DISPLAY: 'localhost:10.0' }), true);
  assert.equal(canOpenBrowser(true, { WAYLAND_DISPLAY: 'wayland-0' }), true);
});

test('a BROWSER helper counts only where the opener is xdg-open, and never xdg-open itself', () => {
  const helper = { BROWSER: '/x/helper.sh' };
  assert.equal(canOpenBrowser(true, helper, 'linux'), true);
  assert.equal(canOpenBrowser(true, helper, 'darwin'), false);
  assert.equal(canOpenBrowser(true, helper, 'win32'), false);
  for (const BROWSER of [
    '',
    'xdg-open',
    '/usr/bin/xdg-open',
    '::',
    'xdg-open %s',
    '/usr/bin/xdg-open %s',
    ' '
  ]) {
    assert.equal(canOpenBrowser(true, { BROWSER }, 'linux'), false, BROWSER);
  }
  assert.equal(canOpenBrowser(true, { BROWSER: 'xdg-open:/x/helper.sh' }, 'linux'), true);
  assert.equal(canOpenBrowser(true, { BROWSER: '/x/helper.sh %s' }, 'linux'), true);
});
