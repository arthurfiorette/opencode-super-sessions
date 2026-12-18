import type { ShownPin } from '../pins.js';

// What the side tab's sections share: each is made once in setup, keeps its own state there, and
// draws on every render of the tab.

/** One section of the side tab. */
export interface Section {
  /**
   * The section's node for the session the tab shows, or null to leave the section out. Called
   * on every redraw: wrap what it builds in `view.Memo` with a key of the section's own.
   */
  render(view: View, props: PanelProps): UiNode | null;
}

/** Opens a session from one of the tab's rows, keeping the tab on screen in it. */
export type OpenSession = (target: { server: string; id: string }) => void;

/** Opens a pin as a Working row opens its session. */
export type OpenPin = (pin: ShownPin) => void;
