import { Command, type DialogHandle, Plugin, Style } from '@opencode/plugin/gui';
import { onCleanup, untrack } from 'solid-js';
import { claimCommandKeys, pinSlotChord, pinSlotKey } from '../host/gui.js';
import browserCss from './browser/browser.css?inline';
import { openBrowser } from './browser/dialog.js';
import { browserEn } from './browser/en.js';
import { createMachines } from './browser/machines.js';
import { browserPrefs, opensOnAll } from './browser/prefs.js';
import { en } from './en.js';
import { createForgeQueue } from './forge-queue.js';
import { octiconSvg } from './octicons.js';
import { createPins, pinPrefs } from './pins.js';
import { reportPresence } from './presence.js';
import { createRefsStore } from './refs-store.js';
import { addSidePanel } from './side/index.js';
import { pinCommand } from './side/pinned-section.js';
import { sidePrefs } from './side/prefs.js';
import { addStatus } from './status/index.js';
import css from './styles.css?inline';

// The OpenCode Desktop GUI, loaded from the package's `./gui-experimental` export. The host gives
// it the server plugin's id and options. Setup stays synchronous and keeps every piece of state
// inside it: the host runs it once per window and again after each reload.

/** The pin slots the hot switch opens, `alt+1` to `alt+9`. */
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export default Plugin.define({
  i18n: { en: { ...en, ...browserEn } },
  stores: { browser: browserPrefs, side: sidePrefs, pins: pinPrefs },
  // The app's icon catalog has no pull request or pin glyph, and the pill, the side tab's menu
  // item, its narrow-screen view and the row buttons take only icon names.
  icons: {
    pull: octiconSvg('git-pull-request'),
    pullDraft: octiconSvg('git-pull-request-draft'),
    pin: octiconSvg('pin'),
    unpin: octiconSvg('pin-slash')
  },
  setup(ctx) {
    ctx.add(Style, css);
    ctx.add(Style, browserCss);
    const pins = createPins(ctx, ctx.stores.pins);
    reportPresence(ctx, pins);
    // Every server's browser model, made on first use by the dialog or the side tab and kept for
    // the window's life, so both draw the cached lists at once. The dialog's first project pick,
    // until it picks, is the user's last, else the `scope` option.
    const machines = createMachines(
      ctx,
      opensOnAll(
        untrack(() => ctx.stores.browser.value),
        ctx.options.scope
      )
        ? { type: 'all' }
        : { type: 'routed' }
    );
    // A session the browser listed shows its refs from the browser's copy at once, so the side
    // tab's Work section and the header never wait on the `refs` RPC after a session switch.
    const refs = createRefsStore(
      createForgeQueue(),
      (target) => machines.made(target.server.id)?.data.refs[target.sessionID]
    );
    const pinning = { pins, icons: { pin: ctx.icons.pin, unpin: ctx.icons.unpin } };
    // The open browser, if any. Its keys only ever open it: pressed again, they leave it open
    // rather than stack a second browser or reach a command under it.
    let browser: DialogHandle | undefined;
    const browse = () => {
      if (browser !== undefined) return;
      const handle = openBrowser(ctx, ctx.stores.browser, refs, machines, pinning, () => {
        if (browser === handle) browser = undefined;
      });
      browser = handle;
    };
    const side = addSidePanel(ctx, {
      refs,
      icons: ctx.icons,
      machines,
      sidePrefs: ctx.stores.side,
      browse,
      pins,
      unpinIcon: ctx.icons.unpin,
      pinIcon: ctx.icons.pin
    });
    addStatus(ctx, refs, ctx.icons, side);
    ctx.add(
      Command,
      (): Command => ({
        id: 'browse',
        title: ctx.t('command.browse'),
        bind: 'mod+shift+s',
        editable: true,
        run: browse
      })
    );
    // OpenCode Desktop 2.4 archives the open session on the same keys; see claimCommandKeys.
    onCleanup(
      claimCommandKeys<KeyboardEvent>(
        window,
        (event) => ctx.keybinds.matches(`${ctx.id}.browse`, event),
        browse
      )
    );

    /** Opens the pin in `slot`, as the side tab opens it; false when there is none. */
    const openSlot = (slot: number): boolean => {
      const pin = pins.shown()[slot - 1];
      if (pin === undefined) return false;
      side.open({ server: pin.server.id, id: pin.session.id });
      return true;
    };
    for (const slot of SLOTS) {
      ctx.add(
        Command,
        (): Command => ({
          id: `pin.open.${slot}`,
          title: ctx.t('command.pin.open', { slot }),
          section: 'navigation',
          bind: pinSlotChord(slot),
          editable: true,
          // From the key, an empty slot declines it, so the key reaches the focused field.
          run: () => (openSlot(slot) ? undefined : false)
        })
      );
    }
    // On macOS the app's keymap never matches `alt` and a digit (pinSlotKey in src/host/gui.ts),
    // so the window takes those keys itself while a slot keeps its default chord, and any key
    // the user bound instead through `matches`. Like the app's keymap, it leaves keys to an open
    // dialog, and an empty slot leaves the key alone.
    let pressed: number | undefined;
    onCleanup(
      claimCommandKeys<KeyboardEvent>(
        window,
        (event) => {
          pressed = undefined;
          if (ctx.dialogs.active()) return false;
          const slot = SLOTS.find((item) => {
            const command = pinCommand(ctx.id, item);
            if (ctx.keybinds.matches(command, event)) return true;
            if (pinSlotKey(event) !== item) return false;
            const bound = ctx.keybinds.keybind(command);
            const chord = ctx.keybinds.keys(pinSlotChord(item));
            return bound.length === chord.length && bound.every((part, i) => part === chord[i]);
          });
          if (slot === undefined || pins.shown()[slot - 1] === undefined) return false;
          pressed = slot;
          return true;
        },
        () => {
          if (pressed !== undefined) openSlot(pressed);
        }
      )
    );
    ctx.add(
      Command,
      (): Command => ({
        id: 'pin.toggle',
        title: ctx.t('command.pin.toggle'),
        section: 'session',
        enabled: ctx.sessions.current() !== undefined,
        run: () => {
          const session = ctx.sessions.current();
          if (session !== undefined) pins.toggle(session.server.id, session.id);
        }
      })
    );
  }
});
