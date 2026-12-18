import type { SessionInfo } from '@opencode/client';
import type { Group, PullGroup, PullRow } from '../../page/state.js';

// The browser list's state between renders: the selection over rows that change under it, the
// pending hover selection, and the flat items the virtual list draws.

/** How long the pointer rests on a row before the row is selected, or on a line before it arms. */
export const DWELL = 300;

/**
 * One pending hover action: `start` replaces the pending one, so moving across rows does
 * nothing until the pointer rests on one, and `cancel` drops it, as leaving the row or a key
 * moving the selection does.
 */
export interface Dwell {
  start(run: () => void): void;
  cancel(): void;
}

/** Creates a {@link Dwell} of {@link DWELL} ms. */
export function createDwell(delay = DWELL): Dwell {
  let timer: number | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    start(run) {
      cancel();
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, delay);
    },
    cancel
  };
}

/** The selected item of a list whose items change under it; see {@link createSelection}. */
export interface Selection {
  /** Follows a new list: the selected item, else the one that took its place, else the first. */
  sync(keys: readonly string[]): void;
  /** Selects an item by key; undefined selects the first. */
  pick(key: string | undefined): void;
  /** Moves the selection by `delta` items, clamped to the list. */
  move(delta: number): void;
  /** The selected key, if the list has items. */
  current(): string | undefined;
}

/**
 * A selection over a list of keys. When the selected item leaves the list, as an archived or
 * Done session does, the item that took its index is selected, so archiving several sessions in
 * a row needs no cursor movement. An empty list keeps the selection for the next one.
 */
export function createSelection(): Selection {
  let keys: readonly string[] = [];
  // The selected key, or undefined for the first item of whatever list comes.
  let picked: string | undefined;
  const current = () => {
    if (picked !== undefined && keys.includes(picked)) return picked;
    return keys[0];
  };
  return {
    sync(next) {
      if (next === keys) return;
      if (next.length > 0) {
        if (picked === undefined) picked = next[0];
        else if (!next.includes(picked)) {
          const index = keys.indexOf(picked);
          picked = index === -1 ? next[0] : next[Math.min(index, next.length - 1)];
        }
      }
      keys = next;
    },
    pick(key) {
      picked = key;
      if (picked === undefined && keys.length > 0) picked = keys[0];
    },
    move(delta) {
      if (keys.length === 0) return;
      const from = keys.indexOf(current() ?? '');
      picked = keys[Math.min(keys.length - 1, Math.max(0, (from === -1 ? 0 : from) + delta))];
    },
    current
  };
}

/** One item of the virtual list. */
export type ListItem =
  | { readonly kind: 'header'; readonly key: string; readonly title: string; readonly day?: number }
  | { readonly kind: 'session'; readonly key: string; readonly session: SessionInfo }
  | { readonly kind: 'pull'; readonly key: string; readonly pull: PullRow };

/** The key of a session's row. Ids are unique per server only, and the list merges servers. */
export function sessionRowKey(server: string, sessionID: string): string {
  return `s:${server}\n${sessionID}`;
}

/** The key of a pull request's row. */
export function pullRowKey(pull: PullRow): string {
  return `p:${pull.key}`;
}

/** The session groups as items: each titled group's header, then its rows. */
export function sessionItems(
  groups: readonly Group[],
  serverOf: (sessionID: string) => string
): ListItem[] {
  return groups.flatMap((group, index): ListItem[] => [
    ...(group.title === undefined
      ? []
      : [
          {
            kind: 'header' as const,
            key: `h:${index}:${group.title}`,
            title: group.title,
            ...(group.day === undefined ? {} : { day: group.day })
          }
        ]),
    ...group.sessions.map(
      (session): ListItem => ({
        kind: 'session',
        key: sessionRowKey(serverOf(session.id), session.id),
        session
      })
    )
  ]);
}

/** The Pull requests view's days as items. */
export function pullItems(groups: readonly PullGroup[]): ListItem[] {
  return groups.flatMap((group, index): ListItem[] => [
    {
      kind: 'header',
      key: `h:${index}:${group.title}`,
      title: group.title,
      ...(group.day === undefined ? {} : { day: group.day })
    },
    ...group.pulls.map((pull): ListItem => ({ kind: 'pull', key: pullRowKey(pull), pull }))
  ]);
}
