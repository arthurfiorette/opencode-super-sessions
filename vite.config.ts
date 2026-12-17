import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// The OpenCode Desktop plugin (`./gui-experimental`): a Psychoscript plugin folder in dist/gui.
// The app loads plain CommonJS with no node_modules, so src/gui bundles into one init.js that
// keeps only the modules the app provides (`@opencode/plugin`, `@opencode/ui`) external. The
// folder also holds plugin.toml, the English catalog and the octicons as icons/*.svg.

const OUT = 'dist/gui';

/** The SVG of an octicon from its 16px path data, drawn with `currentColor` as the app tints icons. */
function octicon(paths: readonly string[]): string {
  const body = paths.map((d) => `<path fill="currentColor" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">${body}</svg>\n`;
}

/** Writes the plugin folder's files besides init.js. */
function pluginFolder(): Plugin {
  return {
    name: 'super-sessions-gui-folder',
    writeBundle() {
      const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
      const toml = readFileSync('src/gui/plugin.toml', 'utf8').replace(
        '{{version}}',
        manifest.version
      );
      writeFileSync(`${OUT}/plugin.toml`, toml);
      mkdirSync(`${OUT}/locales`, { recursive: true });
      writeFileSync(`${OUT}/locales/en.json`, readFileSync('src/gui/locales/en.json'));
      mkdirSync(`${OUT}/icons`, { recursive: true });
      const icons = JSON.parse(readFileSync('src/gui/octicons.json', 'utf8')) as Record<
        string,
        string[]
      >;
      for (const [name, paths] of Object.entries(icons)) {
        writeFileSync(`${OUT}/icons/${name}.svg`, octicon(paths));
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
    minify: false,
    outDir: OUT,
    rollupOptions: {
      external: ['@opencode/plugin', '@opencode/ui'],
      output: { exports: 'default' }
    },
    sourcemap: false,
    target: 'es2022'
  },
  plugins: [pluginFolder()]
});
