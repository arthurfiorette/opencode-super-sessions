// The two modules the app hands a plugin, loaded the way the app's own plugins load them: plain
// `require` calls, which the bundle keeps as they are. An `import` would reach them through the
// bundler's interop helpers, which copy the module's properties onto a new object and so depend
// on how the app's engine exposes a host object.

/** `@opencode/ui`: the builders of the nodes a render returns. */
export const ui: UiLibrary = require('@opencode/ui');

/** `@opencode/plugin`: defines the plugin's halves. */
export const plugin: PluginLibrary = require('@opencode/plugin');
