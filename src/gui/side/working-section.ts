import type { Machines } from '../browser/machines.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import type { Pins } from '../pins.js';
import type { Activity } from './activity.js';
import { inOrder, movedKeys } from './order.js';
import type { SidePrefsStore } from './prefs.js';
import type { OpenSession } from './section.js';
import {
  createShelfScroll,
  machineTag,
  type Shelf,
  type ShelfRows,
  shelf,
  shelfFit,
  shelfHeight,
  shelfList,
  shelfNote,
  shelfRow
} from './shelf.js';
import { type WorkingEntry, workingList } from './working.js';

// The bottom of the side tab: the sessions that need the user on every machine, as the app
// sidebar's Running shelf lists them, with "All sessions…" in its header for the rest.

/** What {@link createWorkingSection} needs from the rest of the window. */
interface WorkingSectionDeps {
  /** Every server's browser model, the dialog's own. */
  readonly machines: Machines;
  /** The window's pins: a pinned session lists under Pinned only, and a row's button pins it. */
  readonly pins: Pins;
  /** Opens the session browser. */
  readonly browse: () => void;
  /** Opens a row's session focused, keeping the side tab on screen there. */
  readonly open: OpenSession;
  /** What the tab knows of every machine's sessions. */
  readonly activity: Activity;
  readonly prefs: SidePrefsStore;
}

/** Creates the Working section. Call it once in setup. */
export function createWorkingSection(win: Win, deps: WorkingSectionDeps): Shelf {
  const { machines, pins, activity, prefs } = deps;
  const { Sessions } = win.services;
  const scroll = createShelfScroll();

  // The list as last built, and what it was built from.
  let built: { at: string; entries: WorkingEntry[] } | undefined;
  /** The listed sessions, built again only when one of their sources moved. */
  const entries = (): WorkingEntry[] => {
    const perMachine = activity.machines();
    const at = `${machines.version()} ${activity.version()} ${pins.version()} ${prefs.version()} ${Math.floor(Date.now() / 60_000)}`;
    if (built?.at === at) return built.entries;
    const pinned = new Set(pins.shown().map((pin) => pin.key));
    built = { at, entries: inOrder(workingList(perMachine, pinned), prefs.workingOrder()) };
    return built.entries;
  };

  /** The section's height in points, with its note line when no session needs the user. */
  const height = () => shelfHeight(prefs.collapsed('working'), entries().length, true);

  /** See {@link Shelf.fit}. */
  const fit = (cap: number) => shelfFit(cap, prefs.collapsed('working'), entries().length, true);

  return {
    height,
    fit,
    render(view, props, size) {
      const list = entries();
      // The first show asks each machine for its sessions; later ones only what changed meanwhile.
      if (props.active) activity.wake();
      const collapsed = prefs.collapsed('working');
      const at = Sessions.Routed();
      const routed = at?.serverId;
      const isCurrent = (entry: WorkingEntry) =>
        entry.server === routed && entry.id === props.sessionId;
      const place = scroll.place(
        at === null ? undefined : `${at.serverId}\n${at.id}`,
        list.findIndex(isCurrent),
        list.length,
        shelfList(size)
      );
      const version = [
        machines.version(),
        activity.version(),
        pins.version(),
        prefs.version(),
        props.sessionId,
        routed,
        Math.floor(Date.now() / 60_000),
        size,
        place.epoch,
        place.reveal ?? -1,
        view.dark
      ].join(':');
      return view.Memo('side:working', version, () => {
        const servers = machines.servers();
        const now = Date.now();
        const rows: ShelfRows = {
          count: list.length,
          version,
          place,
          scrolled: scroll.scrolled,
          row: (index) => {
            const entry = list[index] as WorkingEntry;
            const machine = servers.find((item) => item.key === entry.server);
            return shelfRow(win, view, {
              entry,
              current: isCurrent(entry),
              project: activity.project(entry.server, entry.projectID),
              machine: machine === undefined ? undefined : machineTag(machine, servers.length),
              now,
              open: () => deps.open({ server: entry.server, id: entry.id }),
              // A pin keeps a finished session in reach once opening it marks it read and it
              // leaves Working. Working lists no pinned session, so the button always pins.
              action: {
                icon: octicon('pin'),
                label: win.t('browser.pin'),
                run: () => {
                  if (!pins.has(entry.server, entry.id)) pins.toggle(entry.server, entry.id);
                }
              },
              drag: {
                group: 'working',
                // The whole list as it stands, so a row the user did not touch stays put too, and
                // the sessions that left it since are forgotten.
                drop: (dragged, placement) =>
                  prefs.setWorkingOrder(
                    movedKeys(
                      entries().map((item) => item.key),
                      dragged,
                      entry.key,
                      placement
                    )
                  )
              }
            });
          }
        };
        return shelf(
          view,
          {
            key: 'side:working',
            label: win.t('side.working'),
            count: list.length,
            collapsed,
            toggle: () => prefs.setCollapsed('working', !collapsed),
            // Apart from Pinned above it in the same pane; first in it without a pin.
            ruled: pins.shown().length > 0,
            end: ui.button({
              key: 'side:working:all',
              text: win.t('side.working.all'),
              variant: 'ghost-muted',
              size: 'small',
              onPress: view.Handler(deps.browse)
            })
          },
          list.length > 0 ? rows : shelfNote('side:working:none', win.t('side.working.none')),
          { least: fit(0), natural: height() }
        );
      });
    }
  };
}
