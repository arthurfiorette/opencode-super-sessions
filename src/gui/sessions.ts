const ui = require('@opencode/ui');

// The side tab's session sections: the window's pins, and the sessions that need the user on
// every connected server (waiting on a permission or a question, running, or finished since the
// window saw them run and not opened since).

/** One pin: a session on a server, by its `ServerInfo.key`. */
export interface Pin {
  readonly server: string;
  readonly sessionId: string;
}

/** Why a session lists under Working, in the order the section lists them. */
export type Attention = 'waiting' | 'running' | 'done';

const RANK: Readonly<Record<Attention, number>> = { waiting: 0, running: 1, done: 2 };

/** A session the sections list. */
export interface ListedSession {
  readonly key: string;
  readonly server: string;
  readonly id: string;
  readonly title: string;
  readonly directory: string;
  readonly attention: Attention | undefined;
  readonly at: number;
}

/** A pin's or a session's key, unique across servers. */
export function sessionKey(server: string, sessionId: string): string {
  return `${server}\n${sessionId}`;
}

/** What a session needs from the user now, if anything. */
function attentionOf(session: Session): Attention | undefined {
  if (session.status === 'waiting-permission' || session.status === 'waiting-question') {
    return 'waiting';
  }
  return session.busy || session.status === 'busy' ? 'running' : undefined;
}

/** The pins and the Working list; see {@link createSessions}. */
export interface SessionsModel {
  /** Changes whenever what the sections list may have: put it in a memo's version. */
  version(): string;
  /** The pinned sessions in pin order, from 1. */
  pinned(): ListedSession[];
  /** The sessions that need the user, waiting first, then running, then done, newest first. */
  working(): ListedSession[];
  isPinned(server: string, sessionId: string): boolean;
  toggle(server: string, sessionId: string): void;
  /** Opens a session in a focused tab. */
  open(server: string, sessionId: string): void;
  /** Every pin, for the server's presence. */
  pins(): readonly Pin[];
  /** Fires when the pins change. */
  readonly pinsChanged: Signal<[Pin[]]>;
}

/** Creates the model. Call it once in the window's setup. */
export function createSessions(ctx: WindowContext): SessionsModel {
  const Sessions = ctx.GetService('Sessions');
  const Store = ctx.GetService('Store');
  const Tabs = ctx.GetService('Tabs');
  const changed = ctx.CreateSignal();
  const pins = Store.Value<Pin[]>('pins', []);

  // Sessions seen running in this window, which list as done once they stop, until opened.
  const ran = new Map<string, number>();
  const done = new Map<string, number>();
  // What the rows last drew of each session, so a streamed message, which changes the session
  // too, redraws nothing.
  const drawn = new Map<string, string>();
  Sessions.Changed.Connect((session) => {
    if (session.parentId !== undefined) return;
    const key = sessionKey(session.serverId, session.id);
    const attention = attentionOf(session);
    if (attention !== undefined) {
      ran.set(key, Date.now());
      done.delete(key);
    } else if (ran.delete(key)) {
      done.set(key, Date.now());
    }
    const look = `${attention ?? (done.has(key) ? 'done' : '')}\n${session.title}`;
    if (drawn.get(key) === look) return;
    drawn.set(key, look);
    changed.Fire();
  });
  Sessions.RoutedChanged.Connect((session) => {
    if (session !== undefined && done.delete(sessionKey(session.serverId, session.id))) {
      changed.Fire();
    }
  });

  const listed = (session: Session, attention: Attention | undefined, at: number) => ({
    key: sessionKey(session.serverId, session.id),
    server: session.serverId,
    id: session.id,
    title: session.title,
    directory: session.directory,
    attention,
    at
  });

  return {
    version: () => `${changed.Version()}:${pins.Version()}`,
    pinned() {
      return pins.Get().flatMap((pin) => {
        const session = Sessions.Get(pin.sessionId, pin.server);
        if (session === null || session === undefined) return [];
        return [listed(session, attentionOf(session), session.updated ?? 0)];
      });
    },
    working() {
      const pinned = new Set(pins.Get().map((pin) => sessionKey(pin.server, pin.sessionId)));
      const seen = new Set<string>();
      const entries: ListedSession[] = [];
      for (const session of Sessions.List({ server: '*' })) {
        if (session.parentId !== undefined) continue;
        const key = sessionKey(session.serverId, session.id);
        if (pinned.has(key) || seen.has(key)) continue;
        const attention = attentionOf(session) ?? (done.has(key) ? 'done' : undefined);
        if (attention === undefined) continue;
        seen.add(key);
        entries.push(listed(session, attention, done.get(key) ?? session.updated ?? 0));
      }
      return entries.sort(
        (a, b) => RANK[a.attention ?? 'done'] - RANK[b.attention ?? 'done'] || b.at - a.at
      );
    },
    isPinned(server, sessionId) {
      return pins.Get().some((pin) => pin.server === server && pin.sessionId === sessionId);
    },
    toggle(server, sessionId) {
      const current = pins.Get();
      const kept = current.filter((pin) => pin.server !== server || pin.sessionId !== sessionId);
      pins.Set(kept.length === current.length ? [...current, { server, sessionId }] : kept);
    },
    open(server, sessionId) {
      Tabs.Open({ server, sessionId, focus: true });
    },
    pins: () => pins.Get(),
    pinsChanged: pins.Changed
  };
}

/** A session's age as the sidebar writes it: now, then `5m`, `3h` and `2d`. */
export function age(i18n: I18nService, then: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return i18n.T('side.age.now');
  if (seconds < 3600) return i18n.T('side.age.minutes', { count: Math.floor(seconds / 60) });
  if (seconds < 86_400) return i18n.T('side.age.hours', { count: Math.floor(seconds / 3600) });
  return i18n.T('side.age.days', { count: Math.floor(seconds / 86_400) });
}

/** The last segment of a directory, which names its project. */
function baseName(directory: string): string {
  const trimmed = directory.replace(/[/\\]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
}

/** A session row: its state, title, project and age; a click opens it. */
export function sessionRow(
  i18n: I18nService,
  model: SessionsModel,
  entry: ListedSession,
  now: number,
  routed: string | undefined
): UiNode {
  const pinned = model.isPinned(entry.server, entry.id);
  const mark: UiNode =
    entry.attention === 'running'
      ? ui.loader({ size: 12 })
      : ui.box({
          w: 7,
          h: 7,
          radius: 4,
          fill:
            entry.attention === 'waiting'
              ? 'status-warning'
              : entry.attention === 'done'
                ? 'accent'
                : 'surface-4'
        });
  const state =
    entry.attention === 'waiting'
      ? i18n.T('side.working.waiting')
      : entry.attention === 'running'
        ? i18n.T('side.working.running')
        : entry.attention === 'done'
          ? i18n.T('side.working.done')
          : undefined;
  const pinLabel = i18n.T(pinned ? 'side.unpin' : 'side.pin');
  return ui.row(
    {
      key: entry.key,
      w: 'full',
      gap: 8,
      align: 'center',
      px: 8,
      py: 6,
      radius: 6,
      hover: 'surface-hover',
      press: 'surface-press',
      selected: routed === entry.key,
      hoverGroup: true,
      role: 'button',
      label: entry.title || i18n.T('side.untitled'),
      ...(state === undefined ? {} : { help: state }),
      onPress: () => model.open(entry.server, entry.id)
    },
    [
      ui.box({ w: 14, center: true }, [mark]),
      ui.col({ grow: 1, shrink: true, gap: 2 }, [
        ui.text(entry.title || i18n.T('side.untitled'), {
          size: 13,
          weight: 'medium',
          color: 'text-chrome',
          truncate: true
        }),
        ui.text(baseName(entry.directory), { size: 12, color: 'text-muted', truncate: true })
      ]),
      ui.text(age(i18n, entry.at, now), {
        size: 12,
        color: 'text-faint',
        tabular: true,
        noWrap: true
      }),
      ui.box({ key: 'pin', revealOnHover: true }, [
        ui.iconButton({
          icon: pinned ? 'pin-slash' : 'pin',
          size: 'small',
          label: pinLabel,
          help: pinLabel,
          onPress: () => model.toggle(entry.server, entry.id)
        })
      ])
    ]
  );
}
