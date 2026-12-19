import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { en } from './src/gui/en.js';
import { OCTICON_NAMES, octiconFile, octiconSvg } from './src/gui/octicons.js';

// The OpenCode Desktop plugin (`./gui-experimental`): a plugin folder in dist/gui, which the
// server half's host reads and hands to the app (packages/core/src/plugin/module.ts:181-183 at
// v2.6.4). The app runs CommonJS in its own engine with no node_modules, so src/gui bundles into
// one init.js that keeps only the modules the app provides external. Beside it go the manifest,
// the English catalog and the octicons, the only other files the app reads from the folder.

const OUT = 'dist/gui';

/** Writes the plugin folder's files other than init.js. */
function pluginFolder(): Plugin {
  return {
    name: 'super-sessions-plugin-folder',
    writeBundle() {
      const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
      // The app keys its approval of the plugin to the folder's bytes, version included.
      // The `#:schema` line serves TOML editors only (writing-a-plugin.md:44 in packages/desktop/
      // crates/opencode-plugin-spec/docs at v2.6.4), and its path leads nowhere in the package.
      const toml = readFileSync('src/gui/plugin.toml', 'utf8')
        .replace(/^#:schema .*\n/m, '')
        .replace('{{version}}', manifest.version);
      writeFileSync(`${OUT}/plugin.toml`, toml);
      mkdirSync(`${OUT}/locales`, { recursive: true });
      writeFileSync(`${OUT}/locales/en.json`, `${JSON.stringify(en, null, 2)}\n`);
      mkdirSync(`${OUT}/icons`, { recursive: true });
      for (const name of OCTICON_NAMES) {
        writeFileSync(`${OUT}/icons/${octiconFile(name)}.svg`, octiconSvg(name));
      }
    }
  };
}

export default defineConfig({
  build: {
    emptyOutDir: false,
    lib: {
      entry: 'src/gui/index.ts',
      fileName: () => 'init.js',
      formats: ['cjs']
    },
    // Readable in the app's plugin console and in a bug report, and far under the 2 MiB a file
    // of a plugin may have.
    minify: false,
    outDir: OUT,
    rollupOptions: {
      external: ['@opencode/plugin', '@opencode/ui'],
      // `module.exports = plugin.defineWindow(...)`, as the app reads an entry module.
      output: { exports: 'default' }
    },
    sourcemap: false,
    // The newest syntax the app's engine is documented to take (writing-a-plugin.md, section 9).
    target: 'es2021'
  },
  plugins: [pluginFolder()]
});
