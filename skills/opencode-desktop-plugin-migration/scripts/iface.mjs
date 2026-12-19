// Prints interfaces or type aliases of opencode.d.ts by name, without their doc comments unless
// --docs is passed. Run it from a package that has @opencode/plugin installed.
// Usage: node iface.mjs [--docs] Name [Name...]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const file = resolve('node_modules/@opencode/plugin/gui-experimental/opencode.d.ts');
const lines = readFileSync(file, 'utf8').split('\n');
const args = process.argv.slice(2);
const docs = args.includes('--docs');
for (const name of args.filter((arg) => arg !== '--docs')) {
  const start = lines.findIndex((line) =>
    new RegExp(`^(declare )?(interface|type|class) ${name}\\b`).test(line)
  );
  if (start === -1) {
    console.log(`// ${name}: not found`);
    continue;
  }
  let end = start;
  if (lines[start].includes('{')) {
    while (end < lines.length && !/^\}/.test(lines[end])) end++;
  } else {
    while (end < lines.length && !lines[end].trimEnd().endsWith(';')) end++;
  }
  let inDoc = false;
  for (let index = start; index <= end; index++) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!docs) {
      if (trimmed.startsWith('/**') && trimmed.endsWith('*/')) continue;
      if (trimmed.startsWith('/**')) {
        inDoc = true;
        continue;
      }
      if (inDoc) {
        if (trimmed.endsWith('*/')) inDoc = false;
        continue;
      }
    }
    console.log(line.length > 260 ? `${line.slice(0, 260)}…` : line);
  }
}
