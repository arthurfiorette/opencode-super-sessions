import { z } from 'zod';

// The `colors` option's schema, apart from `src/refs/look.ts` so the Desktop window can load that
// without zod.

const hex = z.string().regex(/^#[0-9a-f]{6}$/i, { message: 'Use a #rrggbb color.' });
const color = z.union([hex, z.strictObject({ dark: hex, light: hex })]);

/** The `colors` option: a color per ref state, one for both modes or one per mode. */
export const colorsSchema = z.strictObject({
  open: color.optional(),
  draft: color.optional(),
  merged: color.optional(),
  closed: color.optional(),
  completed: color.optional(),
  not_planned: color.optional()
});

export type StateColors = z.output<typeof colorsSchema>;

/**
 * The `colors` option as the Desktop GUI gets it, unparsed from the plugin's options. A value
 * that does not parse counts as no override: the server plugin already warns about it.
 */
export function parseColors(value: unknown): StateColors {
  const parsed = colorsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}
