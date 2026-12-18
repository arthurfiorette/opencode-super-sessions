import type { Win } from '../kit/window.js';
import type { Pins } from '../pins.js';
import type { RefsStore } from '../refs-store.js';
import type { Machines } from './machines.js';

// The session browser: a dialog over the window with every machine's sessions by view, a search,
// a preview and the project picker.

/** What {@link addBrowser} needs from the rest of the window. */
export interface BrowserDeps {
  readonly refs: RefsStore;
  /** Every server's browser model. */
  readonly machines: Machines;
  /** The window's pins, which Active lists first and `alt+f` toggles. */
  readonly pins: Pins;
}

/** What the rest of the window does with the browser. */
export interface BrowserControls {
  /**
   * Opens the browser over the routed session. While it is open this does nothing, so its keys
   * never stack a second one or reach a command under it.
   */
  open(): void;
}

/** Adds the browser's dialog. Call it once in setup. */
export function addBrowser(_win: Win, _deps: BrowserDeps): BrowserControls {
  return { open: () => {} };
}
