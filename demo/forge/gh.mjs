// The demo's `gh`. The plugin runs it through the shim start.mjs writes to `.state/bin`, which
// sets DEMO_SEEDED_AT and DEMO_STATE: the plugin passes only an allowlisted environment to gh.
// The agent of the `--task` session runs it too, to read its issue and open its pull request.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serveGh } from '../../test/fixtures/gh-protocol.mjs';
import { TASK_ISSUE } from '../task.mjs';
import { githubData } from './data.mjs';

const args = process.argv.slice(2);
appendFileSync(
  path.join(process.env.DEMO_STATE, 'forge.log'),
  `${new Date().toISOString()} gh ${args.join(' ')}\n`
);

// Holds when the task's pull request was opened, for the lookups that follow.
const opened = path.join(process.env.DEMO_STATE, 'task-pull.json');
if (args[0] === 'issue' && args[1] === 'view') {
  console.log(TASK_ISSUE.join('\n'));
} else {
  if (args[0] === 'pr' && args[1] === 'create') writeFileSync(opened, String(Date.now()));
  serveGh({
    ...githubData(
      Number(process.env.DEMO_SEEDED_AT),
      existsSync(opened) ? Number(readFileSync(opened, 'utf8')) : undefined
    ),
    created: ['https://github.com/acme/storefront/pull/498']
  });
}
