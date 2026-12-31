import { ui } from '../kit/host.js';

// The two edges the side tab's user drags: the divider between Work and the shelves, and the
// side region's own edge (edge.ts). The app's dividers answer no double click: `ui.splitPane`
// tells the plugin only of a new size, and the region's edge ignores one
// (`resize_handle` in packages/desktop/features/panels/src/view/mod.rs:168-233 at v2.6.7). A
// box's `onDrag` does hear a press that moves nothing, as a `down` and an `up`, so both edges are
// boxes of the plugin's.

/** The most time between the two clicks of a double click, in milliseconds. */
const DOUBLE_CLICK = 500;
/** How far a click may move, in points. */
const STILL = 3;

/** What a drag of an edge does; each distance is from where the drag started, in points. */
export interface EdgeDrag {
  down(): void;
  move(dx: number, dy: number): void;
  /** The pointer let go after moving, or the drag was called off, as by Escape. */
  up(dx: number, dy: number, cancelled: boolean): void;
  doubleClick(): void;
}

/**
 * Reads an edge's `onDrag` events: a press that stays in place is a click, two of them in a row
 * are a double click, and anything else is a drag. Call it once per edge in setup, since a double
 * click spans two gestures.
 */
export function edgeDrag(edge: EdgeDrag): (event: UiEvent) => void {
  let moved = false;
  let clickedAt = Number.NEGATIVE_INFINITY;
  return (event) => {
    const dx = event.dx ?? 0;
    const dy = event.dy ?? 0;
    if (event.phase === 'down') {
      moved = false;
      edge.down();
      return;
    }
    // Under the threshold nothing moves, so a double click never nudges the edge first.
    if (Math.abs(dx) > STILL || Math.abs(dy) > STILL) moved = true;
    if (event.phase === 'move') {
      if (moved) edge.move(dx, dy);
      return;
    }
    if (event.phase !== 'up') return;
    if (moved || event.cancelled === true) {
      clickedAt = Number.NEGATIVE_INFINITY;
      edge.up(dx, dy, event.cancelled === true);
      return;
    }
    const now = Date.now();
    const double = now - clickedAt <= DOUBLE_CLICK;
    // A third click starts over.
    clickedAt = double ? Number.NEGATIVE_INFINITY : now;
    if (double) edge.doubleClick();
  };
}

/** The divider's height: the app's own, a band with a 1-point rule in its middle. */
export const DIVIDER = 6;

/**
 * The divider between two panes of the tab, one above the other. `step` moves it by that many
 * points, down when positive, for Shift and an arrow, the keys of the app's dividers.
 */
export function divider(
  view: View,
  input: {
    readonly key: string;
    readonly dragging: boolean;
    readonly onDrag: (event: UiEvent) => void;
    readonly step: (points: number) => void;
  }
): UiNode {
  const fill = input.dragging ? 'border-focus' : 'border-weak';
  return ui.frame(
    {
      key: `${input.key}:keys`,
      w: 'full',
      shrink: false,
      focusable: true,
      keys: ['shift+ArrowUp', 'shift+ArrowDown'],
      onKey: view.Handler((event) => input.step(event.keyName === 'shift+ArrowUp' ? -16 : 16))
    },
    [
      // Not on the frame, which takes `onDrag` and never runs it (tried in OpenCode Desktop 2.6.7).
      ui.box(
        {
          key: input.key,
          w: 'full',
          h: DIVIDER,
          center: true,
          cursor: 'row-resize',
          onDrag: view.Handler(input.onDrag)
        },
        [ui.box({ key: 'rule', w: 'full', h: 1, fill })]
      )
    ]
  );
}
