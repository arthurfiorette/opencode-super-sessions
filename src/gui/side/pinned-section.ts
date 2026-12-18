import { publishedCommand } from '../../host/gui.js';
import type { Machines } from '../browser/machines.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import type { Pins, ShownPin } from '../pins.js';
import type { Activity } from './activity.js';
import type { SidePrefsStore } from './prefs.js';
import type { OpenSession } from './section.js';
import {
  keyChips,
  machineTag,
  type Shelf,
  shelf,
  shelfFit,
  shelfHeight,
  shelfRow
} from './shelf.js';

// The side tab's Pinned section, above Working: the window's pins in pin order, each with the
// key that opens it and an unpin button. A pinned session lists only here: the Working section
// leaves it out.

/** What {@link createPinnedSection} needs from the rest of the window. */
interface PinnedSectionDeps {
  readonly pins: Pins;
  readonly machines: Machines;
  /** Opens a pinned session as the Working rows do. */
  readonly open: OpenSession;
  /** What the tab knows of every machine's sessions, for a pin's state. */
  readonly activity: Activity;
  readonly prefs: SidePrefsStore;
}

/** The pin slots the keys open, `alt+1` to `alt+9` (src/gui/commands.ts). */
const SLOTS = 9;

/**
 * Creates the Pinned section. Call it once in setup. It is left out while there is no pin, so an
 * empty section never takes room from Working.
 */
export function createPinnedSection(win: Win, deps: PinnedSectionDeps): Shelf {
  const { pins, machines, activity, prefs } = deps;
  const { App, Commands, Sessions } = win.services;
  const mac = App.Platform === 'macos';

  /**
   * The key that opens a pin, at the end of its title line: the user's binding of its slot's
   * command in the old key chips, else the slot's number while the command is unbound. The slots
   * number the same list `pin.open.N` opens.
   */
  const hint = (pin: ShownPin, binding: string | null | undefined): UiNode | undefined => {
    if (pin.slot > SLOTS) return undefined;
    if (binding) return keyChips(binding, mac);
    return ui.text(String(pin.slot), {
      key: 'hint',
      size: 12,
      lineHeight: 16,
      color: 'text-faint',
      tabular: true,
      noWrap: true
    });
  };

  /** The section's height in points: none without a pin. */
  const height = () =>
    pins.shown().length === 0
      ? 0
      : shelfHeight(prefs.collapsed('pinned'), pins.shown().length, false);

  return {
    height,
    fit: (cap) =>
      pins.shown().length === 0
        ? 0
        : shelfFit(cap, prefs.collapsed('pinned'), pins.shown().length, false),
    render(view, props, size) {
      const shown = pins.shown();
      if (shown.length === 0) return null;
      const collapsed = prefs.collapsed('pinned');
      const routed = Sessions.Routed()?.serverId;
      const minute = Math.floor(Date.now() / 60_000);
      // The user may rebind a slot's command at any time.
      const binds = shown.map((pin) =>
        pin.slot > SLOTS
          ? null
          : Commands.Keybind(publishedCommand(win.ctx.id, `pin.open.${pin.slot}`))
      );
      const version = [
        binds.join(','),
        pins.version(),
        machines.version(),
        activity.version(),
        prefs.version(),
        props.sessionId,
        routed,
        minute,
        size ?? -1,
        mac,
        view.dark
      ].join(':');
      return view.Memo('side:pinned', version, () => {
        const servers = machines.servers();
        const now = Date.now();
        const rows = collapsed
          ? []
          : shown.map((pin, index) => {
              const entry = activity.pinned(pin);
              const machine = servers.find((item) => item.key === pin.server);
              return shelfRow(win, view, {
                entry,
                current: pin.server === routed && pin.session.id === props.sessionId,
                project: activity.project(pin.server, entry.projectID),
                machine: machine === undefined ? undefined : machineTag(machine, servers.length),
                now,
                open: () => deps.open({ server: pin.server, id: pin.session.id }),
                hint: hint(pin, binds[index]),
                action: {
                  icon: octicon('pin-slash'),
                  label: win.t('browser.unpin'),
                  run: () => pins.remove(pin.server, pin.session.id)
                }
              });
            });
        return shelf(
          view,
          {
            key: 'side:pinned',
            label: win.t('side.pinned'),
            count: shown.length,
            collapsed,
            toggle: () => prefs.setCollapsed('pinned', !collapsed),
            // First in the tab's lower island, under its edge.
            ruled: false
          },
          rows,
          { height: size, natural: height() }
        );
      });
    }
  };
}
