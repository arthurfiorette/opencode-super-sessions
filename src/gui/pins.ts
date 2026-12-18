import type { SessionInfo } from '@opencode/client';
import type { Win } from './kit/window.js';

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
export interface PinPrefs {
  /** The pins in pin order. Absent is none. */
  pins?: Pin[];
}

/** A pin's key, `${server key}\n${session id}`, unique across machines as the Working rows'. */
export function pinKey(server: string, sessionID: string): string {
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
  /** Moves whenever the pins or a shown pin's session changed, after which the window redraws. */
  version(): number;
}

/** The window's pins. Call it once in setup. */
export function createPins(_win: Win): Pins {
  return {
    all: () => [],
    shown: () => [],
    ids: () => [],
    has: () => false,
    slot: () => undefined,
    toggle: () => {},
    remove: () => {},
    version: () => 0
  };
}
