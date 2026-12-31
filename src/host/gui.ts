import type {
  JobInfo,
  OpenCodeClient,
  PluginGuiBundle,
  PluginInfo,
  RpcClient
} from '@opencode/client';
import type { SuperSessions } from '../rpc.js';

// How the Desktop window (OpenCode 2.6 and later, a native app whose plugins run in its own
// script engine) reaches a server. The window has no HTTP client and no `fetch`: everything goes
// through the app's `Server` service, which sends a request to one of the servers the app lists
// and answers with the raw HTTP response. The routes, envelopes and error shapes below are the
// server's, read here once so the rest of the window works with the same client slices and RPC
// errors the TUI does. Nothing here names a type of the app's script API, so the contract tests
// run it against a real server from Node.js (test/contract/gui.test.ts). Line numbers refer to
// the OpenCode repository at v2.6.4.

/**
 * The package export the app loads as the plugin's window half. It must resolve to a file named
 * `plugin.toml` inside the package (`classifyGui` in packages/plugin/src/host.ts:133-144), and
 * the server then lists the plugin with `features.gui` (packages/core/src/plugin/module.ts:181).
 * An export that resolves to a `.cjs` file, the format before 2.6, is ignored with a warning
 * (module.ts:199-204).
 */
export const GUI_EXPORT = './gui-experimental';

/** Whether the server lists a plugin with a window half the app loads (see {@link GUI_EXPORT}). */
export function shipsGui(plugin: Pick<PluginInfo, 'features'>): boolean {
  return plugin.features.gui === true;
}

/**
 * The plugin folder the server hands the app for a plugin's window half: the directory of the
 * manifest, by its real path (module.ts:206-214). The app reads the manifest, the scripts, the
 * catalogs and the icons from it.
 */
export function guiFolder(bundle: Pick<PluginGuiBundle, 'directory'>): string {
  return bundle.directory;
}

/**
 * The options the window half gets as `ctx.options`: the ones the user gave the plugin in
 * `opencode.json`, as written, before any default of the server half's schema
 * (module.ts:239-249).
 */
export function guiOptions(bundle: Pick<PluginGuiBundle, 'options'>): Record<string, unknown> {
  return bundle.options;
}

/**
 * The id the server plugin's RPC is registered under, `SuperSessions.id` (src/rpc.ts). Repeated
 * here because that module builds zod schemas, which the window's engine cannot load.
 */
export const RPC_ID = 'opencode-super-sessions';

/**
 * The key of the app's own server, the one it starts on this machine
 * (`ServerInfo.key` in packages/desktop/plugins/opencode.d.ts:8417). A window half the app
 * fetched from another server never reaches it (see {@link reachableEvents}), so it names the
 * app's own server among the listed ones and is never a server to fall back on. Not checked
 * against a host, since only the desktop app runs a window half.
 */
export const LOCAL_SERVER = 'local';

/** The part of the app's `Server` service {@link reachableEvents} subscribes with. */
interface EventFeed<Signal> {
  OnEvent(prefix: string, options?: { allServers?: boolean }): Signal;
}

/**
 * The events of every server this copy of the window half reaches, under `prefix`.
 *
 * Since OpenCode 2.6.6 the app runs a window half from two places: the copy on this machine's
 * disk, which reaches every listed server, and one whose files it fetched from the server of the
 * session in front. When both servers have the plugin, the fetched copy takes the other's place
 * in that window for as long as a session of its server is in front (`poll_window` step 3,
 * packages/desktop/apps/desktop/src/plugin_host/runtime/sidecar.rs:468-476 at v2.6.7), and the
 * setup runs again on each change. The app confines a fetched copy to the server it came from
 * (`found.server`, plugin_host/runtime/sidecar/fetch.rs:547-571):
 *
 * - `Servers.List` names only that server (plugin_host/services/session_peer.rs:427), so the
 *   listed servers are the ones a copy reaches, and everything the window shows across machines
 *   follows that list.
 * - `Sessions.List` and `Sessions.Get` answer nothing for another server (`scoped_server_key`,
 *   session_peer.rs:61-69), and a request to one resolves with `ok` false and status 0
 *   (`enforce_server_scope`, plugin_host/services/net/mod.rs:73-98).
 * - Its stores are that server's own, apart from the local copy's (`store_owner`,
 *   plugin_host/services/store.rs:269-274), so pins and preferences start empty there.
 * - Since 2.6.7, asking for every server's events throws "Remote plugin cannot subscribe to
 *   events from another server" (`scoped_event_filter`, session_peer.rs:71-78), which ends the
 *   setup before it adds anything. A feed asked for without options is that server's (:77).
 *
 * The app tells a window half nowhere that it is confined, so the refusal is the sign: every
 * server's events where the app allows them, else the feed without options. Seen in OpenCode
 * Desktop 2.6.7 on demo data (`node demo/start.mjs --desktop --remote`); not checked against a
 * host in tests, since only the desktop app runs a window half.
 */
export function reachableEvents<Signal>(server: EventFeed<Signal>, prefix: string): Signal {
  try {
    return server.OnEvent(prefix, { allServers: true });
  } catch {
    return server.OnEvent(prefix);
  }
}

/** The part of the app's `ServerInfo` {@link serverReachable} reads. */
interface ServerFacts {
  readonly state: string;
}

/**
 * Whether the app can reach a listed server now. `ServerInfo.state` is a server source's own
 * state for a server a plugin contributes, and `ready` for every other one, reachable or not
 * (`ServersHost::list` in packages/desktop/apps/desktop/src/plugin_host/services/
 * session_peer.rs:370-373), so the latest health check decides: healthy once it answered, not
 * while it is unreachable, unauthorized, incompatible or still starting (`health_record`,
 * session_peer.rs:198-210). No check yet (`null`) counts as reachable. `Servers.Changed` fires
 * as either changes (`servers_version`, packages/desktop/apps/desktop/src/plugin_host/services/
 * mod.rs:680-695). Not checked against a host, since only the desktop app runs a window half.
 */
export function serverReachable(
  info: ServerFacts,
  health: { readonly healthy: boolean } | null | undefined
): boolean {
  return info.state === 'ready' && (health === null || health === undefined || health.healthy);
}

/**
 * Whether a request failed because the server has no such session: `session.get` answers
 * `SessionNotFoundError` with status 404 (packages/protocol/src/groups/session.ts:279-282,
 * packages/protocol/src/errors.ts:156-163). Any other failure, an unreachable server's status 0
 * included, says nothing about the session.
 */
export function sessionNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 404;
}

/**
 * The app's live copy of a session on `server`, if it holds one: what to read after a sign that
 * the session changed, since neither sign carries it.
 *
 * - `Sessions.Changed` names a whole `Session` as its payload, but the app sends only the id,
 *   directory, title, busy, status, version and cost (`session_data` in packages/desktop/apps/
 *   desktop/src/plugin_host/services/watch.rs:717-731 at v2.6.4 and :785-799 at v2.6.7), without
 *   the server. It fires only for the server the window works with
 *   (services/watch/dispatch.rs:105-155 at v2.6.7).
 * - A server event (`Server.OnEvent`) reaches the plugin on the poll after the app applied it to
 *   its own copies (`server_event`, plugin_host/mod.rs:558-610 at v2.6.7), so a run event of any
 *   server finds the copy already busy or idle.
 *
 * The first was seen in OpenCode Desktop 2.6.7. Neither is checked against a host in tests, since
 * only the desktop app runs a window half.
 */
export function liveSession<T>(
  sessions: { Get(id: string, server?: string): T | null | undefined },
  id: string,
  server: string
): T | undefined {
  return sessions.Get(id, server) ?? undefined;
}

/**
 * The default keys of the window's session browser command. The app binds the same keys to its
 * own "Hide until reply" (`session.archive`, packages/desktop/crates/opencode-ui/src/keymap/
 * mod.rs:272), but runs that one after plugin commands: `App::shortcut_inner` asks the
 * built-in commands with a default keybind, then plugin commands, then the window-wide
 * shortcuts (packages/desktop/apps/desktop/src/app.rs:583-601); `session.archive` is linked to
 * its keymap row (`bind_id`, packages/desktop/apps/desktop/src/session/menu.rs:468), which the
 * first step skips (packages/desktop/crates/opencode-kernel/src/commands.rs:367-386), and runs
 * in the last (`Phase::AfterPlugins`, packages/desktop/apps/desktop/src/shell/input/
 * shortcuts.rs:134). So the plugin's command takes the keys while it is enabled.
 *
 * Windows gets `alt+shift+s`, which no command of the app has (keymap/mod.rs at v2.6.7), so "Hide
 * until reply" keeps its keys there. macOS has no such choice: ⌥⇧S types a character.
 */
export function browseChord(platform: string): string {
  return platform === 'windows' ? 'alt+shift+s' : 'mod+shift+s';
}

/**
 * The default keys of pin slot `slot` (1 to 9), `alt` and the digit. They match on macOS too,
 * where ⌥1 types `¡`: a chord on a character also compares the character the key types without
 * modifiers under the current layout (`Chord::matches_tx` in crates/rune-el/src/input/chord.rs:
 * 150-158 and :216-219 of github.com/anomalyco/rune at 0762f07, the revision
 * packages/desktop/Cargo.toml:117 pins). The app binds the same keys to its built-in "Switch to
 * favorite N" (`model.preset.N`, packages/desktop/apps/desktop/src/session/composer/
 * attachments.rs:216-224), which it asks before plugin commands (app.rs:588-589). That command is
 * enabled only while the composer shows and N model favorites are saved (attachments.rs:211-215);
 * then it takes the key, otherwise it declines and the pin slot gets it
 * (commands.rs:367-386).
 */
export function pinSlotChord(slot: number): string {
  return `alt+${slot}`;
}

/**
 * The keys of the app's "Add project" (`project.open`, `Bind::OpenProject` in
 * packages/desktop/crates/opencode-ui/src/keymap/mod.rs:204), which its "Search projects" dialog
 * takes while it shows (packages/desktop/features/switcher/src/project/mod.rs:612-618). The
 * browser's project picker takes them the same way.
 */
export const ADD_PROJECT_CHORD = 'mod+o';

/** What one of the session browser's letter keys does. */
export type BrowserKeyAction = 'pin' | 'archive' | 'done' | 'web' | 'reload' | 'project' | 'new';

/**
 * The session browser's letter keys by platform, which its search field and frame take. A field
 * parses a key it hands over by name (`HandedKey::parse`, packages/desktop/apps/desktop/src/
 * plugin_host/ui/nodes/field.rs:26-76 at v2.6.4) and compares it with the key the user typed
 * (`HandedKey::matches`, field.rs:78-102): on macOS alt+s types `ß`, which never matches, while
 * Control and a letter arrive as the letter with `ctrl` and match `ctrl+s`. A handed key reaches
 * the browser before the field's own Emacs bindings and the app's shortcuts. So macOS takes
 * Control and the letter, and Windows and Linux keep `alt`, where Control is the app's command
 * key. A function key has no name there, so refresh takes R. Not checked against a host, since
 * only the desktop app runs a window half.
 */
export const BROWSER_ACTION_KEYS: Readonly<
  Record<'macos' | 'other', Readonly<Record<BrowserKeyAction, string>>>
> = {
  macos: {
    pin: 'ctrl+f',
    archive: 'ctrl+s',
    done: 'ctrl+q',
    web: 'ctrl+g',
    reload: 'ctrl+r',
    project: 'ctrl+p',
    new: 'ctrl+n'
  },
  other: {
    pin: 'alt+f',
    archive: 'alt+s',
    done: 'alt+q',
    web: 'alt+g',
    reload: 'alt+r',
    project: 'alt+p',
    new: 'alt+n'
  }
};

/**
 * The keys the browser's search field hands over besides the letter keys, by the names
 * `HandedKey::parse` reads (field.rs:50-63): arrows and tab do nothing useful in a one-line
 * field. Not checked against a host, since only the desktop app runs a window half.
 */
export const BROWSER_FIELD_KEYS: readonly string[] = [
  'ArrowUp',
  'ArrowDown',
  'Tab',
  'Shift+Tab',
  'Mod+Enter'
];

/**
 * The keys the browser's frame takes while the focus is elsewhere in it, such as on a row's
 * button after a click, besides the letter keys, named as the app names a key event for a
 * frame's `onKey` (`key_name_and_text`, plugin_host/ui/surface.rs:145-172). Enter stays the
 * focused control's and tab moves the focus, so the keyboard reaches the picker, Retry and the
 * preview's buttons. Not checked against a host, since only the desktop app runs a window half.
 */
export const BROWSER_FRAME_KEYS: readonly string[] = ['ArrowUp', 'ArrowDown', 'mod+Enter'];

/**
 * The strokes of a binding as `Commands.Keybind` answers it, each as its keycaps: strokes
 * separated by a space ("Ctrl+K Ctrl+C", `sequence::label` in packages/desktop/crates/
 * opencode-ui/src/keymap/sequence.rs:17-30), and a stroke's caps run together on macOS ("⇧⌘T")
 * or joined by `+` elsewhere (`label`, keymap/base.rs:177-181). Not checked against a host,
 * since only the desktop app runs a window half.
 */
export function keybindStrokes(label: string, mac: boolean): string[][] {
  return label
    .split(' ')
    .filter((stroke) => stroke !== '')
    .map((stroke) =>
      mac && /^[⌘⌃⌥⇧]+./u.test(stroke)
        ? (stroke.match(/[⌘⌃⌥⇧]|[^⌘⌃⌥⇧]+$/gu) ?? [stroke])
        : // A `+` with nothing after it is the key itself ("Ctrl++").
          stroke.split(/\+(?=.)/u)
    );
}

/**
 * Closes the menu the app opened from a composer pill. The app has no call for that menu alone,
 * but it is one of the plugin's popover overlays (`Overlay::PillMenu`), and `Popover.Close`
 * closes any of them (packages/desktop/apps/desktop/src/plugin_host/bridge/requests.rs:211-216
 * and requests/dispatch.rs:207 at v2.6.4). Not checked against a host, since only the desktop
 * app runs a window half.
 */
export function closePillMenu(popover: { Close(): void }): void {
  popover.Close();
}

/**
 * How far a `fullscreen` dialog sits from each edge of the window, in points
 * (`DialogSize::Fullscreen`, packages/desktop/crates/opencode-ui/src/dialog.rs:40 and :51 at
 * v2.6.4). Not checked against a host, since only the desktop app runs a window half.
 */
export const FULLSCREEN_DIALOG_INSET = 16;

/**
 * The room the window's own buttons take at its top, in window points, drawn over everything the
 * app draws, dialogs included: what a dialog that reaches the window's top must keep clear of.
 */
export interface WindowControls {
  /** Where the buttons along the left edge end, from that edge; 0 without any. */
  readonly start: number;
  /** Where the buttons along the right edge start, from that edge; 0 without any. */
  readonly end: number;
  /** The buttons' middle line, from the window's top. */
  readonly middle: number;
}

/** No buttons over the window's content. */
const NO_CONTROLS: WindowControls = { start: 0, end: 0, middle: 0 };

/**
 * The window's buttons at 100% zoom, by platform. The plugin reads neither the zoom nor the tab
 * layout, so each spot is the widest the app uses at 100%.
 *
 * - macOS: three 14-point traffic lights on a 23-point pitch (`Chrome::TRAFFIC_LIGHT` and
 *   `TRAFFIC_PITCH`, rune crates/rune-el/src/chrome.rs:26-27), the close button at (14, 15) with
 *   top tabs and at (20, 25) with side tabs (`mac_titlebar`, packages/desktop/apps/desktop/src/
 *   shell/view/chrome.rs:87-89 at v2.6.4; the launch spot `traffic_lights: Some((20.0, 25.0))`,
 *   apps/desktop/src/lib.rs:490). So they end 80 points in, and their middle line is side tabs'
 *   32, where the title row reads as one bar with them.
 * - Windows: three 46-point caption buttons at the right of the 44-point titlebar
 *   (`Titlebar::CAPTION_BUTTON_WIDTH`, rune crates/rune-el/src/window/titlebar.rs:41;
 *   `TITLEBAR_H`, chrome.rs:23).
 * - Linux: where the app draws the frame itself (GNOME on Wayland), three round buttons in
 *   34-point cells 3 points apart, 7 points from the edge (rune crates/rune-el/src/runtime_pods/
 *   titlebar/caption.rs:46-50), at the right in GNOME's default layout. Under a native frame
 *   there are none, which the plugin cannot tell apart, so it keeps the room anyway.
 *
 * Full screen hides every platform's buttons (chrome.rs:125 for Windows; AppKit hides the traffic
 * lights), and the room stays kept then: the window's bounds, the only sign of full screen, come
 * from the `Windows` service, which an installed plugin gets only with the `windows` capability
 * ("Open and control auxiliary app windows"; `required_capability`, packages/desktop/crates/
 * opencode-plugin-spec/src/generated/services.rs:901-915, denied in `require`,
 * apps/desktop/src/plugin_host/runtime/plugin.rs:351-365). Asking every user for that to move a
 * title is a bad trade. Not checked against a host, since only the desktop app runs a window half.
 */
export function windowControls(platform: string): WindowControls {
  if (platform === 'macos') return { start: 20 + 2 * 23 + 14, end: 0, middle: 25 + 14 / 2 };
  if (platform === 'windows') return { start: 0, end: 3 * 46, middle: 44 / 2 };
  if (platform === 'linux') return { start: 0, end: 7 + 3 * 34 + 2 * 3, middle: 44 / 2 };
  return NO_CONTROLS;
}

/**
 * The session timeline's measures at its default detail, which the browser's preview copies
 * (packages/desktop/crates at v2.6.4: `UI`, `MD` and `BUBBLE` in opencode-ui/src/style.rs:17-21;
 * the prompt bubble in session-view/src/timeline/parts_ui.rs:19-40 and :133-164; the summary row
 * in session-view/src/turns/chrome.rs:23-48 and turns/labels.rs:67-207). Not checked against a
 * host, since only the desktop app runs a window half.
 */
export const TIMELINE = {
  /** A reply's markdown body. */
  body: { size: 14, lineHeight: 22.4 },
  /** A prompt's text in its bubble. */
  prompt: { size: 14, lineHeight: 21, weight: 440 },
  /** A summary, thought or error line. */
  label: { size: 13, lineHeight: 16, weight: 440, tracking: -0.04 },
  /** The row a label line sits in, and the space after a verb and around a `·`. */
  labelRow: 28,
  labelGap: 6,
  /** The prompt bubble: at most 82% of the column and 570.5 points wide. */
  bubble: { share: 0.82, maxW: 570.5, px: 12, py: 8, radius: 10 }
} as const;

/** What a transcript row is to the timeline's rhythm. */
export type TimelineRowKind = 'prompt' | 'reply' | 'label';

/**
 * The space between two rows' boxes: the timeline's gaps between what is drawn (32 around a
 * prompt, 20 between a reply and a label row or two label rows, 16 between replies; session-view
 * src/timeline/rhythm.rs:7-35 and :389-401) less the insets of each box: 6 above and below a label
 * row's line (rhythm.rs:187-188) and the markdown's trimmed half-leading, about 2.5 above and 2.9
 * below its text (rhythm.rs:193-199). Not checked against a host, since only the desktop app runs
 * a window half.
 */
export function timelineGap(above: TimelineRowKind, below: TimelineRowKind): number {
  const inset = { prompt: [0, 0], reply: [2.5, 2.9], label: [6, 6] } as const;
  const drawn =
    above === 'prompt' || below === 'prompt'
      ? 32
      : above === 'reply' && below === 'reply'
        ? 16
        : 20;
  return Math.max(0, Math.round(drawn - inset[above][1] - inset[below][0]));
}

/**
 * Whether a `ui.virtualList` row may draw a `ui.image`. It may not: the app builds a list's rows
 * outside the plugin's render, where `ui.image` throws "draws only while a plugin renders"
 * (`node`, packages/desktop/apps/desktop/src/plugin_host/services/images.rs:398, reading
 * `rendering`, packages/desktop/crates/opencode-plugin-runtime/src/ui_nodes.rs:88 at v2.6.4), and
 * the row draws that error in place of its content. Probed in OpenCode Desktop 2.6.4, nothing
 * carries an image into a row: a node built in the render and returned from `renderRow` throws "a
 * node from an earlier render can't be reused", a `view.Memo` of the same key inside `renderRow`
 * builds again, `ui.surface` and `ui.video` refuse as `ui.image` does (plugin_host/ui/surface.rs:211,
 * services/video.rs:308), and `ui.markdown` draws a `data:` image as a broken one. Not checked
 * against a host, since only the desktop app runs a window half.
 */
export const ROW_IMAGES = false;

/**
 * Where the app draws the handle of the side region's edge, in points: `width` wide in the gap
 * between the chat and the region, starting `inset` left of where the region's width reaches from
 * the window's right edge, from `top` under the top tabs to `bottom` above the window's end
 * (`resize_handle` in packages/desktop/features/panels/src/view/mod.rs:168-233 at v2.6.7). A
 * double press on it does nothing and no plugin hears of one. The `window.overlay` slot covers the
 * window over it, takes the pointer only where the plugin draws something that wants it
 * (`window_overlay_slots_impl`, packages/desktop/apps/desktop/src/plugin_host/ui/slots.rs:391-418),
 * and is laid out in the same zoomed points, so a box there with an `onDrag` can stand in for the
 * handle. With side tabs the handle starts higher than `top`, and that part stays the app's. Seen
 * in OpenCode Desktop 2.6.7 on demo data at 100% and 80% zoom; not checked against a host in
 * tests, since only the desktop app runs a window half.
 */
export const SIDE_EDGE = { inset: 16, width: 8, top: 44, bottom: 8 } as const;

/**
 * A fully transparent color as a plugin's color theme writes it. The app resolves a scheme of a
 * theme from its `palette`, then its `overrides`, then its `v2Overrides`, each over the last
 * (`resolve_theme_variant` in packages/desktop/crates/opencode-plugin-runtime/src/theme.rs:
 * 88-209 at v2.6.4), and drops a value that is not a hex color without a word (:95), so the word
 * `transparent` would leave the token on the color under it. The names in `v2Overrides` are the
 * tokens of the app's theme file (packages/desktop/apps/desktop/assets/theme.json) and those in
 * `overrides` the older ones its palette still reads (packages/desktop/crates/opencode-ui/src/
 * palette.rs). A name the app does not know changes nothing. The app lists a theme under
 * `<plugin id>:<theme id>` (apps/desktop/src/plugin_host/bridge/contrib.rs:167), the id its
 * `--color-theme` flag takes. Seen in OpenCode Desktop 2.6.4 on demo data; not checked against a
 * host in tests, since only the desktop app runs a window half.
 */
export const THEME_TRANSPARENT = '#00000000';

/** A `ui.virtualList` of equal rows, as far as its scroll goes. */
export interface ListScroll {
  /** How far the list is scrolled, in points (`event.y` of its `onScroll`). */
  readonly offset: number;
  /** A row and the gap after it. */
  readonly pitch: number;
  /** The gap between rows. */
  readonly gap: number;
  /** The list's height, with no padding of its own. */
  readonly height: number;
}

/**
 * The row to hand `scrollToIndex` so a `ui.virtualList` at its top lands nearest to `list.offset`.
 * A plugin sets no scroll offset; it names a row, and the list moves the least that shows it
 * (`tx.scroll_into_view_in`, crates/rune-psychoscript/src/script.rs:728-736 of
 * github.com/anomalyco/rune at 0762f07). From its top that puts the row's bottom on the list's,
 * so that is the row whose bottom is nearest to where the view ends; a row above the view lands
 * on the list's top. The list moves only when the row differs from the one last named under
 * its key (`should_scroll_to`, src/scroll.rs:231-233, called from src/ui/rows.rs:242-270), and
 * each session's side tab keeps its own scroll, so a caller that wants the move on a switch of
 * session draws the list under a new key. The list reports its moves, the app's and the user's
 * alike, to `onScroll`. Seen in OpenCode Desktop 2.6.4 on demo data; not checked against a host
 * in tests, since only the desktop app runs a window half.
 */
export function listEndRow(list: ListScroll): number {
  return Math.round((list.offset + list.height + list.gap) / list.pitch) - 1;
}

/** A project's icon as the server stores it (`ProjectIcon` of the HTTP API). */
export interface ProjectIconInfo {
  readonly url?: string | undefined;
  readonly override?: string | undefined;
  readonly color?: string | undefined;
}

/** The avatar colors the app chooses from, in its order. */
export const AVATAR_COLORS = [
  'orange',
  'yellow',
  'cyan',
  'green',
  'red',
  'pink',
  'blue',
  'purple'
] as const;

/** One of {@link AVATAR_COLORS}. */
export type AvatarColor = (typeof AVATAR_COLORS)[number];

/** What draws a project's avatar; see {@link projectLook}. */
export interface ProjectLook {
  /** The name the app shows for the project. */
  readonly name: string;
  /** The project's root directory, or the directory of a session outside a project. */
  readonly root: string;
  /** The letter of the letter tile. */
  readonly initial: string;
  /** The image the avatar shows instead of the letter. */
  readonly image: string | undefined;
  /** The chosen color of the letter tile; undefined draws the app's neutral tile. */
  readonly color: AvatarColor | undefined;
}

/** The OpenCode repository's project ids, which the app draws with OpenCode's own icon. */
const OPENCODE_PROJECT_IDS = new Set([
  '012780c4098d08caa4ea8c479ed0a4690489f38d',
  '476fbfe6befa9e63ddd7f9ae71655999a0104256',
  '4b0ea68d7af9a6031a7ffda7ad66e0cb83315750'
]);

/**
 * The icon the app shows for the OpenCode repository, opencode.ai's favicon, as the app carries
 * it inline (packages/desktop/crates/opencode-kit/src/model/mod.rs:142-144 at v2.6.4), so it
 * shows on the first frame and offline. `ui.image` takes a data URL
 * (`load_src_scaled`, packages/desktop/apps/desktop/src/plugin_host/services/images.rs:321-325)
 * and reads one without base64 as its percent-decoded text, which an SVG is
 * (`data_url`, packages/desktop/crates/opencode-plugin-runtime/src/images/load.rs:215-233). Not
 * checked against a host, since only the desktop app runs a window half.
 */
const OPENCODE_FAVICON =
  'data:image/svg+xml;utf8,<svg width="512" height="512" viewBox="0 0 512 512" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="#131010"/><path d="M320 224V352H192V224H320Z" fill="#5A5858"/><path fill-rule="evenodd" clip-rule="evenodd" d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z" fill="white"/></svg>';

/**
 * A project's avatar as the app's project lists draw it (`Style::Desktop` in
 * packages/desktop/crates/project-icon/src/lib.rs:621-637 at v2.6.4). The name is the server's,
 * else the root directory's last segment (`desktop_first_char`, lib.rs:676-679), and the tile
 * shows its first letter in upper case (keycap.rs:335-347). The image is the chosen one
 * (`override`), none once a color is chosen, OpenCode's icon for its own repository, else the
 * discovered `url` (`ProjectIcon::source`, packages/desktop/crates/opencode-kit/src/model/mod.rs:
 * 116-131). A chosen color maps `mint` to cyan and `lime` to green; any other, gray included,
 * draws the neutral tile (`chosen_color`, lib.rs:693-696, and `Body::Letter` in keycap.rs:93-99).
 * The app also looks for an icon file in the project's folder, which no plugin API reads, so such
 * a project draws its letter here.
 */
export function projectLook(project: {
  readonly id: string;
  readonly name?: string | undefined;
  readonly root: string;
  readonly icon?: ProjectIconInfo | undefined;
}): ProjectLook {
  const trimmed = project.root.replace(/[/\\]+$/, '');
  const base = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
  const name = project.name || base || project.root;
  const icon = project.icon;
  let image: string | undefined;
  if (icon?.override) image = icon.override;
  else if (!icon?.color) {
    image = OPENCODE_PROJECT_IDS.has(project.id) ? OPENCODE_FAVICON : icon?.url || undefined;
  }
  const named = icon?.color === 'mint' ? 'cyan' : icon?.color === 'lime' ? 'green' : icon?.color;
  const color = AVATAR_COLORS.find((item) => item === named);
  const first = Array.from(name)[0] ?? '?';
  return { name, root: project.root, initial: first.toUpperCase(), image, color };
}

/**
 * The id the app publishes a window command under, which `Commands.Keybind` and `ui.keybind`
 * take: `<plugin>.<id>` (`CommandSpec` in packages/desktop/crates/opencode-plugin-spec/docs/
 * api.md:4533 at v2.6.4; `Commands.Keybind` matches it against each command's key, then reads
 * its `bind`, packages/desktop/apps/desktop/src/plugin_host/services/ui_bindings.rs:531-560).
 */
export function publishedCommand(plugin: string, id: string): string {
  return `${plugin}.${id}`;
}

/**
 * A server's answer as `Server.RequestAsync` and `Server.RpcAsync` resolve with it
 * (`ServerResponse` in packages/desktop/plugins/opencode.d.ts:8202). They never reject for an
 * HTTP error: `ok` is false, and `status` is 0 when nothing answered.
 */
export interface HostResponse<T = unknown> {
  readonly ok: boolean;
  readonly status: number;
  /** The body, when it is JSON. */
  readonly json?: T;
  readonly text: string;
  /** Why it failed, in the app's words. */
  readonly error?: string;
}

/** The options of a request the window uses (`ServerRequestOptions`, opencode.d.ts:10686). */
export interface HostRequestOptions {
  /** The server's key among the app's servers; without it, the window's current server. */
  server?: string;
  /**
   * The directory whose Location answers. The app sends it as the `location[directory]` query
   * and the `x-opencode-directory` header
   * (packages/desktop/crates/opencode-kit/src/integration.rs:373-380).
   */
  directory?: string;
  /** Seconds before the app gives up, which it clamps to 1..300. */
  timeout?: number;
}

/** The part of the app's `Server` service the window sends requests with. */
export interface HostServer {
  /**
   * Sends a request with a JSON body. A method other than GET or HEAD needs the `server-write`
   * capability (packages/desktop/apps/desktop/src/plugin_host/services/net/mod.rs:178-179).
   */
  RequestAsync<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    options?: HostRequestOptions
  ): Promise<HostResponse<T>>;
  /**
   * `POST /api/rpc/<rpcId>/<method>` with `{ input }` as the body (net/mod.rs:252-290), which
   * `server-write` or `server-rpc` allows.
   */
  RpcAsync<T = unknown>(
    rpcId: string,
    method: string,
    input?: unknown,
    options?: HostRequestOptions
  ): Promise<HostResponse<T>>;
  /** Percent-encodes text for a path or a query. */
  EncodeUri(text: string): string;
}

/**
 * A request that did not answer 2xx. `type` and `data` are the server's own error fields when its
 * body carried them, as an RPC handler's `invocation.error` and the host's `rpc.unavailable` and
 * `rpc.method_not_found` do (`RpcError` in packages/protocol/src/errors.ts:21), so `rpcError` in
 * src/host/rpc-error.ts reads this error like the one the TUI's client rejects with.
 */
export interface RequestFailure extends Error {
  /** The HTTP status, 0 when nothing answered. */
  readonly status: number;
  readonly type?: unknown;
  readonly data?: unknown;
}

/** The {@link RequestFailure} of a response that is not `ok`. */
function failure(response: HostResponse, what: string): RequestFailure {
  const body: unknown = response.json;
  const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const reason =
    typeof fields.message === 'string' ? fields.message : (response.error ?? response.text);
  return Object.assign(new Error(`${what}: ${response.status} ${reason}`.trim()), {
    status: response.status,
    ...('type' in fields ? { type: fields.type } : {}),
    ...('data' in fields ? { data: fields.data } : {})
  });
}

/** A query value as the server's routes take them: scalars, and `null` as the word `null`. */
type QueryValue = string | number | boolean | null | undefined;

/**
 * A path with its query, encoded as the TypeScript client encodes one
 * (`appendQuery` in packages/client/src/promise/generated/client.ts): undefined leaves the key
 * out and null is the word `null`, which is how `parentID: null` asks for root sessions.
 */
function withQuery(host: HostServer, path: string, query: Record<string, QueryValue>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    pairs.push(`${host.EncodeUri(key)}=${host.EncodeUri(String(value))}`);
  }
  return pairs.length === 0 ? path : `${path}?${pairs.join('&')}`;
}

/** Where a request goes: a server by its key, and optionally a directory's Location on it. */
export interface RequestTarget {
  readonly server: string;
  readonly directory?: string | undefined;
  /** Seconds before the app gives up. */
  readonly timeout?: number | undefined;
}

/** The app's options for a {@link RequestTarget}. */
function optionsOf(target: RequestTarget): HostRequestOptions {
  return {
    server: target.server,
    ...(target.directory === undefined ? {} : { directory: target.directory }),
    ...(target.timeout === undefined ? {} : { timeout: target.timeout })
  };
}

/** Sends a request and gives its JSON body, or rejects with a {@link RequestFailure}. */
async function send<T>(
  host: HostServer,
  target: RequestTarget,
  method: 'GET' | 'PATCH',
  path: string,
  body?: unknown
): Promise<T> {
  const response = await host.RequestAsync<T>(method, path, body, optionsOf(target));
  if (!response.ok) throw failure(response, `${method} ${path}`);
  return response.json as T;
}

/**
 * The parts of the TypeScript client the window uses, with the client's own inputs and answers,
 * so the code the window shares with the TUI (src/page/state.ts, src/archive.ts) takes either.
 * No call takes request options: the app has no way to abort a request.
 */
export interface WindowClient {
  readonly session: {
    list(
      input: Parameters<OpenCodeClient['session']['list']>[0]
    ): ReturnType<OpenCodeClient['session']['list']>;
    get(input: { sessionID: string }): ReturnType<OpenCodeClient['session']['get']>;
    /**
     * The ids of the sessions the server runs right now, subagents included; one that is missing
     * is idle (`session.active`, packages/protocol/src/groups/session.ts:267-275 at v2.6.7).
     */
    active(): Promise<string[]>;
    update(input: { sessionID: string; title?: string; archived?: boolean }): Promise<void>;
  };
  readonly job: {
    /** Every running background job of the server; see src/host/jobs.ts. */
    running(): Promise<readonly JobInfo[]>;
  };
  readonly message: {
    list(
      input: Parameters<OpenCodeClient['message']['list']>[0]
    ): ReturnType<OpenCodeClient['message']['list']>;
  };
  readonly location: {
    get(input: { directory: string }): ReturnType<OpenCodeClient['location']['get']>;
  };
  readonly plugin: {
    list(input?: { directory?: string }): ReturnType<OpenCodeClient['plugin']['list']>;
  };
  readonly project: {
    list(): ReturnType<OpenCodeClient['project']['list']>;
  };
}

/**
 * The {@link WindowClient} of one server. The routes are the ones the TypeScript client calls
 * (packages/protocol/src/groups/session.ts:147, :279 and :348, message.ts:102, location.ts:39,
 * plugin.ts:10, project.ts:6). `session.get` answers `{ data }`, which the client unwraps, and
 * `session.update` answers 204 with no body.
 */
export function windowClient(host: HostServer, server: string): WindowClient {
  const at = (directory?: string): RequestTarget =>
    directory === undefined ? { server } : { server, directory };
  const session = (id: string) => `/api/session/${host.EncodeUri(id)}`;
  return {
    session: {
      list: (input) =>
        send(
          host,
          at(),
          'GET',
          withQuery(host, '/api/session', {
            limit: input?.limit,
            order: input?.order,
            search: input?.search,
            parentID: input?.parentID,
            archived: input?.archived,
            directory: input?.directory,
            project: input?.project,
            subpath: input?.subpath,
            cursor: input?.cursor
          })
        ),
      get: async (input) => {
        const answer = await send<{
          data: Awaited<ReturnType<OpenCodeClient['session']['get']>>;
        }>(host, at(), 'GET', session(input.sessionID));
        return answer.data;
      },
      active: async () => {
        const answer = await send<{ data: Record<string, unknown> }>(
          host,
          at(),
          'GET',
          '/api/session/active'
        );
        return Object.keys(answer.data);
      },
      update: async (input) => {
        await send(host, at(), 'PATCH', session(input.sessionID), {
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.archived === undefined ? {} : { archived: input.archived })
        });
      }
    },
    job: {
      running: async () => {
        const answer = await send<{ data: JobInfo[] }>(
          host,
          at(),
          'GET',
          withQuery(host, '/api/experimental/job', { status: 'running' })
        );
        return answer.data;
      }
    },
    message: {
      list: (input) =>
        send(
          host,
          at(),
          'GET',
          withQuery(host, `${session(input.sessionID)}/message`, {
            limit: input.limit,
            order: input.order,
            cursor: input.cursor,
            type: input.type
          })
        )
    },
    location: {
      get: (input) => send(host, at(input.directory), 'GET', '/api/location')
    },
    plugin: {
      list: (input) => send(host, at(input?.directory), 'GET', '/api/plugin')
    },
    project: {
      list: () => send(host, at(), 'GET', '/api/project')
    }
  };
}

/** The server plugin's RPC as the TUI's client types it. */
type Client = RpcClient<typeof SuperSessions>;

/** A method of the server plugin's RPC. */
export type RpcMethod = Exclude<keyof Client, 'events'> & string;

/** What a method takes. */
export type RpcInput<M extends RpcMethod> = Parameters<Client[M]>[0];

/** What a method answers. */
export type RpcOutput<M extends RpcMethod> = Awaited<ReturnType<Client[M]>>;

/**
 * Calls a method of the server plugin's RPC on a server. The server answers `{ output }`, or
 * `{}` for a method that returns nothing (packages/server/src/handlers/rpc.ts:12), and an error
 * as `{ type, message, data? }` with an error status, which rejects as a {@link RequestFailure}.
 * A Location that has not loaded its plugins yet answers `rpc.unavailable` like a server without
 * the plugin does (packages/core/src/rpc.ts:110-112), so callers wait for the plugins first
 * (src/gui/kit/rpc.ts).
 */
export async function callRpc<M extends RpcMethod>(
  host: HostServer,
  target: RequestTarget,
  method: M,
  input: RpcInput<M>
): Promise<RpcOutput<M>> {
  const response = await host.RpcAsync<{ output?: RpcOutput<M> }>(
    RPC_ID,
    method,
    input,
    optionsOf(target)
  );
  if (!response.ok) throw failure(response, `rpc ${method}`);
  return response.json?.output as RpcOutput<M>;
}
