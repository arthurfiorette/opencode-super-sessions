import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createRoot } from 'solid-js';

const { createMarquee } = await import('../../dist/marquee.js');

test('a disposed marquee does not start', () => {
  const [marquee, dispose] = createRoot((dispose) => [createMarquee(), dispose]);
  dispose();
  marquee.enter('key', 'Too long', 4);
  assert.equal(marquee.active(), undefined);
});
