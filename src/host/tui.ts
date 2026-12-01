import type { Plugin } from '@opencode/plugin/tui';

// Where the host TUI lets the plugin draw, and what the browser reads from its renderer. Slot
// names are plain strings in the plugin types, so a renamed slot only shows as a missing overlay,
// banner or sidebar section; test/contract/tui.test.ts drives the real TUI through the first two.
// No OpenTUI import: `./tui` loads this from Node. Line numbers refer to the OpenCode repository
// at v2.4.0.

/** Slots the plugin appends to. */
export const SLOTS = {
  /** After the route inside the main column, where the browser overlay draws (packages/tui/src/app.tsx:1482). */
  app: 'app',
  /** Above the composer of a session, with `{ sessionID }` as input (packages/tui/src/routes/session/index.tsx:1609). */
  composerTop: 'session.composer.top',
  /** The session sidebar, where the built-in sections append too (packages/tui/src/feature-plugins/sidebar/todo.tsx:54). */
  sidebar: 'sidebar.content'
} as const;

/**
 * Whether the focused editor, the composer while a session shows, holds text. The host's keymap
 * reads the same renderer field to let typed keys reach the editor
 * (packages/tui/src/context/keymap.tsx:94).
 */
export function editorHasText(context: Plugin.Context): boolean {
  return (context.renderer.currentFocusedEditor?.plainText.length ?? 0) > 0;
}

/** The plugin router, whose types the package does not export by name. */
type Router = Plugin.Context['ui']['router'];

/**
 * The Home route with `text` in its composer, unsent, at the location of `current` when that is
 * Home already, such as right after the host's "New session" (NEW_SESSION in ./keymap.ts).
 *
 * The plugin types Home as `{ type: 'home' }`, but `router.navigate` hands the destination to the
 * host's router as it is (packages/tui/src/plugin/api.tsx:237-243 at v2.4.3), which stores it
 * whole (packages/tui/src/context/route.tsx:41-43). The host's Home route carries an optional
 * `location` and `prompt` (route.tsx:7-12), and Home sets its composer to `prompt` each time it
 * changes, replacing the composer's text (packages/tui/src/routes/home.tsx:64-69). The prompt
 * takes the shape of the host's `emptyPrompt` (packages/tui/src/prompt/history.tsx:41).
 * test/contract/tui.test.ts checks the text reaches the real composer.
 */
export function homeWithPrompt(
  current: ReturnType<Router['current']>,
  text: string
): Parameters<Router['navigate']>[0] {
  const stored =
    current.type === 'home' ? (current as { readonly location?: object }).location : undefined;
  const prompt = { text, files: [], agents: [], skills: [], pasted: [] };
  // A copy: `current` is the host's route store, which the navigation reconciles in place.
  const route =
    stored === undefined
      ? { type: 'home', prompt }
      : { type: 'home', location: { ...stored }, prompt };
  // The extra fields are the host's, not the plugin type's; see above.
  return route as Parameters<Router['navigate']>[0];
}
