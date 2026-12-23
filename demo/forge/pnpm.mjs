// The demo's `pnpm`, for the test run of the `--task` session: the demo repositories hold a few
// source files and no test runner.

import { setTimeout as sleep } from 'node:timers/promises';

console.log(' RUN  src/cart\n');
await sleep(900);
console.log(
  [
    ' ✓ cartTotal rounds CHF to 5 rappen (2 ms)',
    ' ✓ cartTotal keeps EUR in cents (1 ms)',
    ' ✓ cartTotal matches the tax service (212 ms)',
    '',
    ' Tests  18 passed (18)'
  ].join('\n')
);
