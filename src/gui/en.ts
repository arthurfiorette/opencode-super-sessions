import { sideEn } from './side/en.js';
import { statusEn } from './status/en.js';

// The GUI's English copy, the source and the fallback of every key `ctx.t` reads.
export const en = {
  ...statusEn,
  ...sideEn,
  'command.browse': 'Super Sessions: Browse sessions',
  'command.pin.open': 'Super Sessions: Open pinned session {{slot}}',
  'command.pin.toggle': 'Super Sessions: Pin or unpin this session',
  'browser.title': 'Super Sessions',
  'refs.empty': 'This session tracks no pull requests, issues or links.',
  'refs.none': 'Open a session to see what it tracks.',
  'refs.unavailable': 'The opencode-super-sessions server plugin is not installed on this server.',
  'refs.error': 'Could not load what this session tracks.',
  'ref.stack': 'Place in its stack',
  'badge.changesRequested': 'Changes requested',
  'badge.approved': 'Approved',
  'badge.reviewRequired': 'Review required',
  'badge.checksPassing': 'Checks passing',
  'badge.checksFailing': 'Checks failing',
  'badge.checksPending': 'Checks pending',
  'badge.checksCancelled': 'Checks cancelled',
  'badge.counts': 'Checks passed',
  'badge.conflicts': 'Merge conflicts',
  'badge.threads': 'Unresolved review threads',
  'badge.additions': 'Lines added: {{count}}',
  'badge.deletions': 'Lines removed: {{count}}'
} as const;
