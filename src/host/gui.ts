import type { PluginInfo } from '@opencode/client';

// What the package assumes about how OpenCode loads its Desktop plugin. Line numbers refer to the
// OpenCode repository at v2.6.1. test/contract/server.test.ts reads the plugin listing through
// these accessors; the plugin itself is not checked against a host, since only the desktop app
// runs it.

/**
 * The package export the server resolves as the plugin's Desktop half. Since 2.6.0 it must name a
 * Psychoscript `plugin.toml`: a `.cjs` or `.js` target is a legacy Electron bundle, which the
 * server logs and skips (`classifyGui` in packages/plugin/src/host.ts:133, `loadGui` in
 * packages/core/src/plugin/module.ts:199). The manifest's folder must sit inside the package
 * (module.ts:213).
 */
export const GUI_EXPORT = './gui-experimental';

/** Whether the server lists a plugin with a Desktop half the app loads (see {@link GUI_EXPORT}). */
export function shipsGui(plugin: Pick<PluginInfo, 'features'>): boolean {
  return plugin.features.gui === true;
}
