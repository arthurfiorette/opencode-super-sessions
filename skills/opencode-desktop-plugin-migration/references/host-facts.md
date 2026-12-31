# Host facts (OpenCode Desktop v2.6.4)

Read at tag `v2.6.4` of the OpenCode repository and probed in the real app. Paths are relative to `packages/desktop` unless they start with `packages/`. The engine (rune) is a separate repository. Check a fact against your version before relying on it.

## Contents

- Engine
- Loading and the plugin folder
- Icons
- Keys and commands
- Servers and sessions
- Panels and the side region
- Dialogs and popovers
- Drawing limits
- Color tokens
- Stores
- Smaller pitfalls

## Engine

Missing globals: `Intl`, `Proxy`, `Reflect`, `globalThis`, `global`, `self`, `window`, `document`, `navigator`, `process`, `fetch`, `queueMicrotask`, `setImmediate`, `performance`, `localStorage`, `sessionStorage`, `requestAnimationFrame`, `WeakRef`, `Symbol()` and `Symbol.for`. Only `Symbol.iterator`, `asyncIterator`, `toPrimitive` and `toStringTag` exist.

Present: classes, generators, async and await, optional chaining, `Map`, `Set`, `WeakMap`, `WeakSet`, `structuredClone`, `setTimeout`, `setInterval`, `AbortController`, `URL` (WHATWG, with setters and `searchParams`), `TextEncoder`, `TextDecoder`, `btoa`, `atob`, `crypto` (an object), `BigInt`, `Promise.allSettled`, regex named groups and lookbehind, `Object.groupBy`, `Array.prototype.toSorted`, `at`, `findLast`, stable sort.

`Date.prototype.toLocale*` and `Number.prototype.toLocaleString` return unlocalized text. Use `I18n.Date`, `I18n.RelativeDay`, `I18n.RelativeTime`, `I18n.Number`, `I18n.List`.

Use `task.defer` to leave a render, `System.RandomId()` for ids, `Store.Value` for state that must persist. `console.log` does not reach stdout in a headless run: draw the fact as text and read the tree. A throw in a render does reach it, as `plugin <id>: <error>` with the line in `init.js`, so grep a run's output for `plugin ` after every change.

## Loading and the plugin folder

- The server lists `features.gui` only when the package's `./gui-experimental` export resolves to a `plugin.toml` (`packages/core/src/plugin/module.ts:139-249`).
- The app reads `plugin.toml`, `*.js/ts/json/html/css/wgsl` and `icons/**/*.svg` three levels deep, each under 2 MiB.
- The approval is the SHA-256 of the files. Any rebuild that changes a byte asks the user again, the version line included.
- Load host modules with a plain `require`, which the bundler leaves alone. An `import` goes through interop helpers that copy host objects.

## Icons

A bare plugin icon name resolves only while the plugin's own render runs (`crates/opencode-plugin-runtime/src/ui_nodes.rs:93-95`). Virtual list rows are built outside it and draw a folder icon. Use the qualified name `<plugin id>:<icon>` everywhere (`icons.rs:731-745`). A plugin icon shadows an app icon of the same name, so prefix yours.

The app's `dot-grid` icon is three dots in a line, not the app's activity glyph.

## Keys and commands

- A focused `ui.field` passes on only the keys handed through its `keys` prop. Anything else is typed, and the event stops there (`apps/desktop/src/plugin_host/ui/nodes/field.rs:396-409`).
- A handed key is compared with the text the key types (`field.rs:79-100`). On macOS Option plus S types `ß`, so `alt+s` never matches. The engine's own docs say the same of Option plus A (`crates/rune-el/src/el/tx/keys.rs:131` in rune). Only command chords also check the key's base letter.
- A handed key must be a named key or a single character (`field.rs:50-73`): F-keys are rejected.
- `ctrl`, `cmd` or `mod` plus one letter becomes a command key and works (`field.rs:40-100`). On macOS use `ctrl+<letter>` where the old GUI used `alt+<letter>`, keep `alt` on Windows and Linux, and show the platform's keys in hints. Check each letter against the app's own bindings per platform: on Windows and Linux `ctrl+r` is Rename and Reload.
- Plugin commands run before the window-wide shortcuts but after built-in commands that have a default keybind (`apps/desktop/src/app.rs:583-601`). A plugin command on `mod+shift+s` wins over the app's "Hide until reply". `alt+1` to `alt+9` go to "Switch to favorite N" while the composer shows and N favorites exist.
- Commands are published as `<plugin>.<id>`. `Commands.Keybind(id)` gives the user's binding, for hints.
- A half-registered plugin lets the app's own shortcut through. A user who presses the old key during a broken build triggers the app's action instead.

## Servers and sessions

- `ServerInfo.state` is `ready` for every server not contributed by a plugin, reachable or not. `Servers.Health(key)` decides (`session_peer.rs:198-210, 370-373`). `Servers.Changed` fires on health changes too.
- Server keys: `local` for the app's own server, the normalized address for an HTTP server, `<plugin>:<id>` for a contributed one.
- `busy` covers a session's subagents. For a server other than the window's current one the app reports busy only for the session itself and never waiting. Waiting on a question is known only for a session the app has open.
- The app's `Session` has no archived time and no viewed or idle times. Read them from the server's session info over HTTP.
- `Server.OnEvent` returns a signal kept for the window's life: make one and fan out yourself.
- An RPC to a host without the server plugin answers `rpc.unavailable`, a missing method `rpc.method_not_found`.

## Panels and the side region

- The app lists a panel's tabs only among those a session has stored, even a `pinned` one. A tab meant for every session must be opened in the background when a session without it is routed.
- `Layout.PanelState` reads only the stored selection. A tab drawn as its pane's fallback reports `listed` while on screen.
- `Sessions.RoutedChanged` passes `null` where the types say `undefined`. A panel's `props.active` is its visible flag.
- `PanelSpec.width` is parsed but never read for a panel. Only aux windows read it (`apps/desktop/src/plugin_host/aux_windows/mod.rs:303`). The chat keeps 600 points or its dragged width and the side region takes the rest (`features/panels/src/width.rs:311-341`). A plugin that wants a width calls `Layout.ResizeSide`, which stores the session's chat width as a drag does (`plugin_host/bridge/requests/dispatch.rs:177-189`). Do it once per session and leave later widths alone. The API exposes no chat width, so a drag cannot be told from a window resize or the app's sidebar toggling, which also change the region's width: do not store a width to reuse in other sessions.
- Tab close fires `Tabs.Changed` and `Sessions.RoutedChanged` in an order the app does not promise.
- The side region's card clips a tab's content to its 10-point corners (`CARD_RADIUS`, `features/panels/src/view/region/frame.rs:58`) and draws its edge as the `raised` shadow outside the card, a 0.5-point ring a plugin cannot paint over. A tab that fills part of itself with `bg-weak` opens the card visually, but the ring still runs down both sides.
- The `split` pane is not a second card. It sits in the same card under a 1-point rule (`frame.rs:720-729`), with its own tab strip, close button and `+` launcher, at half the region's height.
- `PanelSpec.pane` takes `side`, `bottom` or `dock`. `split` there makes `AddPanel` throw and the plugin fails to load. Only `Layout.OpenPanel`'s `pane` option takes `split`.
- To part a tab in two, use `ui.splitPane` (`apps/desktop/src/plugin_host/ui/split_pane.rs`): the app's own 6-point divider with a 1-point rule, a resize pointer, dragging and Shift+Arrow. `size` is the first pane's. `minSize` holds for both panes, so it cannot floor one alone (`effective_bounds`, `:258-268`). `onResize({ size })` runs every 32 points of a drag and on its release. A dragged size holds until the `size` prop changes, and a prop that differs from what the drag reported replaces the dragged size (`live_size`, `:160-171`, and `external_prop_changed`), so store the reported size and hand back exactly that: a render that snaps or clamps it works against the pointer. It reports no click, so for a double click or a cap on the second pane, draw the divider yourself: a `ui.box` with `onDrag` hears `down`, `move` and `up` with `dx` and `dy`, a press that moves nothing included. `ui.frame` accepts `onDrag` and never runs it (tried at v2.6.7). A plugin's own second card in the region is not possible, since the card clips the tab and draws its ring outside it.
- The app draws a panel once per session. State kept in the setup is shared, but each session's surface has its own scroll, at the top, whatever keys the nodes carry. A height that depends on the session's content therefore moves on every switch: size panes from what is the same in every session, or from a stored value.
- A panel's first render in a session can carry a `props.height` that is not the tab's, corrected on the next one. Anything worked out once per session from the height must be worked out again when the height changes.
- A plugin sets no scroll offset. `Layout.ScrollGet` and `ScrollSet` are a per-window key and value store no node reads (`plugin_host/services/ui.rs:27-72`). The one scroll a plugin moves is a `ui.virtualList`'s, through `scrollToIndex`: the list moves the least that shows the row, so from its top the row lands on the list's bottom edge and a row above the view on its top edge. It moves only when the index differs from the last one given under the list's key, so to repeat a move on a new surface, draw the list under a new key. `onScroll` reports the app's moves and the user's alike with `event.y` and `event.maxY`. Keeping a scroll across sessions is then: remember `event.y`, and on a switch draw the list under a new key with `scrollToIndex` on the row that ended the view. Give the list no padding of its own, so rows land on its edges.

## Dialogs and popovers

- `DialogSize` `x-large` stops at 880 by 680. `fullscreen` is the window less 16 points a side (`crates/opencode-ui/src/dialog.rs:35-55`). Nothing lies between.
- `Dialog.Open` closes the plugin's other dialog. A layer over a dialog is a popover, which draws no surface, border, shadow or scrim, and cannot be placed relative to the window because no API gives the window's size.
- The window's own buttons draw over every dialog, and headless snapshots leave them out (add `--chrome` to a headless run: it paints the traffic lights and prints every control within 4 points of them). On macOS the traffic lights are 14 points on a 23-point pitch, close at (14, 15) with top tabs and (20, 25) with side tabs at 100% zoom (`mac_titlebar`, `apps/desktop/src/shell/view/chrome.rs:87-89`). Windows draws three 46-point caption buttons at the right of a 44-point row, and Linux draws its own only where the app frames the window (GNOME on Wayland). A `fullscreen` dialog's top corners sit under them. The API gives neither the zoom, the tab layout nor a full screen state. `Windows.ParentBounds()` and `Windows.Displays()` would show full screen, but the `Windows` service needs the `windows` capability.
- A `--plugin-dir` run grants every capability (`from_manifest`, `crates/opencode-plugin-runtime/src/capabilities.rs:53-60`). An installed plugin gets only what `plugin.toml` declares, and `ctx.services.<Name>` throws for `Http`, `WebSocket` (`network`), `Process`, `Askpass` (`process`), `Terminal` (`terminal`), `Browser`, `Embeds` (`embeds`), `Power` (`power`), `Windows` (`windows`) and `Secrets` (`secrets`) without it (`required_capability`, `crates/opencode-plugin-spec/src/generated/services.rs:901-915`). No demo run shows this, and a throw in a command handler is silent: the key just does nothing. Make the test harness refuse those services by the built manifest.
- `Dialog.PromptAsync` cannot validate its input.
- A `ui.virtualList` in a dialog keeps its scroll across reopenings and holds the visible rows still when rows load in above them. To start at the top, draw the list under a new key. A list in a panel does not keep its scroll from session to session (see "Panels and the side region").

## Drawing limits

- `ui.loader` takes no color. `ui.iconButton` has no busy state, a 24-point minimum and weak glyphs. `ui.tabs` and `ui.keybind` cannot be restyled.
- Only a `ui.rich` segment can be underlined, and an underline cannot follow hover without a redraw. Text has no gradient fill.
- `Role` has no `option` or `listbox`. Use the `ui.listbox` and `ui.option` nodes for selectable rows.
- The app builds a `ui.virtualList`'s rows outside the plugin's render. `ui.image`, `ui.video`, `ui.shader` and `ui.surface` throw there ("draws only while a plugin renders", `apps/desktop/src/plugin_host/services/images.rs:398`), and the row shows the error text in place of its content. Nothing carries an image into a row: a node built in the render and returned from `renderRow` throws "a node from an earlier render can't be reused", a `view.Memo` inside `renderRow` builds again, and `ui.markdown` draws a `data:` image as broken. A scrolling column of memoized rows takes images but has no `scrollToIndex`, so keys cannot bring the selection into view and its scroll cannot be kept across sessions. Headless runs on demo data do not show the error unless a row really has an image: make the test harness refuse those nodes inside `renderRow`.
- `ui.image` takes a `data:` URL, base64 or not (`services/images.rs:321-325`, `images/load.rs:215-233`), so an image that must show offline can be carried inline.
- `selected: true` draws the `surface-selected` fill besides reporting the state.
- `ui.markdown` takes `size` as points or a preset (`small` 12/18, `normal` 13/20, `large` 14/22) and its own `lineHeight`.
- Composer pills: the app keeps a pill's `show` answer until any window signal fires. A pill gets an empty `directory` while the routed session is on another server. `renderMenu` draws the whole menu, but the host frame fixes its width at 320.
- A plugin cannot read a project's icon file, the app's "Open links in" setting, or the sidebar's branch cache. Open links with `System.OpenExternal`, and offer the app's browser pane through `Links.Open` on a modifier.
- Animation: `loop: 'blink:<period>:<min opacity>'` on a node. A grid of small boxes on staggered periods approximates the activity glyph.

## Color tokens

Values at v2.6.4, dark then light. Names from the old app's CSS variables do not carry over by name.

| Token                               | Dark        | Light       | Old variable with this value                   |
| ----------------------------------- | ----------- | ----------- | ---------------------------------------------- |
| `text-chrome`                       | `#fafafa`   | `#161616`   | `--v2-text-text-base`                          |
| `text-strong`                       | `#ededed`   | `#171717`   | none (old strong was `#fff` / `#000`)          |
| `text-base`                         | `#a0a0a0`   | `#6f6f6f`   | none                                           |
| `text-muted`                        | `#aeaeae`   | `#5c5c5c`   | `--v2-text-text-muted`                         |
| `text-faint`, `icon-weak`           | `#808080`   | `#808080`   | `--v2-text-text-faint`, `--v2-icon-icon-muted` |
| `bg-weak`                           | `#080808`   | `#fafafa`   | `--v2-background-bg-deep`                      |
| `bg-base`                           | `#161616`   | `#ffffff`   | base background                                |
| `surface-1`                         | `#242424`   | `#fafafa`   | layer 01                                       |
| `surface-2`                         | `#2e2e2e`   | `#f2f2f2`   | layer 02                                       |
| `surface-3`                         | `#3a3a3a`   | `#eeeeee`   | layer 03                                       |
| `surface-hover`                     | `#ffffff0f` | `#0000000a` | `--v2-overlay-simple-overlay-hover`            |
| `surface-selected`, `surface-press` | `#ffffff1a` | `#0000000a` | pressed overlay                                |
| `border-base`                       | `#ffffff1a` | `#0000001a` | `--v2-border-border-base`                      |
| `border-strong`                     | `#ffffff33` | `#00000033` | strong border                                  |
| `border-focus`                      | `#a2bcff`   | `#7698fd`   | focus                                          |
| `status-warning`                    | `#f2cf76`   | `#cb9f34`   | `--v2-state-fg-warning`                        |
| `accent`                            | `#3b5cf6`   | `#3b5cf6`   | accent                                         |

Avatars: `avatar-<color>`, `avatar-ring`, `avatar-text`. The gray avatar (`avatar-bg-gray`, `#5c5c5c`, `apps/desktop/assets/theme.json:164` and `:248`) has no token.

Rebuild this table for your version: draw each token in a probe plugin and read the colors from the `--tree` dump, or read the app's `theme.json`.

A plugin ships a color theme with `ctx.AddTheme({ id, name, light, dark })`, with no capability. Each scheme resolves from `palette` (or `seeds`), then `overrides`, then `v2Overrides`, each over the last (`resolve_theme_variant`, `crates/opencode-plugin-runtime/src/theme.rs:88-209`). `v2Overrides` takes the token names of the app's `theme.json`, such as `background-bg-layer-01` and `text-text-muted`. `overrides` takes the older names its palette still reads, such as `syntax-keyword` and `background-stronger`. The app drops a value that is not a hex color and ignores an unknown token name, both silently, so write transparent as `#00000000` and check each name against `theme.json` and `crates/opencode-ui/src/palette.rs`. The theme lists in Settings > Appearance under `<plugin id>:<theme id>`, and a headless run paints with it through `--color-theme <that id>`.

## Stores

- Declare each store in `plugin.toml`. `Store.Value(name, default)` gives `Get`, `Set`, `Version`, `Changed`.
- `Store.Memory` is one value per plugin shared by all windows. For a value per window that survives a reload, use `ctx.BindHotState`.
- The 2.6 cutover migrates only the built-in plugins' stores from the Electron app (`crates/opencode-storage/src/native/seed/plugins.rs`). Old values of a third-party plugin stay in `<old userData>/drafts.sqlite`, table `state`, name `opencode.global.dat`, key `plugin.<id>.<store>`. On macOS the old folder is `~/Library/Application Support/ai.opencode.desktop` and the new app's is `~/Library/Application Support/rune-opencode.stable`. Read the old database from a copy, never in place.

## Smaller pitfalls

- A worktree nested inside a checkout resolves missing modules from the parent's `node_modules`. Install in each worktree.
- Requests take a timeout in seconds and cannot be aborted.
- The engine target is ES2021 syntax (`writing-a-plugin.md`, section 9).
