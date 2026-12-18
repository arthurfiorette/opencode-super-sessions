import type { Machines } from '../browser/machines.js';
import type { Win } from '../kit/window.js';
import type { Pins } from '../pins.js';
import type { OpenSession, Section } from './section.js';

// The bottom of the side tab: the sessions that need the user on every machine, as the app
// sidebar's "Working" shelf lists them.

/** What {@link createWorkingSection} needs from the rest of the window. */
export interface WorkingSectionDeps {
  /** Every server's browser model, the dialog's own. */
  readonly machines: Machines;
  /** The window's pins: a pinned session lists under Pinned only, and a row's button pins it. */
  readonly pins: Pins;
  /** Opens the session browser. */
  readonly browse: () => void;
  /** Opens a row's session focused, keeping the side tab on screen there. */
  readonly open: OpenSession;
}

/** Creates the Working section. Call it once in setup. */
export function createWorkingSection(_win: Win, _deps: WorkingSectionDeps): Section {
  return { render: () => null };
}
