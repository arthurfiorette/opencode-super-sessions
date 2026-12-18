import { ui } from './kit/host.js';

// The mark of a running session, drawn by the browser's rows and the side tab's shelves. The old
// Desktop GUI drew the app's dotted activity glyph in the warning yellow. No plugin node draws
// that glyph at v2.6.4: `ui.loader` is a gray ring that takes no color, and the `dot-grid` icon
// is three dots in a line.

/** The dots on a side of the grid. */
const DOTS = 5;
/** A dot's size and the grid's pitch, as parts of the mark's side. */
const DOT = 1.5 / 14;
const PITCH = 2.5 / 14;

/**
 * A grid of dots in the warning yellow that blink out of step, each on its own period, so the
 * grid shimmers as the glyph's sweep does. `size` is the mark's side in points.
 */
export function activityMark(size = 14): UiNode {
  const dot = size * DOT;
  const pitch = size * PITCH;
  const start = (size - ((DOTS - 1) * pitch + dot)) / 2;
  const dots: UiNode[] = [];
  for (let row = 0; row < DOTS; row++) {
    for (let col = 0; col < DOTS; col++) {
      // Spreads the periods so neighbours never blink together.
      const step = (row * 3 + col * 7) % 11;
      dots.push(
        ui.box({
          key: `dot:${row}:${col}`,
          pin: { left: start + col * pitch, top: start + row * pitch },
          w: dot,
          h: dot,
          radius: 0.4,
          fill: 'status-warning',
          loop: `blink:${(0.9 + step * 0.13).toFixed(2)}:0.2`
        })
      );
    }
  }
  return ui.box({ key: 'mark', w: size, h: size }, dots);
}
