// Prints the texts a headless snapshot's --tree file holds, with their rects, optionally only
// those whose element path contains the second argument.
import { readFileSync } from 'node:fs';

const [file, filter] = process.argv.slice(2);
const tree = JSON.parse(readFileSync(file, 'utf8'));
for (const element of tree.elements) {
  if (element.text === undefined) continue;
  if (filter !== undefined && !element.path.includes(filter)) continue;
  const [x, y, w, h] = element.rect.map((n) => Math.round(n));
  console.log(`${x},${y} ${w}x${h} ${element.color ?? ''} ${JSON.stringify(element.text)}`);
}
