import { z } from 'zod';

// The schema of the `colors` option, apart from ./look.ts so the Desktop plugin, which bundles
// look.ts and cannot run zod, never loads it.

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
