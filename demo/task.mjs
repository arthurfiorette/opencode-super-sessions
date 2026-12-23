// The task the Desktop video follows (`--task`): an empty session whose prompt the scripted model
// answers with a whole turn. The model's words are scripted, but OpenCode runs every tool call and
// the plugin finds the links itself: the issue in the prompt, the pull request `gh pr create`
// prints, and the page the agent passes to `link_work`. The numbers match demo/forge/data.mjs.

import { setTimeout as sleep } from 'node:timers/promises';

/** The empty session the task runs in, and its worktree. */
export const TASK = 'ses_demo_chf_rounding';
export const TASK_PLACE = 'storefront/chf-rounding';

/** The prompt demo/desktop-tour.json types. The model takes the task's turn only for this text. */
export const TASK_PROMPT = 'CHF totals should round to 0.05, see #497. Fix it and open a PR.';
export const TASK_TITLE = 'Round CHF totals to 5 rappen';

/** What `gh issue view 497` prints: where the agent finds the Sentry issue it links. */
export const TASK_ISSUE = [
  'title:\tCHF totals are not rounded to 5 rappen',
  'state:\tOPEN',
  'author:\tchloe-acme',
  'labels:\tbug, checkout',
  'number:\t497',
  '--',
  'Cash carts in CHF end in 1 or 2 rappen, which the till rejects.',
  'Sentry: https://acme.sentry.io/issues/6120448'
];

/** The model's replies in order: one per request of the turn, each but the last with a tool call. */
const STEPS = [
  {
    say: "I'll read the issue first.",
    tool: 'shell',
    input: { command: 'gh issue view 497', description: 'Read issue #497' }
  },
  {
    say: 'The issue comes from a Sentry report, so I am linking that too.',
    tool: 'link_work',
    input: {
      refs: [
        {
          url: 'https://acme.sentry.io/issues/6120448',
          title: 'TillError: amount not payable in CHF'
        }
      ]
    }
  },
  { tool: 'read', input: { path: 'src/cart/totals.ts' } },
  {
    say: 'Every currency rounds to cents here. CHF needs steps of 0.05.',
    tool: 'edit',
    input: {
      path: 'src/cart/totals.ts',
      oldString:
        'export function cartTotal(items: CartItem[]) {\n  const sum = items.reduce((total, item) => total + item.price * item.quantity, 0);\n  return Math.round(sum * 100) / 100;',
      newString:
        "export function cartTotal(items: CartItem[], currency: Currency) {\n  const sum = items.reduce((total, item) => total + item.price * item.quantity, 0);\n  const steps = currency === 'CHF' ? 20 : 100;\n  return Math.round(sum * steps) / steps;"
    }
  },
  {
    tool: 'shell',
    input: { command: 'pnpm test src/cart', description: 'Run the cart tests' }
  },
  {
    say: 'Tests pass. Opening the pull request.',
    tool: 'shell',
    input: {
      command: 'git commit -qam "Round CHF totals to 5 rappen" && gh pr create --fill',
      description: 'Commit and open a pull request'
    }
  },
  {
    say: 'CHF carts now round to **5 rappen**, and every other currency still rounds to cents.\n\nThe pull request is open and CI is running.'
  }
];

/**
 * Answers one request of the task's turn through `send`, which writes a stream delta. The tool
 * results since the prompt say which step the turn is at.
 */
export async function answerTask(messages, send) {
  const prompt = messages.findLastIndex((message) => message.role === 'user');
  const done = messages.slice(prompt).filter((message) => message.role === 'tool').length;
  const step = STEPS[Math.min(done, STEPS.length - 1)];
  send({ role: 'assistant' });
  await sleep(350);
  // In words, at about the pace of a fast model.
  for (const word of (step.say ?? '').split(/(?<=\s)/)) {
    send({ content: word });
    await sleep(35);
  }
  if (step.tool === undefined) {
    send({}, 'stop');
    return;
  }
  send({
    tool_calls: [
      {
        index: 0,
        id: `call_task_${done}`,
        type: 'function',
        function: { name: step.tool, arguments: JSON.stringify(step.input) }
      }
    ]
  });
  send({}, 'tool_calls');
}
