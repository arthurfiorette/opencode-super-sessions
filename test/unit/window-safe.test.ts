import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { test } from 'node:test';

// The Desktop window runs every module its entry loads in an engine without globalThis, Proxy or
// Node.js built-ins, so none may import a package at runtime: zod, effect, @opencode/*, node:*
// and solid all break or bloat the window bundle. Type-only imports are erased, and the two
// modules the app provides are loaded with a plain `require` (src/gui/kit/host.ts), which this
// walk does not follow.
const ENTRY = 'src/gui/index.ts';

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
  walk(resolve(root, ENTRY), []);
  assert.deepEqual(offending, []);
  // The walk reached the host accessors and the modules the window shares with the TUI, whose
  // Node.js tests would pass with a package import that breaks only the window.
  for (const file of ['src/host/gui.ts', 'src/refs/keys.ts', 'src/page/state.ts']) {
    assert.ok(seen.has(resolve(root, file)), file);
  }
});
