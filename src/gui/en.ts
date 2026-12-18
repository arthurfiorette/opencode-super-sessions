import { browserEn } from './browser/en.js';
import { sideEn } from './side/en.js';
import { statusEn } from './status/en.js';

// The window's English copy: the source of every key `Win.t` reads, and what the build writes to
// the plugin folder's `locales/en.json` (vite.config.ts), the app's fallback for every language.
// A message with plural forms has a `.one` and a `.other` key and is asked for without the form.
export const en = {
  ...statusEn,
  ...sideEn,
  ...browserEn,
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
