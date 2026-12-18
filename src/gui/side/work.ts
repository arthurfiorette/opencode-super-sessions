import type { Win } from '../kit/window.js';
import type { RefsStore } from '../refs-store.js';
import type { Section } from './section.js';

// The side tab's main content: the routed session's work, always listed, filling the tab above
// the Pinned and Working sections and scrolling on its own.

/** What {@link createWorkSection} needs from the rest of the window. */
export interface WorkSectionDeps {
  readonly refs: RefsStore;
}

/** Creates the Work section. Call it once in setup. */
export function createWorkSection(_win: Win, _deps: WorkSectionDeps): Section {
  return { render: () => null };
}
