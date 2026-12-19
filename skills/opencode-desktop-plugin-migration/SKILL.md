---
name: opencode-desktop-plugin-migration
description: Port an OpenCode Desktop plugin GUI from the Electron app (OpenCode Desktop 2.5 and older, `@opencode/plugin/gui`, SolidJS and CSS, one CommonJS window bundle) to the native app of OpenCode 2.6 and newer (a plugin folder with `plugin.toml` and `init.js`, render functions returning `ui.*` nodes, no DOM, no CSS). Use this whenever a plugin's Desktop part stopped loading after OpenCode 2.6, a package's `./gui-experimental` export still points at a `.cjs` file, someone asks to migrate, port or rewrite a Desktop GUI plugin for the new app (Rune, Psychoscript, `plugin.toml`, `defineWindow`), or asks why a ported plugin looks or behaves differently from the old one. Also use it when writing a new native Desktop plugin, for the build, test and host facts.
---

# Porting an OpenCode Desktop plugin to the native app

OpenCode 2.6 replaced the Electron Desktop app with a native one. A plugin's window code no longer runs in a browser: there is no DOM, no CSS, no SolidJS and no `@opencode/plugin/gui`. A port is a rewrite of the view layer on a different model, with the data logic kept. This skill is the order of work and the traps, taken from a full port of a large plugin (a dialog, a side panel, header slots, a composer pill, commands, stores, RPC to a server plugin).

Facts below were read at OpenCode v2.6.4. The app moves fast: verify a fact against the version you port to before you lean on it, and record what you rely on with a link to the host source line.

## What changed

- The server lists a package's Desktop part only when `./gui-experimental` resolves to a `plugin.toml` inside the package. A `.cjs` export is ignored with a warning.
- The app reads a folder: `plugin.toml`, `init.js`, `locales/*.json`, `icons/**/*.svg`, each file under 2 MiB. It runs `init.js` as CommonJS in its own script engine, which provides `@opencode/plugin` and `@opencode/ui` and nothing from `node_modules`.
- The first run asks the user to enable the plugin. The approval is tied to the hash of the folder's files, so every update asks again.
- Types and the manifest schema ship in `@opencode/plugin/gui-experimental/{opencode.d.ts,plugin.schema.json}`. Docs are in the OpenCode repository: `packages/desktop/crates/opencode-plugin-spec/docs/{writing-a-plugin,api}.md`. The app's own plugins (`packages/desktop/plugins/*`) and the samples next to the docs show the idioms.
- The app does not migrate a third-party plugin's stores from the Electron app. Users start empty.

## Order of work

The order matters more than any single step. The port this skill comes from did steps 2 and 3 late, and paid for it with a first pass that worked but looked wrong everywhere.

1. **Pin and read.** Pin every `@opencode/*` dependency to one exact version. Read `writing-a-plugin.md` in full and skim `api.md`. Read OpenCode's source with `git show <tag>:<path>` in a clone, without checking it out.
2. **Capture the old GUI running**, before any code: screenshots of every surface and state in dark and light, plus computed styles. See `references/reference-capture.md`. The old CSS alone is not enough, because it leans on the old app's variables and components, whose values you cannot see in the source.
3. **Inventory the old GUI** into a parity list: every surface, state, key, tooltip, store, command, and every CSS rule that overrides a host component (a dialog grown to the window is invisible in the component tree). Each item ends as ported, changed with a reason, or dropped with a reason. This list is what you report to the user at the end.
4. **Probe the engine** for anything the docs leave open: write a throwaway plugin folder that draws facts as text, run the app headless with `--plugin-dir`, read the result from `--tree`. Minutes, not hours.
5. **Foundation first, alone**: build, manifest, the window's own TypeScript program, entry wiring, one finished surface as the pattern, the test harness, the headless real-app run. See `references/build-and-test.md`.
6. **Features in parallel** on top of the foundation, one worktree and branch each, with file ownership stated. Behavior and structure first.
7. **Restore the look against the reference**, surface by surface, comparing pictures pair by pair in both themes. See "Keeping the old look".
8. **Review seams, write docs, tell the user what changed** (see the release checklist at the end).

## Concept map

| Old (`@opencode/plugin/gui`, Solid)                      | New (plugin folder)                                                                                                                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Plugin.define({ setup(ctx) })`, ESM bundled to one CJS  | `module.exports = plugin.defineWindow((ctx) => {...})` in `init.js`, with `require('@opencode/plugin')` and `require('@opencode/ui')`                                      |
| JSX components, signals, memos, effects                  | render callbacks returning `ui.*` nodes, state in closures, `view.Memo(key, version, build)`, redraw by `ctx.CreateSignal().Fire()`                                        |
| CSS files, class names, host selectors                   | node props (`gap`, `pad`, `hover`, `color`), semantic color tokens, host components (`ui.button`, `ui.field`, `ui.virtualList`)                                            |
| `ctx.add(Slot/Panel/Command/ComposerPill/MenuItem, ...)` | `ctx.AddSlot/AddPanel/AddCommand/AddComposerPill/AddMenuItem/AddDialog/AddPopover(...)`                                                                                    |
| `ctx.stores.x` with a schema                             | `[[stores]]` in `plugin.toml`, then `Store.Value(name, default)` with `Get/Set/Version/Changed`                                                                            |
| `i18n: { en }`                                           | `locales/en.json` in the folder, `I18n.T(key, args)`, plurals as `key.one` and `key.other` with `count`                                                                    |
| `icons: { name: svg }`                                   | `icons/<name>.svg` in the folder                                                                                                                                           |
| `server.client`, `client.rpc(Contract)`                  | `Server.RequestAsync(method, path, body, options)` and `Server.RpcAsync(rpcId, method, input, options)`, which need `capabilities = ["server-write"]` for anything but GET |
| live data (`server.data.on`, `server.data.session.*`)    | `Server.OnEvent(prefix, { allServers })`, `Sessions.Get/List/Routed/Changed`                                                                                               |
| `ServerRef`                                              | `Servers.List()` returning `ServerInfo` with `key` (`local` for the app's own server), plus `Servers.Health(key)`                                                          |
| `ctx.tabs`, `ctx.layout`, `ctx.dialogs`, `ctx.toast`     | `Tabs`, `Layout`, `Dialog`, `Toast` services                                                                                                                               |
| DOM key listeners                                        | commands with `bind`, `ui.frame` `onKey`, `ui.field` `keys`                                                                                                                |
| `AbortSignal` on a request                               | none: a timeout in seconds, and you drop late answers yourself                                                                                                             |
| `Intl`, `toLocale*`                                      | `I18n.Date/RelativeDay/RelativeTime/Number/List`                                                                                                                           |
| happy-dom tests of the bundle                            | Node tests of the built `init.js` under a fake app, plus the real app run headless                                                                                         |

## The window model

There is no reactivity. Get this right in the foundation and every feature follows it.

- The app runs the setup once per window and again after a reload. Keep it synchronous and keep all state inside it. Make every part a factory called once in setup.
- Whatever holds state exposes `version(): number`, which moves on each change, and fires a signal made with `ctx.CreateSignal()` so the window redraws.
- A render callback is synchronous, runs on every redraw, and must not start a request. Defer with `task.defer`.
- Wrap what a render builds in `view.Memo(key, version, build)`. The version must include every input of `build`: each store's version, the props read, `view.dark`, the minute when ages are drawn. A missed input shows stale content, and handlers made inside the memo are as stale as the memo. This is the most common bug of a port.
- Every pressable or stateful node needs a stable `key`, unique among its siblings. Two lists on one surface need different key prefixes.
- A render cannot signal that it left the screen. Lifecycles that Solid tied to a component (subscribe on mount, release on cleanup) need another owner, such as the list of open tabs.
- `Server.RequestAsync` and `Server.RpcAsync` never reject. Check `ok`. An answer for a selection the user already left must be dropped by you.

Give every part one small object with the context, the services, the options, a typed `t(key, args)`, the RPC caller, the event stream and an HTTP client per server. Features then never touch the raw context, and the test harness fakes one thing.

## Keep these out of the bundle

The engine has no `Intl`, `Proxy`, `Reflect`, `globalThis`, `window`, `document`, `navigator`, `process`, `fetch`, `queueMicrotask`, `performance`, storage globals, `WeakRef`, or `Symbol()` and `Symbol.for`. Many libraries touch one of them at import time. Schema libraries (zod, effect), a generated TypeScript client and anything importing `node:*` must not reach `init.js`.

- Split shared modules so the window imports only schema-free ones. `import type` is free.
- Give the window its own TypeScript program with no DOM and no Node.js types, so a missing global is a type error.
- Guard the import graph with a unit test that walks from the window entry and fails on a forbidden module.
- Evaluate the built bundle in tests with those globals undefined.

`references/host-facts.md` has the full lists.

## Keeping the old look

A port that uses the new app's components and tokens by their names comes out consistent with the app and unlike the old GUI. Decide with the user which one wins. If the old look wins:

- **Tokens moved.** A token of the same name can be another color. At v2.6.4 `text-base` is a grey, dimmer than `text-muted` in dark, and the old base text is `text-chrome`. Before styling, build a table of every token you use with its hex in dark and in light, and match each old computed color to a token by value. Use a literal pair chosen by `view.dark` only when no token matches, in one module, with a comment naming the old variable.
- **Hierarchy is what users notice.** What was bright, strong, muted and faint must be the same four levels. Sizes and weights come second, spacing third.
- **Host components mostly cannot be restyled.** When the old look differs (tabs with plain counts, key chips, 20-point icon buttons), build the control from rows with `role`, `selected` and press handlers, and keep the keyboard behavior and the tests.
- **Measure in the pictures.** A container's computed style does not show what a nested host component drew. Compare text widths between the old and the new picture to find the real size.
- **Compare pair by pair**, same window size and scale, both themes, each state. Read sizes and colors from the headless run's `--tree` dump instead of judging hex values by eye.
- Expect limits and report them: no gradient text (color each character through `ui.rich`), underline only on a `ui.rich` segment, one dialog per plugin (a second layer is a popover with no surface or scrim of its own), dialog sizes that jump from 880 wide to the full window, a panel `width` the app ignores.

## Tests

Two layers, and both are needed.

- **Node tests of the built folder** through a harness that evaluates `init.js` as the app does: a `require` that hands out fakes of the two host modules, the missing globals undefined, a context and services that record what the window asks for. Make the fakes keep the rules a mistake trips over: a memo with an unchanged version is not built again, a store or capability the manifest does not declare is refused, messages come from the built catalog, a service the fake lacks throws with its name. Tests then press nodes and read the tree. Test behavior that is costly or silent when broken (what is asked of a server and when, stale answers, destructive actions), never layout.
- **The real app, headless**: `OpenCode --plugin-dir <folder> --server <url> --live --at <seconds> --snap out.png --tree out.txt [--script input.json]` against a real `opencode serve` on demo data. This is the only place looks, keys and host behavior are true. The harness can agree with your code and both be wrong about the app.

Host assumptions (routes, payload shapes, command ids, chords) go in one module with a link to the host source line, and get a contract test against a real server where a server can show them.

## Working with several agents

- One integration branch that only the coordinator commits to. Each agent gets a worktree and branch cut from it, a stated set of files, and the plan's path in its prompt.
- Agents add options to shared drawing helpers with unchanged defaults, never change a default. Expect a merge conflict there, and after merging look for two helpers that do one thing.
- The user's live build comes from a separate worktree rebuilt only at merges, since each change makes the app ask for approval again.
- Keep the plan and notes in a folder only the coordinator writes, give each agent its own scratch folder, and keep a second copy. Shared scratch folders get deleted.
- Never let an agent launch an app or a service against the user's real data folders without proof of isolation first.

## Release checklist for the user

Tell the user each of these that applies, in the release notes, not buried in docs:

- The Desktop part needs OpenCode Desktop 2.6 or newer. Older Desktop shows none of it.
- Desktop asks to enable the plugin on first load and after each update.
- Stored state from the old app (pins, preferences) is not carried over. Old values sit in the old app's `drafts.sqlite`, table `state`, key `plugin.<id>.<store>`, if you choose to help a user move them by hand.
- Keys that changed. On macOS, Option plus a letter cannot reach a plugin while its field has focus. F-keys cannot be handed to a field at all.
- Every parity item that changed or was dropped, with the reason.
- Shortcuts of the app that the plugin now takes over, and shortcuts of the app that win over the plugin's.

## References

- `references/host-facts.md`: engine globals, services, keys, panels, dialogs, tokens and other facts found at v2.6.4, with host source locations. Read it before designing a surface and when something behaves oddly.
- `references/build-and-test.md`: the build config, the manifest, the window's TypeScript program, the harness design, headless flags and input scripts.
- `references/reference-capture.md`: running the old Electron app in isolation for screenshots and computed styles, and the three documents to produce.
- `scripts/iface.mjs`: prints an interface of `opencode.d.ts` by name, with or without docs.
- `scripts/texts.mjs`: prints the texts of a `--tree` dump with their rects and colors.
