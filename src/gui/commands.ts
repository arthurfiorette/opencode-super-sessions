import { browseChord, pinSlotChord } from '../host/gui.js';
import type { Win } from './kit/window.js';
import type { Pins } from './pins.js';
import type { SideControls } from './side/index.js';

// The window's commands, for the palette and their keys: the session browser, the pin slots and
// the pin toggle.

/** The pin slots the hot switch opens, `alt+1` to `alt+9`. */
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** What {@link addCommands} needs from the rest of the window. */
interface CommandDeps {
  /** Opens the session browser. */
  readonly browse: () => void;
  readonly pins: Pins;
  /** The side tab, which opens a pin's session as its rows do. */
  readonly side: SideControls;
}

/** Adds the window's commands. Call it once in setup. */
export function addCommands(win: Win, deps: CommandDeps): void {
  const { Sessions } = win.services;
  const { pins, side } = deps;

  win.ctx.AddCommand({
    id: 'browse',
    title: win.t('command.browse'),
    bind: browseChord(win.services.App.Platform),
    editable: true,
    run: () => deps.browse()
  });

  /** Opens the pin in `slot`, as the side tab opens it; false when there is none. */
  const openSlot = (slot: number): boolean => {
    const pin = pins.shown()[slot - 1];
    if (pin === undefined) return false;
    side.open({ server: pin.server, id: pin.session.id });
    return true;
  };
  for (const slot of SLOTS) {
    win.ctx.AddCommand({
      id: `pin.open.${slot}`,
      title: win.t('command.pin.open', { slot }),
      section: 'navigation',
      bind: pinSlotChord(slot),
      editable: true,
      // An empty slot declines the key, synchronously, so it reaches the focused field.
      run: () => (openSlot(slot) ? undefined : false)
    });
  }

  win.ctx.AddCommand({
    id: 'pin.toggle',
    title: win.t('command.pin.toggle'),
    section: 'session',
    // The app documents "none" as `null | undefined`.
    enabled: () => (Sessions.Routed() ?? undefined) !== undefined,
    run: () => {
      const session = Sessions.Routed() ?? undefined;
      if (session !== undefined) pins.toggle(session.serverId, session.id);
    }
  });
}
