import type { en } from '../en.js';

// The window's copy. The English catalog in ../en.ts is the source of every key, and the build
// writes it to `locales/en.json` of the plugin folder, where the app reads it: `I18n.T` falls
// back to it for a language the plugin has no catalog for.

/** A key of the English catalog. */
type CatalogKey = keyof typeof en;

/**
 * A message with plural forms, named without its form: the catalog holds `<key>.one` and
 * `<key>.other`, and `I18n.T` picks by the number passed as `count`.
 */
type PluralKey = CatalogKey extends infer Key
  ? Key extends `${infer Base}.other`
    ? Base
    : never
  : never;

/** A message the window can ask for. */
export type MessageKey = CatalogKey | PluralKey;

/** Reads a message, with `{{name}}` placeholders filled from `args`. */
export type Translate = (key: MessageKey, args?: Record<string, string | number>) => string;

/** The {@link Translate} of a window, over the app's `I18n` service. */
export function translator(i18n: Pick<I18nService, 'T'>): Translate {
  return (key, args) => i18n.T(key, args);
}
