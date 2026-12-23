import type { SessionInfo } from '@opencode/client';
import { sessionNotFound } from '../host/gui.js';
import { listMachines } from './browser/machines.js';
import type { Win } from './kit/window.js';
import { movedKeys, type Placement } from './side/order.js';

// The window's Super Sessions pins: an ordered list of sessions, each on its own server, kept in
// the plugin's own store for the app (`pins` in plugin.toml). The app's sidebar pins are private
// to the app, so these are separate from them, by the same rules: pinning appends, pinning a
// pinned session keeps its place, an archived pin is hidden but kept, and a pin whose session
// its server reports gone is dropped.

/** One pin: a session on the server of that key. */
export interface Pin {
  readonly server: string;
  readonly sessionID: string;
}

/** What the `pins` store holds. */
interface PinPrefs {
  /** The pins in pin order. Absent is none. */
  pins?: Pin[];
}

/** A pin's key, `${server key}\n${session id}`, unique across machines as the Working rows'. */
function pinKey(server: string, sessionID: string): string {
  return `${server}\n${sessionID}`;
}

/** A pin the window can show: its session is known and not archived, on a connected server. */
export interface ShownPin {
  readonly key: string;
  /** The key of the session's server. */
  readonly server: string;
  /** The session as its server last reported it. */
  readonly session: SessionInfo;
  /** Its place among the shown pins, from 1; `alt+1` to `alt+9` open the first nine. */
  readonly slot: number;
}

/** The window's pins; see {@link createPins}. */
export interface Pins {
  /** Every pin in pin order, archived and unknown ones included. */
  all(): readonly Pin[];
  /** The pins the window shows, in pin order, numbered. */
  shown(): readonly ShownPin[];
  /** The session ids pinned on a server, in pin order. */
  ids(server: string): string[];
  has(server: string, sessionID: string): boolean;
  /** A shown pin's slot, from 1, if it has one. */
  slot(server: string, sessionID: string): number | undefined;
  /** Pins a session at the end, or unpins it. */
  toggle(server: string, sessionID: string): void;
  /** Drops a pin, if pinned. */
  remove(server: string, sessionID: string): void;
  /** Moves the pin of key `dragged` next to the pin of key `target`, which numbers them anew. */
  move(dragged: string, target: string, placement: Placement): void;
  /** Calls `listener` whenever the stored pins change, here or in another window. */
  watch(listener: () => void): void;
  /** Moves whenever the pins or a shown pin's session changed, after which the window redraws. */
  version(): number;
}

/** Session events after which a pinned session's server copy is read again. */
const COPY_CHANGES = [
  'session.renamed',
  'session.archived',
  'session.unarchived',
  'session.moved',
  'session.deleted'
] as const;

/** A pinned session's server copy: the last answer, and the read under way, if any. */
interface Copy {
  info: SessionInfo | undefined;
  /** Moves with every read, so an older read's answer is dropped. */
  token: number;
  /** A read answered, or is under way; cleared by a failure so the next trigger reads again. */
  read: boolean;
}

/**
 * The window's pins. Call it once in setup. Each pin on a connected server is read from its
 * server once, again after a session event that changes it and when its server comes back, and
 * dropped once its server answers that the session does not exist, as the app's own pins are.
 */
export function createPins(win: Win): Pins {
  const { Servers, Store } = win.services;
  const store = Store.Value<PinPrefs>('pins', {});
  const changed = win.ctx.CreateSignal<[]>();

  // The stored pins, read again only when the store moved.
  let storedAt = -1;
  let stored: readonly Pin[] = [];
  let keys = new Set<string>();
  /** The stored pins in pin order. */
  const all = (): readonly Pin[] => {
    const at = store.Version();
    if (at !== storedAt) {
      storedAt = at;
      stored = store.Get().pins ?? [];
      keys = new Set(stored.map((pin) => pinKey(pin.server, pin.sessionID)));
    }
    return stored;
  };
  /** Whether a session is pinned. */
  const has = (server: string, sessionID: string) => {
    all();
    return keys.has(pinKey(server, sessionID));
  };

  /** Writes the pins `edit` makes of the stored ones, read fresh so another window's stay. */
  const update = (edit: (pins: Pin[]) => Pin[]) => {
    const current = store.Get();
    store.Set({ ...current, pins: edit(current.pins ?? []) });
  };
  /** Drops a pin, if pinned. */
  const remove = (server: string, sessionID: string) => {
    if (!has(server, sessionID)) return;
    update((pins) => pins.filter((pin) => pin.server !== server || pin.sessionID !== sessionID));
  };

  // Connected servers by key, as the machines list them.
  let connected = new Set<string>();
  /** Reads which servers the app can reach; true when that changed. */
  const readServers = () => {
    const next = new Set(
      listMachines(Servers)
        .filter((machine) => machine.connected)
        .map((machine) => machine.key)
    );
    const same = next.size === connected.size && [...next].every((key) => connected.has(key));
    const back = [...next].filter((key) => !connected.has(key));
    connected = next;
    return { same, back };
  };

  const copies = new Map<string, Copy>();
  /** Reads a pinned session from its server; an older read under way is dropped. */
  const read = (pin: Pin) => {
    const key = pinKey(pin.server, pin.sessionID);
    let copy = copies.get(key);
    if (copy === undefined) {
      copy = { info: undefined, token: 0, read: false };
      copies.set(key, copy);
    }
    const own = copy;
    const token = ++own.token;
    own.read = true;
    win
      .client(pin.server)
      .session.get({ sessionID: pin.sessionID })
      .then(
        (info) => {
          if (own.token !== token || copies.get(key) !== own) return;
          own.info = info;
          changed.Fire();
        },
        (error: unknown) => {
          if (own.token !== token || copies.get(key) !== own) return;
          // Only the server's own word that the session does not exist drops a pin; any other
          // failure, an unreachable server's included, waits for the next trigger.
          if (sessionNotFound(error)) {
            copies.delete(key);
            remove(pin.server, pin.sessionID);
            return;
          }
          own.read = false;
        }
      );
  };
  /**
   * Reads every pin on a connected server that has no answer or read under way, and forgets the
   * copies of unpinned sessions, which no event keeps current.
   */
  const readMissing = () => {
    all();
    for (const key of [...copies.keys()]) if (!keys.has(key)) copies.delete(key);
    for (const pin of all()) {
      if (!connected.has(pin.server)) continue;
      if (copies.get(pinKey(pin.server, pin.sessionID))?.read !== true) read(pin);
    }
  };

  // The shown pins, built again only after the pins, a copy or the servers changed.
  let shownAt = '';
  let shown: ShownPin[] = [];
  let slots = new Map<string, number>();
  /** The pins the window shows, in pin order, numbered. */
  const shownPins = (): readonly ShownPin[] => {
    const at = `${store.Version()} ${changed.Version()}`;
    if (at === shownAt) return shown;
    shownAt = at;
    shown = [];
    for (const pin of all()) {
      if (!connected.has(pin.server)) continue;
      const key = pinKey(pin.server, pin.sessionID);
      const session = copies.get(key)?.info;
      if (session === undefined || session.time.archived !== undefined) continue;
      shown.push({ key, server: pin.server, session, slot: shown.length + 1 });
    }
    slots = new Map(shown.map((pin) => [pin.key, pin.slot]));
    return shown;
  };

  readServers();
  store.Changed.Connect(() => {
    readMissing();
    changed.Fire();
  });
  Servers.Changed.Connect(() => {
    const { same, back } = readServers();
    if (same) return;
    // A server that comes back may have restarted or changed its sessions meanwhile.
    for (const pin of all()) if (back.includes(pin.server)) read(pin);
    changed.Fire();
  });
  for (const type of COPY_CHANGES) {
    win.events.on(type, (event) => {
      const sessionID = event.data.sessionID;
      if (has(event.server, sessionID)) read({ server: event.server, sessionID });
    });
  }
  // The first reads come after setup, as everything the window asks of a server does.
  task.defer(readMissing);

  return {
    all,
    shown: shownPins,
    ids: (server) => all().flatMap((pin) => (pin.server === server ? [pin.sessionID] : [])),
    has,
    slot(server, sessionID) {
      shownPins();
      return slots.get(pinKey(server, sessionID));
    },
    toggle(server, sessionID) {
      if (has(server, sessionID)) {
        remove(server, sessionID);
        return;
      }
      // Another window may have pinned it since; it keeps its place then.
      update((pins) =>
        pins.some((pin) => pin.server === server && pin.sessionID === sessionID)
          ? pins
          : [...pins, { server, sessionID }]
      );
    },
    remove,
    move(dragged, target, placement) {
      // Among every pin, so the hidden ones keep their place too.
      update((pins) => {
        const byKey = new Map(pins.map((pin) => [pinKey(pin.server, pin.sessionID), pin]));
        return movedKeys([...byKey.keys()], dragged, target, placement).flatMap(
          (key) => byKey.get(key) ?? []
        );
      });
    },
    watch(listener) {
      store.Changed.Connect(listener);
    },
    version: () => changed.Version()
  };
}
