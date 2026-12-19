import type { StateColors } from '../../refs/look.js';

// The plugin's options as the window reads them. The app hands the window what the user wrote in
// `opencode.json`, before any default, and the schema in src/config.ts builds on zod, which the
// window's engine cannot load. The server half already rejects options that do not parse, so the
// window only picks the few it uses and falls back to the schema's defaults.

/** The options the window uses, with the defaults of `optionsSchema` in src/config.ts. */
export interface WindowOptions {
  /** Which sessions the browser lists when it first opens. */
  readonly scope: 'project' | 'all';
  /** Whether the browser shows its preview pane. */
  readonly preview: boolean;
  /** The preview pane's share of the browser's width. */
  readonly previewWidth: number;
  /** Whether archiving a session closes its tab. */
  readonly closeTabOnArchive: boolean;
  /** Overrides of the ref state colors. */
  readonly colors: StateColors;
}

/** Whether a value is a `#rrggbb` color. */
function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/** The names of the ref states a color can override. */
const STATES = ['open', 'draft', 'merged', 'closed', 'completed', 'not_planned'] as const;

/**
 * The `colors` option: per ref state, one `#rrggbb` color or one for each mode. An entry of
 * another shape counts as no override.
 */
function readColors(value: unknown): StateColors {
  if (typeof value !== 'object' || value === null) return {};
  const input = value as Record<string, unknown>;
  const colors: StateColors = {};
  for (const state of STATES) {
    const color = input[state];
    if (isHex(color)) colors[state] = color;
    else if (typeof color === 'object' && color !== null) {
      const { dark, light } = color as Record<string, unknown>;
      if (isHex(dark) && isHex(light)) colors[state] = { dark, light };
    }
  }
  return colors;
}

/** Reads the window's options from what the app hands it as `ctx.options`. */
export function readOptions(raw: unknown): WindowOptions {
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const width = input.previewWidth;
  return {
    scope: input.scope === 'all' ? 'all' : 'project',
    preview: input.preview !== false,
    previewWidth: typeof width === 'number' && width >= 0.2 && width <= 0.7 ? width : 0.4,
    closeTabOnArchive: input.closeTabOnArchive !== false,
    colors: readColors(input.colors)
  };
}
