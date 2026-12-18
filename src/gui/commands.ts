import type { Win } from './kit/window.js';
import type { Pins } from './pins.js';
import type { SideControls } from './side/index.js';

// The window's commands, for the palette and their keys: the session browser, the pin slots and
// the pin toggle.

/** What {@link addCommands} needs from the rest of the window. */
export interface CommandDeps {
  /** Opens the session browser. */
  readonly browse: () => void;
  readonly pins: Pins;
  /** The side tab, which opens a pin's session as its rows do. */
  readonly side: SideControls;
}

/** Adds the window's commands. Call it once in setup. */
export function addCommands(_win: Win, _deps: CommandDeps): void {}
