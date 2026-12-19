import { ui } from '../kit/host.js';

// The browser's few colors no semantic token holds, each the value of the old GUI's style sheet
// (src/gui/browser/browser.css of plugin 0.14.1) in the dark and the light theme, and the
// parts it drew that the app's components draw another way: the title's gradient and the key
// chips of the footer.

/** A color for the dark and the light theme. */
type Pair = readonly [dark: string, light: string];

/**
 * A row under the pointer that is not the selected one: half the app's hover overlay
 * (`color-mix(in srgb, var(--v2-overlay-simple-overlay-hover) 50%, transparent)`).
 */
const ROW_HOVER: Pair = ['#ffffff08', '#00000005'];

/**
 * The dim over the browser while the project picker shows: the app's dialog scrim over the old
 * browser, measured as black at 60% in dark and 40% in light.
 */
const SCRIM: Pair = ['#00000099', '#00000066'];

/**
 * The hairline around the list's island: the ring of the app's raised elevation
 * (`--v2-elevation-raised`, white at 16% in dark, black at 14% in light), which the plugin
 * `raised` shadow does not draw. The alphas are tuned so the app's half-point border lands on the
 * old ring's measured pixels (#2e2e2e over #080808, #d6d6d6 over #fafafa); no border token does.
 */
const ISLAND_RING: Pair = ['#ffffff1c', '#0000002a'];

/** The title's gradient, from the theme's warning color to orange (`--ss-title-end`). */
const TITLE: readonly [Pair, Pair] = [
  ['#f2cf76', '#cb9f34'],
  ['#fe8019', '#af3a03']
];

/** One of the pairs in the window's theme. */
const pick = (view: View, pair: Pair): Color => ui.hex(pair[view.dark ? 0 : 1]);

/** The fill of a row under the pointer that is not the selected one. */
export const rowHover = (view: View): Color => pick(view, ROW_HOVER);

/** The hairline around the list's island. */
export const islandRing = (view: View): Color => pick(view, ISLAND_RING);

/** The dim over the browser while the picker shows. */
export const scrim = (view: View): Color => pick(view, SCRIM);

/** `#rrggbb` as its three channels. */
function channels(hex: string): number[] {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
}

/** The color `t` (0 to 1) of the way from `from` to `to`, mixed in sRGB as CSS mixes them. */
function mix(from: string, to: string, t: number): string {
  const a = channels(from);
  const b = channels(to);
  return `#${a
    .map((value, index) =>
      Math.round(value + ((b[index] ?? value) - value) * t)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

/**
 * The browser's title in its gradient. A text takes one color, so each character takes the
 * gradient's color at its middle, which at this size reads as the old title's fill.
 */
export function gradientTitle(view: View, key: string, text: string): UiNode {
  const from = TITLE[0][view.dark ? 0 : 1];
  const to = TITLE[1][view.dark ? 0 : 1];
  const chars = Array.from(text);
  return ui.rich(
    chars.map((char, index) => ({
      text: char,
      color: ui.hex(mix(from, to, (index + 0.5) / chars.length))
    })),
    { key, size: 14, weight: 600, lineHeight: 16, noWrap: true, role: 'heading', label: text }
  );
}

/** How a key of a chord reads on its chip, by platform. */
const KEY_NAMES: Record<'macos' | 'other', Record<string, string>> = {
  macos: { ctrl: '⌃', alt: '⌥', shift: '⇧', mod: '⌘', cmd: '⌘', meta: '⌘' },
  other: { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', mod: 'Ctrl', cmd: 'Ctrl', meta: 'Meta' }
};

/**
 * A chord as the old footer's key chips drew it: one chip per key on the app's layer-03, 14
 * points tall with 2-point corners, the key in 11-point medium muted capitals, "ENTER" spelled out.
 * `ui.keybind` draws the app's newer chips and takes no style. The side tab's chips
 * (`keyChips` in src/gui/side/shelf.ts) match a different old look, 12-point keys as the app names
 * them instead of small capitals, and take the app's binding labels rather than chords.
 */
export function keyChips(chord: string, platform: string): UiNode {
  const names = KEY_NAMES[platform === 'macos' ? 'macos' : 'other'];
  const keys = chord.split('+').map((part) => (names[part.toLowerCase()] ?? part).toUpperCase());
  return ui.row(
    { role: 'img', label: keys.join(' '), gap: 2, align: 'center', shrink: false },
    keys.map((name, index) =>
      ui.row({ key: `${index}`, h: 14, px: 4, radius: 2, center: true, fill: 'surface-3' }, [
        ui.text(name, {
          size: 11,
          weight: 530,
          lineHeight: 11,
          tracking: 0.05,
          color: 'text-muted',
          noWrap: true
        })
      ])
    )
  );
}
