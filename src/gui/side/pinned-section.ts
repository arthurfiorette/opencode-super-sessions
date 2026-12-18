import type { Machines } from '../browser/machines.js';
import type { Win } from '../kit/window.js';
import type { Pins } from '../pins.js';
import type { OpenSession, Section } from './section.js';

// The side tab's Pinned section, above Working: the window's pins in pin order, each with the
// key that opens it and an unpin button. A pinned session lists only here: the Working section
// leaves it out.

/** What {@link createPinnedSection} needs from the rest of the window. */
export interface PinnedSectionDeps {
  readonly pins: Pins;
  readonly machines: Machines;
  /** Opens a pinned session as the Working rows do. */
  readonly open: OpenSession;
}

/** Creates the Pinned section. Call it once in setup. */
export function createPinnedSection(_win: Win, _deps: PinnedSectionDeps): Section {
  return { render: () => null };
}
