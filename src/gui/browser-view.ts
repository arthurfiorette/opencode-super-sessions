import type { SessionInfo } from '@opencode/client';
import {
  type DoneExtra,
  filterPulls,
  type Group,
  groupPulls,
  groupSearch,
  groupSessions,
  type PageData,
  type PageView,
  type PullGroup,
  type PullRow,
  pullRows,
  rowsOf,
  type SearchState
} from '../page/state.js';
import type { SessionRefView } from '../rpc.js';
import type { BrowserModel } from './browser-model.js';
import type { Pin } from './sessions.js';

// What the browser shows: the lists of every server it lists merged into one, grouped as the
// TUI groups one server's (src/page/state.ts). Plain functions of the models' data, so a render
// builds the listing once per change.

/** One line of the list: a group's header, a session or a pull request. */
export type ListItem =
  | { readonly kind: 'header'; readonly key: string; readonly title: string; readonly day?: number }
  | { readonly kind: 'session'; readonly key: string; readonly session: SessionInfo }
  | { readonly kind: 'pull'; readonly key: string; readonly pull: PullRow };

/** Everything one render of the browser draws from. */
export interface Listing {
  /** Ready once one server's lists are in; an error only when every listed server failed. */
  readonly status: PageData['status'];
  readonly items: readonly ListItem[];
  /** The selectable items in order: sessions, or pull requests in the Pull requests view. */
  readonly rows: readonly ListItem[];
  readonly counts: Readonly<Record<PageView, number>>;
  readonly refs: Readonly<Record<string, SessionRefView>>;
  readonly search: SearchState | undefined;
  /** The model each listed or found session came from. */
  readonly owners: ReadonlyMap<string, BrowserModel>;
  /** Sessions in the Done view, by the rule or the user's mark. */
  readonly done: ReadonlySet<string>;
}

/**
 * The sessions of several lists, each id once. The first list's copy wins: two listed servers
 * share session ids only when they are the same server reached twice.
 */
function unique(lists: readonly (readonly SessionInfo[])[]): SessionInfo[] {
  const seen = new Set<string>();
  const sessions: SessionInfo[] = [];
  for (const list of lists) {
    for (const session of list) {
      if (seen.has(session.id)) continue;
      seen.add(session.id);
      sessions.push(session);
    }
  }
  return sessions;
}

/** Records of several servers in one, the first server's entry winning, as in {@link unique}. */
function merge<T>(records: readonly Readonly<Record<string, T>>[]): Record<string, T> {
  return Object.assign({}, ...[...records].reverse());
}

/** The listing of `models` for a view, a query and the window's pins. */
export function listing(input: {
  readonly models: readonly BrowserModel[];
  readonly view: PageView;
  readonly query: string;
  readonly pins: readonly Pin[];
  readonly now: number;
}): Listing {
  const datas = input.models.map((model) => model.data());
  const owners = new Map<string, BrowserModel>();
  input.models.forEach((model, index) => {
    const data = datas[index];
    if (data === undefined) return;
    for (const session of [...data.active, ...data.archived, ...(data.search?.sessions ?? [])]) {
      if (!owners.has(session.id)) owners.set(session.id, model);
    }
  });
  const statuses = datas.map((data) => data.status);
  const status: PageData['status'] = statuses.includes('ready')
    ? 'ready'
    : statuses.length > 0 && statuses.every((value) => value === 'error')
      ? 'error'
      : 'loading';
  const active = unique(datas.map((data) => data.active));
  const archived = unique(datas.map((data) => data.archived));
  const refs = merge<SessionRefView>(datas.map((data) => data.refs));
  const extra = merge<DoneExtra>(datas.map((data) => data.extra));
  const searches = datas.flatMap((data) => data.search ?? []);
  const first = searches[0];
  const search: SearchState | undefined =
    first === undefined
      ? undefined
      : {
          query: first.query,
          status: searches.some((state) => state.status === 'searching')
            ? 'searching'
            : searches.every((state) => state.status === 'error')
              ? 'error'
              : 'done',
          sessions: unique(searches.map((state) => state.sessions)),
          reasons: merge(searches.map((state) => state.reasons))
        };

  const byId = new Map([...active, ...archived].map((session) => [session.id, session]));
  const running = (id: string) => {
    const session = byId.get(id);
    const model = owners.get(id);
    return session !== undefined && model?.running(session) === true;
  };
  // A pin counts for the session its own server listed.
  const pins = input.pins.flatMap((pin) =>
    owners.get(pin.sessionId)?.server === pin.server ? [pin.sessionId] : []
  );
  const groupsFor = (view: Exclude<PageView, 'pulls'>): Group[] =>
    groupSessions({
      view,
      sessions: view === 'archived' ? archived : active,
      refs,
      extra,
      running,
      pins: view === 'active' ? pins : [],
      now: input.now
    });
  const activeGroups = groupsFor('active');
  const doneGroups = groupsFor('done');
  const archivedGroups = groupsFor('archived');
  // Archived sessions count too: a pull request someone worked on stays listed after cleanup.
  const pulls = pullRows([...active, ...archived], refs);
  const done = new Set(rowsOf(doneGroups).map((session) => session.id));

  let items: ListItem[];
  if (input.view === 'pulls') {
    items = pullItems(groupPulls(filterPulls(pulls, input.query), input.now));
  } else {
    const groups =
      search !== undefined
        ? groupSearch(search.sessions, search.reasons, running, input.now)
        : input.view === 'done'
          ? doneGroups
          : input.view === 'archived'
            ? archivedGroups
            : activeGroups;
    items = sessionItems(groups);
  }
  return {
    status,
    items,
    rows: items.filter((item) => item.kind !== 'header'),
    counts: {
      active: rowsOf(activeGroups).length,
      done: done.size,
      archived: rowsOf(archivedGroups).length,
      pulls: pulls.length
    },
    refs,
    search,
    owners,
    done
  };
}

/** Session groups as list lines. */
function sessionItems(groups: readonly Group[]): ListItem[] {
  return groups.flatMap((group, index): ListItem[] => [
    ...(group.title === undefined
      ? []
      : [
          {
            kind: 'header' as const,
            key: `group:${index}:${group.title}`,
            title: group.title,
            ...(group.day === undefined ? {} : { day: group.day })
          }
        ]),
    ...group.sessions.map((session) => ({
      kind: 'session' as const,
      key: session.id,
      session
    }))
  ]);
}

/** Pull request groups as list lines. */
function pullItems(groups: readonly PullGroup[]): ListItem[] {
  return groups.flatMap((group, index): ListItem[] => [
    {
      kind: 'header' as const,
      key: `group:${index}:${group.title}`,
      title: group.title,
      ...(group.day === undefined ? {} : { day: group.day })
    },
    ...group.pulls.map((pull) => ({ kind: 'pull' as const, key: pull.key, pull }))
  ]);
}

/**
 * Keeps the selection when the rows change: the selected row, else the row that took its index,
 * so archiving several sessions in a row needs no cursor movement; the first row without one.
 */
export function keepRow(
  previous: readonly ListItem[],
  next: readonly ListItem[],
  selected: string | undefined
): string | undefined {
  if (next.some((item) => item.key === selected)) return selected;
  const index = previous.findIndex((item) => item.key === selected);
  if (index === -1) return next[0]?.key;
  return next[Math.min(index, next.length - 1)]?.key;
}

/** Moves the selection by `delta` rows, clamped to the list. */
export function moveRow(
  rows: readonly ListItem[],
  selected: string | undefined,
  delta: number
): string | undefined {
  if (rows.length === 0) return undefined;
  const index = rows.findIndex((item) => item.key === selected);
  const from = index === -1 ? 0 : index;
  return rows[Math.min(rows.length - 1, Math.max(0, from + delta))]?.key;
}
