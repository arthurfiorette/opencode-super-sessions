import type { SessionInfo } from '@opencode/client';
import { type Context, type Persisted, type ServerRef, Store } from '@opencode/plugin/gui';
import { Schema } from 'effect';
import { createEffect, createMemo, untrack } from 'solid-js';
import { sessionGone } from '../host/gui.js';

// The window's Super Sessions pins: an ordered list of sessions, each on its own server, kept in
// the plugin's own store for the app. The app's sidebar pins are private to the app, so these are
// separate from them, by the same rules (`sessionGone` in src/host/gui.ts): pinning appends,
// pinning a pinned session keeps its place, an archived pin is hidden but kept, and a pin whose
// session its server reports gone is dropped.

const Pin = Schema.Struct({ server: Schema.String, sessionID: Schema.String });

const PinPrefs = Schema.Struct({
  /** The pins in pin order. Absent is none. */
  pins: Schema.optional(Schema.Array(Pin))
});

export type PinPrefs = typeof PinPrefs.Type;

/** One pin: a session on the server of that `ServerRef.id`. */
export type Pin = typeof Pin.Type;

/** The `Store.global` declaration, under `stores.pins` in `Plugin.define`. */
export const pinPrefs = Store.global(PinPrefs, {});

/** A pin's key, `${server id}\n${session id}`, unique across machines as the Working rows'. */
export function pinKey(server: string, sessionID: string): string {
  return `${server}\n${sessionID}`;
}

/** A pin the window can show: its session is loaded and not archived, on a connected server. */
export interface ShownPin {
  readonly key: string;
  readonly server: ServerRef;
  /** The app's live copy of the session. */
  readonly session: SessionInfo;
  /** Its place among the shown pins, from 1; `alt+1` to `alt+9` open the first nine. */
  readonly slot: number;
}

/**
 * The window's pins. Call it once in setup, under the plugin's owner. Each pin of a connected
 * server that the app's data has not loaded is synced once per data feed, and dropped once that
 * data reports the session gone, as the app's own pins are.
 */
export function createPins(ctx: Pick<Context, 'servers'>, store: Persisted<PinPrefs, PinPrefs>) {
  const all = () => store.value.pins ?? [];
  const keys = createMemo(() => new Set(all().map((pin) => pinKey(pin.server, pin.sessionID))));
  /** Drops a pin, if pinned. */
  const remove = (server: string, sessionID: string) => {
    if (!keys().has(pinKey(server, sessionID))) return;
    store.update((draft) => {
      draft.pins = (draft.pins ?? []).filter(
        (pin) => pin.server !== server || pin.sessionID !== sessionID
      );
      return undefined;
    });
  };

  // The data feed each pin was synced against: a restarted server brings a new feed, which loads
  // the pin again.
  const synced = new Map<string, ServerRef['data']>();
  createEffect(() => {
    if (!store.ready()) return;
    for (const pin of all()) {
      const server = ctx.servers.get(pin.server);
      if (server === undefined || !server.connected) continue;
      const sessions = server.data.session;
      if (sessionGone(sessions, pin.sessionID)) {
        remove(pin.server, pin.sessionID);
        continue;
      }
      const key = pinKey(pin.server, pin.sessionID);
      if (sessions.get(pin.sessionID) !== undefined || synced.get(key) === server.data) continue;
      synced.set(key, server.data);
      const data = server.data;
      // A failed sync other than a missing session tries again on the next feed or change.
      untrack(
        () =>
          void sessions.sync(pin.sessionID).catch(() => {
            if (synced.get(key) === data) synced.delete(key);
          })
      );
    }
  });

  const shown = createMemo((): ShownPin[] => {
    const list: ShownPin[] = [];
    for (const pin of all()) {
      const server = ctx.servers.get(pin.server);
      if (server === undefined || !server.connected) continue;
      const session = server.data.session.get(pin.sessionID);
      if (session === undefined || session.time.archived !== undefined) continue;
      list.push({
        key: pinKey(pin.server, pin.sessionID),
        server,
        session,
        slot: list.length + 1
      });
    }
    return list;
  });
  const slots = createMemo(() => new Map(shown().map((pin) => [pin.key, pin.slot])));

  return {
    /** Every pin in pin order, archived and unloaded ones included. */
    all,
    /** The pins the window shows, in pin order, numbered. */
    shown,
    /** The session ids pinned on a server, in pin order. */
    ids: (server: string): string[] =>
      all().flatMap((pin) => (pin.server === server ? [pin.sessionID] : [])),
    has: (server: string, sessionID: string) => keys().has(pinKey(server, sessionID)),
    /** A shown pin's slot, from 1, if it has one. */
    slot: (server: string, sessionID: string) => slots().get(pinKey(server, sessionID)),
    /** Pins a session at the end, or unpins it. */
    toggle(server: string, sessionID: string) {
      if (keys().has(pinKey(server, sessionID))) return remove(server, sessionID);
      store.update((draft) => {
        const pins = draft.pins ?? [];
        // Another window may have pinned it since; it keeps its place then.
        if (!pins.some((pin) => pin.server === server && pin.sessionID === sessionID)) {
          draft.pins = [...pins, { server, sessionID }];
        }
        return undefined;
      });
    },
    remove
  };
}

export type Pins = ReturnType<typeof createPins>;
