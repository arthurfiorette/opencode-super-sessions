import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { test } from 'node:test';

// The Desktop window runs these modules in an engine without globalThis, Proxy or Node.js
// built-ins, so no module they load at runtime may import a package: zod, effect, @opencode/*,
// node:* and solid all break or bloat the window bundle. Type-only imports are erased.
const ENTRIES = [
  'src/refs/look.ts',
  'src/refs/summary.ts',
  'src/refs/work.ts',
  'src/refs/work-link.ts',
  'src/refs/search.ts',
  'src/page/state.ts',
  'src/page/age.ts',
  'src/page/preview-model.ts',
  'src/link-failure.ts',
  'src/archive.ts',
  'src/sidebar-state.ts',
  'src/host/session-info.ts'
];

const root = resolve(import.meta.dirname, '../..');
const IMPORT = /^\s*(?:import|export)\s+(?:([^;]*?)\s+from\s+)?['"]([^'"]+)['"]/gmu;

/** The specifiers a module loads at runtime, skipping `import type` and all-type clauses. */
function runtimeImports(source: string): string[] {
  return [...source.matchAll(IMPORT)]
    .filter(([, clause]) => {
      if (clause === undefined) return true;
      if (/^type\s/u.test(clause)) return false;
      const named = /^\{([^}]*)\}$/u.exec(clause.trim());
      return !named?.[1]?.split(',').every((part) => /^\s*(?:type\s[^,]*)?$/u.test(part));
    })
    .map(([, , specifier]) => specifier as string);
}

test('modules the Desktop window loads import no package at runtime', () => {
  const seen = new Set<string>();
  const offending: string[] = [];
  const walk = (file: string, chain: string[]): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const path = [...chain, relative(root, file)];
    for (const specifier of runtimeImports(readFileSync(file, 'utf8'))) {
      const target = resolve(dirname(file), specifier.replace(/\.js$/u, '.ts'));
      if (!specifier.startsWith('.') || !existsSync(target)) {
        offending.push([...path, specifier].join(' -> '));
      } else {
        walk(target, path);
      }
    }
  };
  for (const entry of ENTRIES) walk(resolve(root, entry), []);
  assert.deepEqual(offending, []);
  // The walk followed relative imports: no entry is keys.ts or rpc-error.ts.
  assert.ok(seen.has(resolve(root, 'src/refs/keys.ts')));
  assert.ok(seen.has(resolve(root, 'src/host/rpc-error.ts')));
});
