# Capturing the old GUI as a reference

The old GUI's look lives in three places: the plugin's CSS, the old app's CSS variables and components, and the heads of the people who used it. Only the running app shows all of it. Capture it before the port starts, and again on the new side once surfaces exist.

## Running the old app without touching the user's data

The old Electron app and the new native app keep data in different folders, and the user is probably running the new one with real work. The old app can still damage its own old folder, which holds the stores you may want to read later.

What goes wrong by default: the packaged Electron build ignores `--user-data-dir` and writes to the user's real data folder (`~/Library/Application Support/ai.opencode.desktop` on macOS), and its bundled service collides with the user's running service on the default port.

Do this instead:

1. Work in one folder of your own. Downloads, the app, its data root, scripts and pictures all go there.
2. Download the last Electron release of OpenCode Desktop and extract its `app.asar`. Install a stock Electron of the same version locally with npm and run the extracted app with it. Stock Electron accepts `--remote-debugging-port`, which the packaged build strips, and the debugging protocol is what gives computed styles.
3. Set `OPENCODE_DESKTOP_TEST_ROOT=<your folder>/root`. The app honors it for user data and its XDG folders. Set `HOME` and the `XDG_*` variables under the same root too.
4. Give the isolated service a free port (`opencode service set port <port>` in the isolated environment). Turn the updater and protocol registration off.
5. Read the app's entry once and list every path it derives: user data, session data, logs, cache, crash dumps, updater cache, the single-instance lock, the CLI it installs, the service's registration. Confirm each lands under your root. If one does not, stop.
6. Back up the user's old data folder files you could affect (`drafts.sqlite*`, `Preferences`, `Cookies`, `Local State`), then touch a marker file before each launch.
7. Launch under a watchdog: for the first seconds, run `find <real folders> -newer <marker>` every second against the old app's real data folder and the user's config folder. Any change means a leak: kill the app and stop. For folders the user's running app writes to anyway, take a baseline first and ignore what moves without you.
8. Install the old plugin from npm at its last version in the isolated config, on demo data. Before each capture, check that only demo sessions show.
9. Stop every process you started and say what remains on disk (stock Electron leaves a preferences plist).

## What to capture

Every surface, in every state a user sees, in dark and light, at one fixed window size and scale (1440x900 at 2x works): resting, hovered, selected, focused, empty, loading, error, with a lot of content and with little. Menus and popovers open. Tooltips do not show in screenshots when they are native: note them.

For each state also save the computed styles of the plugin's elements through the debugging protocol: size, font (size, weight, line height, tracking), color, background, border, radius, padding, gap. Resolve each color to the old app variable that holds it, by value.

Capture the new side the same way from the headless run of the new app, at the same size, with the tree dump next to each picture.

## Three documents

- `INDEX.md`: every picture, old paired with new, and the exact command or input script that produced each, so anyone can retake one.
- `STYLES.md`: one table per state, a row per element with the measured values in dark and light and the old variable names.
- `GAPS.md`: the differences, by surface in order of visibility. Each gap gives the old value and picture, the new value and picture, the function to change, and the token or prop that can express the old value or "none". Start it with theme facts that explain many gaps at once, such as a token that changed color.

`GAPS.md` is a floor. Tell whoever restyles that anything in an old picture their result does not match is theirs to fix, listed or not.

## Reading measurements with care

- A computed style on a container says nothing of what a nested host component drew. Old markdown, buttons and dialogs carried their own sizes. When a new picture looks smaller, compare the width of the same sentence in both pictures and scale.
- Two variables can hold one value. Name the first and say so.
- Overrides of host components in the plugin's CSS (a host dialog grown to the window, a host tab bar restyled) are requirements even though no component of the plugin shows them. Grep the old CSS for host selectors.
