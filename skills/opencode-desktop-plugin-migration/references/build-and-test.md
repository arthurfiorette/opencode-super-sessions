# Build and test

## Package layout

```
src/gui/            window code, its own TypeScript program
  index.ts          export default plugin.defineWindow((ctx) => {...})
  plugin.toml       manifest template, version filled in by the build
  kit/host.ts       the only place that requires the host modules
  globals.d.ts      probed globals the app's types do not name
dist/gui/           what the app reads
  plugin.toml
  init.js
  locales/en.json
  icons/*.svg
```

`package.json`:

```json
{
  "exports": {
    "./gui-experimental": "./dist/gui/plugin.toml"
  }
}
```

Test the packed tarball, not the working tree: the export must resolve to the manifest, and `dist/gui` must hold the four kinds of files and nothing stale.

## Manifest

```toml
#:schema ../../node_modules/@opencode/plugin/gui-experimental/plugin.schema.json
id = "my-plugin"
name = "My plugin"
version = "{{version}}"
contract = "1.22"
entry = "init.js"
# Needed for Server.RpcAsync and for any request that is not a GET.
capabilities = ["server-write"]

[[stores]]
name = "prefs"
scope = "global"
```

The `id` is the server plugin's id when the window calls its RPC. Take `contract` from the schema of the version you pin.

## Vite

Library mode, one CommonJS file, host modules external:

```ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { en } from './src/gui/en.js';

const OUT = 'dist/gui';

/** Writes the plugin folder's files other than init.js. */
function pluginFolder(): Plugin {
  return {
    name: 'plugin-folder',
    writeBundle() {
      const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
      const toml = readFileSync('src/gui/plugin.toml', 'utf8').replace('{{version}}', version);
      writeFileSync(`${OUT}/plugin.toml`, toml);
      mkdirSync(`${OUT}/locales`, { recursive: true });
      writeFileSync(`${OUT}/locales/en.json`, `${JSON.stringify(en, null, 2)}\n`);
      // Icons: write icons/<name>.svg here too.
    }
  };
}

export default defineConfig({
  build: {
    lib: { entry: 'src/gui/index.ts', fileName: () => 'init.js', formats: ['cjs'] },
    // Readable in the app's plugin console and in bug reports, and far under 2 MiB.
    minify: false,
    outDir: OUT,
    rollupOptions: {
      external: ['@opencode/plugin', '@opencode/ui'],
      // module.exports = plugin.defineWindow(...), as the app reads an entry module.
      output: { exports: 'default' }
    },
    sourcemap: false,
    target: 'es2021'
  },
  plugins: [pluginFolder()]
});
```

`kit/host.ts` holds `const plugin = require('@opencode/plugin')` and `const ui = require('@opencode/ui')` and exports both. Every other module imports from it. A plain `require` survives the bundler untouched, where an `import` of an external gets wrapped in interop helpers that copy the host's objects.

Keep the copy as a typed TypeScript object (`en.ts`) and write the JSON from it, so `t(key, args)` can be typed by the catalog.

## The window's TypeScript program

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "lib": ["ES2023"],
    "module": "Preserve",
    "moduleResolution": "Bundler",
    "noEmit": true,
    "types": []
  },
  "files": ["node_modules/@opencode/plugin/gui-experimental/opencode.d.ts"],
  "include": ["src/gui"]
}
```

No DOM library and no Node.js types, so `document`, `fetch` or `process` is a type error. Declare in `globals.d.ts` only the globals you probed and use (`URL`, `structuredClone`, timers). The main program excludes `src/gui`, and the type check runs both.

## Import guard

A unit test that walks the import graph from `src/gui/index.ts` (and from every shared module the window imports) and fails when it reaches a forbidden specifier: `node:*`, the schema libraries, the generated client's runtime, the old GUI framework, the TUI library. Type-only imports are skipped. Without this test a refactor in a shared module breaks the window months later, in the app only.

## Harness for Node tests

Tests run under `node --test` against `dist/gui`, never against source. The harness:

1. Reads `plugin.toml` for the id, capabilities and stores, and enforces them: a store that is not declared throws, a non-GET request or an RPC without `server-write` throws.
2. Evaluates `init.js` with `new Function('module', 'exports', 'require', ...missing, source)`, passing `undefined` for each global the engine lacks, and a `require` that returns the fake `@opencode/plugin` and `@opencode/ui`.
3. Fakes `ui.*` as builders that return plain objects (`{ type, props, children }`), and `view.Memo` as a cache keyed by key and version, so a stale version shows in a test as it would in the app. Virtual list rows are kept the same way by `rowVersions`.
4. Fakes each service the window uses, faithful to `api.md`, recording calls. A service or method the fake lacks throws with its name, so a new use is noticed.
5. Reads messages from the built `locales/en.json`, with the plural rule.
6. Offers helpers to render a contribution (slot, panel, dialog, pill), find nodes by key, label or text, press them, type into an editor, send a key, emit a server event, and advance fake timers.

Options worth having on `createApp`: `platform`, `keybinds`, the list of servers with their health, canned HTTP and RPC answers, `fakeTimers`.

Where a test depends on how the app behaves (which keys a focused field hands over, what `PanelState` reports), make the fake behave as the app's source does and cite the line in the harness.

## The real app, headless

The Desktop binary takes flags that render offscreen and exit:

```sh
OpenCode --server <url> --live --plugin-dir <dist/gui> --session <id> \
  --size 1440x900 --scale 2 --theme dark \
  --at 6 --snap out.png --tree out.txt [--script input.json]
```

- `OPENCODE_SERVER_PASSWORD` carries the server's password. Start a real `opencode serve` on demo data first, with its own `HOME` and `XDG_*` so the user's data is never touched.
- `--fixture assets/fixture.json --scene session` runs offline, where RPC and HTTP never answer. Enough for layout probes.
- `--at <seconds>` is when the snapshot is taken. `--snap` and `--tree` make the run headless and end it. `--plugin-index` lists what loaded, with errors. `--pointer` draws the pointer.
- `--script` replays input before the snapshot:

```json
{
  "events": [
    { "t": 3.5, "type": "key", "name": "s", "cmd": true, "shift": true },
    { "t": 4.0, "type": "type", "text": "checkout", "every": 0.03 },
    { "t": 4.6, "type": "key", "name": "Down" },
    { "t": 5.0, "type": "tap", "key": "<node key>" },
    { "t": 5.2, "type": "tap", "x": 370, "y": 20 },
    { "t": 5.4, "type": "move", "x": 700, "y": 300 },
    { "t": 5.8, "type": "scroll", "x": 500, "y": 360, "dy": 400, "dur": 0.3 },
    { "t": 6.4, "type": "drag", "key": "<split pane key>-divider", "dy": 80, "dur": 0.5 }
  ]
}
```

Prefer `key` to coordinates in `tap` and `drag`: a script that taps a point presses whatever a layout change moved there, and the run still ends with a picture.

A real macOS Option plus S arrives as `{ "name": "ß", "alt": true, "code": "KeyS", "base": "s" }`. Script it that way when you test a key, or the test passes on a key the user cannot produce.

A positive `dy` in a `scroll` event moves the content down. Scrolling toward the end of a list needs a negative `dy`.

The `--tree` file is JSON with one element per node: rect, fill, text, color, `textStyle` (size, weight, line height). `scripts/texts.mjs <tree> [filter]` prints the texts with rects and colors. Use it to check sizes and colors against the reference.

Wrap all of this in one script in the repository (`demo/start.mjs --desktop [app flags...]`), so every contributor and agent runs the same thing.

## Probing

To learn a fact the docs leave open, write a throwaway folder with a `plugin.toml` and an `init.js` that draws `typeof X` and API results as text in a slot, run it headless with `--plugin-dir`, and grep the tree. Record the fact with the version it was read at.
