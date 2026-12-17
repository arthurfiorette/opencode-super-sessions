import type { SessionInfo } from '@opencode/client';
import { archiveKeepingDate, type KeepActivity } from '../archive.js';
import { activityTime, isUnread } from '../host/session-info.js';
import { type PageView, VIEWS } from '../page/state.js';
import { refKey } from '../refs/keys.js';
import { refUrl } from '../refs/look.js';
import { rowRefs, workLinks } from '../refs/summary.js';
import type { SessionRefView } from '../rpc.js';
import type { WorkActions } from './actions.js';
import { type BrowserModel, createBrowserModel, type Origin, type Pick } from './browser-model.js';
import { createPreview } from './browser-preview.js';
import { keepRow, type ListItem, type Listing, listing, moveRow } from './browser-view.js';
import type { DetailsStore } from './details.js';
import type { ForgeLine } from './forge-line.js';
import type { Look } from './look.js';
import type { RefsStore } from './refs.js';
import type { Rpc } from './rpc.js';
import { age, type SessionsModel } from './sessions.js';

const ui = require('@opencode/ui');

// The session browser dialog: the TUI's browser (src/page/view.ts) in the window, on the same
// controller and grouping (src/page/state.ts), over every connected server's sessions. Keys: up
// and down move from the search field and the list, enter opens and mod+enter opens in the
// background, esc clears the search and then closes; the rest are commands bound only while the
// dialog is open (`IN_DIALOG`), since a text field keeps every other key to itself.

/** The dialog's id. */
export const BROWSER = 'browser';

/** The command that opens the browser, and its default keybind, the earlier Desktop plugin's. */
const BROWSE = { id: 'browse', bind: 'mod+shift+s' } as const;

/** Detail lines a row lists under its title before the rest fold into `+N`, as in the TUI. */
const ROW_LINES = 5;
/** Rows of the list asked from the forge per open and every minute, from the top. */
const REFRESH_ROWS = 30;
/** How often the rows on screen are asked from the forge again while the browser shows, in s. */
const REFRESH_INTERVAL = 60;
/** How long the pointer rests on a row before it is selected and previewed, in seconds. */
const ROW_DWELL = 0.3;

/** The TUI's tab icons; Active has none. */
const TAB_ICONS: Readonly<Record<PageView, string | undefined>> = {
  active: undefined,
  done: 'check-circle',
  archived: 'archive',
  pulls: 'git-pull-request'
};

/** What a key or a command does in the browser. */
type Action =
  | 'pin'
  | 'archive'
  | 'done'
  | 'web'
  | 'scope'
  | 'new'
  | 'reload'
  | 'next'
  | 'previous'
  | 'background';

/** The commands bound while the browser shows, by action. */
const IN_DIALOG: readonly { readonly action: Action; readonly bind: string }[] = [
  { action: 'pin', bind: 'alt+f' },
  { action: 'archive', bind: 'alt+s' },
  { action: 'done', bind: 'alt+q' },
  { action: 'web', bind: 'alt+g' },
  { action: 'scope', bind: 'alt+p' },
  { action: 'new', bind: 'alt+n' },
  { action: 'reload', bind: 'f5' },
  { action: 'next', bind: 'tab' },
  { action: 'previous', bind: 'shift+tab' },
  { action: 'background', bind: 'mod+enter' }
];

/** The keys the list takes while the focus is on it rather than in the search field. */
const LIST_KEYS = [
  'ArrowUp',
  'ArrowDown',
  'Enter',
  'mod+Enter',
  ...IN_DIALOG.slice(0, 6).map((c) => c.bind)
];

/** The browser's lasting choice: the scope it opens on. */
interface BrowserPrefs {
  /** What the user last picked: `all` or the open session's `project`. */
  readonly pick?: Pick;
}

/** Whether the browser opens on every project: the user's last pick, else the `scope` option. */
export function opensOnAll(prefs: BrowserPrefs, scopeOption: unknown): boolean {
  if (prefs.pick !== undefined) return prefs.pick === 'all';
  return scopeOption === 'all';
}

/** The last segment of a directory, which names its project. */
function baseName(directory: string): string {
  const trimmed = directory.replace(/[/\\]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
}

/** Local midnight of a timestamp. */
function startOfDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Adds the browser dialog and its commands. Call it once in the window's setup. */
export function addBrowser(
  ctx: WindowContext,
  deps: {
    readonly rpc: Rpc;
    readonly line: ForgeLine;
    readonly look: Look;
    readonly refs: RefsStore;
    readonly details: DetailsStore;
    readonly actions: WorkActions;
    readonly sessions: SessionsModel;
  }
): void {
  const I18n = ctx.GetService('I18n');
  const Dialog = ctx.GetService('Dialog');
  const Servers = ctx.GetService('Servers');
  const Sessions = ctx.GetService('Sessions');
  const Tabs = ctx.GetService('Tabs');
  const Toast = ctx.GetService('Toast');
  const System = ctx.GetService('System');
  const Layout = ctx.GetService('Layout');
  const prefs = ctx.GetService('Store').Value<BrowserPrefs>('browser', {});
  const editor = ctx.CreateEditor('');
  // Every model's publish, and the browser's own state changes.
  const changed = ctx.CreateSignal<[]>();
  const redraw = ctx.CreateSignal();
  const minute = ctx.CreateSignal();
  const tick = () => {
    minute.Fire();
    task.delay(60, tick);
  };
  task.delay(60, tick);
  const preview = createPreview(ctx, deps);
  // The TUI's `preview` and `previewWidth` options, which the window gets unparsed.
  const showPreview = ctx.options.preview !== false;
  const previewWidth = ctx.options.previewWidth;
  const previewShare =
    typeof previewWidth === 'number' && previewWidth >= 0.2 && previewWidth <= 0.7
      ? previewWidth
      : 0.4;

  // Every server's model, made on first use and kept for the window's life.
  const models = new Map<string, BrowserModel>();
  const modelOf = (server: string) => {
    let model = models.get(server);
    if (model === undefined) {
      model = createBrowserModel(ctx, { server, rpc: deps.rpc, line: deps.line, changed });
      models.set(server, model);
    }
    return model;
  };

  const state = {
    shown: false,
    origin: undefined as Origin | undefined,
    pick: 'all' as Pick,
    view: 'active' as PageView,
    query: '',
    selected: undefined as string | undefined,
    rows: [] as readonly ListItem[],
    detach: [] as (() => void)[],
    requested: new Set<string>(),
    dwell: undefined as TaskHandle | undefined,
    refresher: undefined as TaskHandle | undefined
  };

  /** The servers the browser lists: the open session's in its project, else every ready one. */
  const listedServers = (): string[] => {
    if (state.pick === 'project' && state.origin !== undefined) return [state.origin.server];
    const ready = Servers.List().filter((server) => server.state === 'ready');
    // The app's own server first, so All starts with this machine's sessions.
    ready.sort((a, b) => Number(b.key === 'local') - Number(a.key === 'local'));
    return ready.map((server) => server.key);
  };
  const listed = () => listedServers().map(modelOf);
  /** The name of a session's machine, once the app lists more than one server. */
  const machine = (server: string) => {
    const servers = Servers.List();
    if (servers.length < 2) return undefined;
    return servers.find((item) => item.key === server)?.name;
  };

  let cached: { version: string; listing: Listing } | undefined;
  const version = () =>
    [
      changed.Version(),
      redraw.Version(),
      deps.sessions.version(),
      minute.Version(),
      deps.refs.version(),
      deps.details.version(),
      preview.version(),
      deps.look.version()
    ].join(':');
  /** The listing on screen, built once per change, with the selection kept over it. */
  const current = (): Listing => {
    const at = version();
    if (cached?.version === at) return cached.listing;
    const next = listing({
      models: listed(),
      view: state.view,
      query: state.query,
      pins: deps.sessions.pins(),
      now: System.Now()
    });
    state.selected = keepRow(state.rows, next.rows, state.selected);
    state.rows = next.rows;
    cached = { version: at, listing: next };
    return next;
  };
  const selectedItem = () => {
    const rows = current().rows;
    return rows.find((item) => item.key === state.selected);
  };
  /** The session the keys act on: the selected row's, or the selected pull request's newest. */
  const selectedSession = (): SessionInfo | undefined => {
    const item = selectedItem();
    if (item?.kind === 'session') return item.session;
    return item?.kind === 'pull' ? item.pull.sessions[0] : undefined;
  };
  const ownerOf = (session: SessionInfo) => current().owners.get(session.id);

  /** Runs the search of every listed server for the query and view. */
  const search = () => {
    const query = state.view === 'pulls' ? '' : state.query;
    for (const model of listed()) {
      model.controller.search(query, state.view === 'archived', state.pick);
    }
  };
  /** Asks the forge about the top rows of each server not asked during this open. */
  const refreshRows = (again: boolean) => {
    const shown = current();
    for (const model of listed()) {
      const ids = shown.rows
        .flatMap((item) => {
          if (item.kind === 'session') return [item.session.id];
          return item.kind === 'pull' ? (item.pull.sessions[0]?.id ?? []) : [];
        })
        .filter((id) => shown.owners.get(id) === model)
        .slice(0, REFRESH_ROWS)
        .filter((id) => again || !state.requested.has(`${model.server}\n${id}`));
      for (const id of ids) state.requested.add(`${model.server}\n${id}`);
      if (!model.missing()) void model.controller.refresh(ids);
    }
  };
  /** Syncs every listed server's lists, all at once; `force` reloads fresh lists too. */
  const load = async (force = false) => {
    const target = { origin: state.origin, pick: state.pick };
    await Promise.allSettled(
      listed().map(async (model) => {
        await model.sync(target, force);
        if (state.shown) refreshRows(false);
      })
    );
    if (state.shown) search();
  };
  /** Attaches the listed models, so their session events reload the lists while it shows. */
  const attach = () => {
    for (const detach of state.detach) detach();
    state.detach = listed().map((model) => model.attach());
  };

  const restart = () => {
    state.selected = undefined;
    if (state.dwell !== undefined) task.cancel(state.dwell);
    redraw.Fire();
  };
  const switchView = (view: PageView) => {
    state.view = view;
    search();
    restart();
  };
  const step = (delta: number) => {
    const index = VIEWS.indexOf(state.view) + delta;
    switchView(VIEWS[(index + VIEWS.length) % VIEWS.length] ?? 'active');
  };
  const move = (delta: number) => {
    if (state.dwell !== undefined) task.cancel(state.dwell);
    state.selected = moveRow(current().rows, state.selected, delta);
    redraw.Fire();
  };
  const setScope = (pick: Pick) => {
    if (pick === state.pick || (pick === 'project' && state.origin === undefined)) return;
    state.pick = pick;
    prefs.Set({ ...prefs.Get(), pick });
    attach();
    restart();
    void load();
  };

  const opened = () => {
    const routed = Sessions.Routed();
    state.origin = routed
      ? { server: routed.serverId, id: routed.id, directory: routed.directory }
      : undefined;
    state.pick =
      state.origin === undefined || opensOnAll(prefs.Get(), ctx.options.scope) ? 'all' : 'project';
    state.view = 'active';
    state.query = '';
    state.rows = [];
    state.selected = undefined;
    state.requested = new Set();
    state.shown = true;
    editor.SetText('');
    attach();
    redraw.Fire();
    void load();
    const refresh = () => {
      if (!state.shown) return;
      refreshRows(true);
      state.refresher = task.delay(REFRESH_INTERVAL, refresh);
    };
    state.refresher = task.delay(REFRESH_INTERVAL, refresh);
  };
  /** Runs once the dialog closed, however it closed. */
  const closed = () => {
    if (!state.shown) return;
    state.shown = false;
    for (const detach of state.detach) detach();
    state.detach = [];
    if (state.refresher !== undefined) task.cancel(state.refresher);
    if (state.dwell !== undefined) task.cancel(state.dwell);
    preview.clear();
  };
  const close = () => {
    Dialog.Close();
    closed();
  };
  const browse = () => {
    // Pressed again, the keys leave the open browser as it is.
    if (Dialog.IsOpen(BROWSER)) return;
    Dialog.Open(BROWSER);
    opened();
  };

  /** Opens a session in a tab, focused unless `background`, which keeps the browser open. */
  const open = (session: SessionInfo | undefined, background = false) => {
    if (session === undefined) return;
    const model = ownerOf(session);
    if (model === undefined) return;
    Tabs.Open({ server: model.server, sessionId: session.id, focus: !background });
    if (!background) close();
  };
  const togglePin = (session: SessionInfo | undefined) => {
    const model = session === undefined ? undefined : ownerOf(session);
    if (session !== undefined && model !== undefined)
      deps.sessions.toggle(model.server, session.id);
  };
  /**
   * Archives the session, or restores it when it is archived, through the server's HTTP route
   * after the server plugin stamped its activity time. An archive closes the session's tabs
   * unless `closeTabOnArchive` is off; a restore keeps auto-archive from taking it again.
   */
  const archive = async (session: SessionInfo | undefined) => {
    const model = session === undefined ? undefined : ownerOf(session);
    if (session === undefined || model === undefined) return;
    const archiving = session.time.archived === undefined;
    // A server without the server plugin has nothing to stamp with.
    const keep: KeepActivity = model.missing()
      ? undefined
      : (sessionIDs) => deps.rpc('activity.keep', { sessionIDs }, model.place());
    try {
      await archiveKeepingDate(model.http, keep, session.id, archiving);
    } catch {
      Toast.Error(I18n.T(archiving ? 'browser.archive.failed' : 'browser.restore.failed'));
      return;
    }
    model.controller.archived(session.id, archiving, System.Now());
    if (archiving && ctx.options.closeTabOnArchive !== false) {
      for (const tab of Tabs.List()) {
        if (tab.server === model.server && tab.sessionId === session.id) Tabs.Close(tab.id);
      }
    }
    // Without the server plugin there is no auto-archive to stop.
    if (!archiving && !model.missing()) {
      deps
        .rpc('archive.exclude', { sessionIDs: [session.id] }, model.place())
        .catch(() => undefined);
    }
  };
  /** Marks the session Done, or not Done when it is Done by any means. */
  const toggleDone = async (session: SessionInfo | undefined) => {
    const model = session === undefined ? undefined : ownerOf(session);
    if (session === undefined || model === undefined || model.missing()) return;
    const done = !current().done.has(session.id);
    try {
      await deps.rpc('done.set', { sessionID: session.id, done }, model.place());
    } catch {
      Toast.Error(I18n.T(done ? 'browser.done.failed' : 'browser.notDone.failed'));
      return;
    }
    await model.controller.refresh([session.id]);
  };
  /**
   * Opens the selected pull request in the Pull requests view; otherwise the selected session's
   * main pull request, else its first issue, else its newest work link.
   */
  const openWeb = () => {
    const item = selectedItem();
    if (item?.kind === 'pull') return deps.look.open(refUrl(item.pull.ref, item.pull.state));
    const session = selectedSession();
    const refs = session === undefined ? undefined : current().refs[session.id];
    const summary = refs === undefined ? undefined : rowRefs(refs);
    const primary = summary?.prs[0] ?? summary?.issues[0];
    const url =
      primary !== undefined
        ? refUrl(primary, refs?.states[refKey(primary)])
        : refs === undefined
          ? undefined
          : workLinks(refs)[0]?.url;
    if (url === undefined) Toast.Info(I18n.T('browser.open.none'));
    else deps.look.open(url);
  };
  /** Refetches the selected session's refs, branch pull requests and checkout, past the caches. */
  const reload = async () => {
    const session = selectedSession();
    const model = session === undefined ? undefined : ownerOf(session);
    if (session === undefined || model === undefined || model.missing()) return;
    try {
      await model.controller.reload(session.id);
    } catch {
      Toast.Error(I18n.T('browser.reload.failed'));
    }
  };
  /**
   * Starts a new session from the search, for when it did not find the one the user wanted: a
   * draft beside the open session with the query typed in. Without an open session the app's own
   * new session opens, and the query goes to the clipboard.
   */
  const newSession = () => {
    const text = editor.Text().trim();
    const origin = state.origin;
    close();
    if (origin !== undefined) {
      Layout.OpenDraft({ serverKey: origin.server, directory: origin.directory, prompt: text });
      return;
    }
    Tabs.Open({});
    if (text !== '') {
      System.CopyText(text);
      Toast.Info(I18n.T('browser.new.copied'));
    }
  };

  const run = (action: Action) => {
    const session = selectedSession();
    if (action === 'pin') togglePin(session);
    else if (action === 'archive') void archive(session);
    else if (action === 'done') void toggleDone(session);
    else if (action === 'web') openWeb();
    else if (action === 'scope') setScope(state.pick === 'all' ? 'project' : 'all');
    else if (action === 'new') newSession();
    else if (action === 'reload') void reload();
    else if (action === 'next') step(1);
    else if (action === 'previous') step(-1);
    else open(session, true);
  };

  editor.Changed.Connect((text) => {
    if (!state.shown || text === state.query) return;
    state.query = text;
    search();
    restart();
  });
  editor.KeyPressed.Connect((key) => {
    if (key === 'ArrowDown') move(1);
    else if (key === 'ArrowUp') move(-1);
    else if (key === 'Escape') {
      if (editor.Text() !== '') editor.SetText('');
      else close();
    }
  });

  ctx.AddCommand({
    id: BROWSE.id,
    title: I18n.T('command.browse'),
    section: 'navigation',
    bind: BROWSE.bind,
    editable: true,
    run: browse
  });
  for (const command of IN_DIALOG) {
    ctx.AddCommand({
      id: `browser.${command.action}`,
      title: I18n.T(`command.browser.${command.action}`),
      section: 'navigation',
      bind: command.bind,
      editable: true,
      hidden: true,
      enabled: () => Dialog.IsOpen(BROWSER),
      run: () => {
        if (!state.shown) return false;
        run(command.action);
        return undefined;
      }
    });
  }

  // Rows --------------------------------------------------------------------------------------

  /** A group header: Today and Yesterday, else the day's date; other groups by their name. */
  const groupTitle = (title: string, day: number | undefined, now: number) => {
    const named = (name: string) =>
      I18n.Has(`browser.group.${name}`) ? I18n.T(`browser.group.${name}`) : name;
    if (day === undefined) return named(title);
    const back = Math.round((startOfDay(now) - day) / 86_400_000);
    if (back <= 0) return named('Today');
    if (back === 1) return named('Yesterday');
    const sameYear = new Date(day).getFullYear() === new Date(now).getFullYear();
    return I18n.Date(day, sameYear ? 'monthDay' : 'monthDayYear');
  };

  const header = (item: Extract<ListItem, { kind: 'header' }>, now: number) =>
    ui.row({ key: item.key, w: 'full', px: 8, pt: 10, pb: 4 }, [
      ui.text(groupTitle(item.title, item.day, now), {
        size: 12,
        weight: 'medium',
        color: item.title === 'Running' ? 'status-warning' : 'text-muted'
      })
    ]);

  /** The lines under a session's title: pull requests, then issues and links, then `+N`. */
  const detailLines = (key: string, view: SessionRefView | undefined): UiNode[] => {
    if (view === undefined) return [];
    const summary = rowRefs(view);
    const lines: UiNode[] = summary.prs.map((ref) =>
      deps.look.refLine(`${key}:pr`, ref, view.states[refKey(ref)], { counts: false })
    );
    const items = [
      ...summary.issues.map((ref) =>
        deps.look.refLine(`${key}:issue`, ref, view.states[refKey(ref)], { badged: false })
      ),
      ...workLinks(view).map((link) => deps.look.linkLine(`${key}:link`, link, true))
    ];
    const room = Math.max(0, ROW_LINES - lines.length);
    lines.push(...items.slice(0, room));
    const hidden = summary.extra + Math.max(0, items.length - room);
    if (hidden > 0) {
      lines.push(ui.text(`+${hidden}`, { key: 'extra', size: 12, color: 'text-faint', px: 2 }));
    }
    return lines;
  };

  /** A row's status mark: waiting, running or unread. */
  const statusMark = (model: BrowserModel, session: SessionInfo): UiNode | undefined => {
    const waiting = model.waiting(session.id);
    if (waiting !== undefined) {
      const label = I18n.T(`browser.waiting.${waiting}`);
      return ui.box(
        { key: 'mark', w: 7, h: 7, radius: 4, fill: 'status-warning', help: label, label },
        []
      );
    }
    if (model.running(session)) {
      return ui.box({ key: 'mark', help: I18n.T('browser.running') }, [ui.loader({ size: 12 })]);
    }
    if (isUnread(session)) {
      const label = I18n.T('browser.unread');
      return ui.box({ key: 'mark', w: 7, h: 7, radius: 4, fill: 'accent', help: label, label }, []);
    }
    return undefined;
  };

  /** The hover buttons of a session row: pin, archive or restore, and Done while not archived. */
  const rowButtons = (model: BrowserModel, session: SessionInfo, shown: Listing): UiNode => {
    const pinned = deps.sessions.isPinned(model.server, session.id);
    const archived = session.time.archived !== undefined;
    const done = shown.done.has(session.id);
    const button = (key: string, icon: string, label: string, press: () => void, pressed = false) =>
      ui.iconButton({ key, icon, size: 'small', label, help: label, pressed, onPress: press });
    return ui.row({ key: 'buttons', gap: 0, revealOnHover: true }, [
      button('pin', pinned ? 'pin-slash' : 'pin', I18n.T(pinned ? 'side.unpin' : 'side.pin'), () =>
        togglePin(session)
      ),
      button(
        'archive',
        archived ? 'undo' : 'archive',
        I18n.T(archived ? 'browser.restore' : 'browser.archive'),
        () => void archive(session)
      ),
      // Done is the server plugin's mark: without it on the row's server there is nothing to set.
      ...(archived || model.missing()
        ? []
        : [
            button(
              'done',
              'check-circle',
              I18n.T(done ? 'browser.markNotDone' : 'browser.markDone'),
              () => void toggleDone(session),
              done
            )
          ])
    ]);
  };

  /** Selects a row once the pointer rests on it. */
  const hover = (key: string) => (event: UiEvent) => {
    if (state.dwell !== undefined) task.cancel(state.dwell);
    state.dwell = undefined;
    if (!event.entered || state.selected === key) return;
    state.dwell = task.delay(ROW_DWELL, () => {
      state.dwell = undefined;
      state.selected = key;
      redraw.Fire();
    });
  };
  /** A click opens the row's session, or with mod in the background, selecting the row. */
  const press = (key: string, session: SessionInfo | undefined) => (event: UiEvent) => {
    if (event.mod === true) {
      state.selected = key;
      redraw.Fire();
      open(session, true);
    } else open(session);
  };

  const sessionRow = (session: SessionInfo, shown: Listing, now: number, slot: number) => {
    const model = shown.owners.get(session.id);
    if (model === undefined) return ui.box({ key: session.id }, []);
    const title = session.title || I18n.T('side.untitled');
    const description = [
      ...(state.pick === 'all' ? [baseName(session.location.directory)] : []),
      ...(model.server === 'local' ? [] : [machine(model.server)])
    ]
      .filter((part) => part !== undefined)
      .join(' · ');
    const pinned = deps.sessions.isPinned(model.server, session.id);
    const mark = statusMark(model, session);
    return ui.row(
      {
        key: session.id,
        w: 'full',
        gap: 8,
        align: 'start',
        px: 8,
        py: 6,
        radius: 6,
        hover: 'surface-hover',
        press: 'surface-press',
        selected: state.selected === session.id,
        hoverGroup: true,
        role: 'button',
        label: title,
        onPress: press(session.id, session),
        onHover: hover(session.id)
      },
      [
        ui.col({ key: 'body', grow: 1, shrink: true, gap: 2 }, [
          ui.row({ key: 'title', gap: 6, align: 'center', w: 'full' }, [
            ui.text(title, {
              size: 13,
              weight: 'medium',
              color: 'text-chrome',
              truncate: true,
              shrink: true
            }),
            ...(description === ''
              ? []
              : [
                  ui.text(description, {
                    key: 'description',
                    size: 12,
                    color: 'text-faint',
                    truncate: true,
                    shrink: true
                  })
                ])
          ]),
          ...detailLines(session.id, shown.refs[session.id])
        ]),
        ui.row({ key: 'end', gap: 6, align: 'center' }, [
          ...(mark === undefined ? [] : [mark]),
          ...(pinned
            ? [
                ui.row({ key: 'pinned', gap: 2, align: 'center' }, [
                  ui.icon('pin-fill', { size: 12, color: 'icon-weak' }),
                  ...(slot > 0 && slot <= 9
                    ? [ui.text(`${slot}`, { size: 11, color: 'text-faint', tabular: true })]
                    : [])
                ])
              ]
            : []),
          ui.text(age(I18n, activityTime(session), now), {
            key: 'age',
            size: 12,
            color: 'text-faint',
            tabular: true,
            noWrap: true
          }),
          rowButtons(model, session, shown)
        ])
      ]
    );
  };

  const pullRow = (item: Extract<ListItem, { kind: 'pull' }>) => {
    const newest = item.pull.sessions[0];
    const count = item.pull.sessions.length;
    return ui.row(
      {
        key: item.key,
        w: 'full',
        gap: 8,
        align: 'center',
        px: 8,
        py: 6,
        radius: 6,
        hover: 'surface-hover',
        press: 'surface-press',
        selected: state.selected === item.key,
        role: 'button',
        label: item.pull.state?.title ?? item.key,
        onPress: press(item.key, newest),
        onHover: hover(item.key)
      },
      [
        ui.col({ key: 'body', grow: 1, shrink: true, gap: 2 }, [
          deps.look.refLine('pull', item.pull.ref, item.pull.state, { counts: false }),
          ...(newest === undefined
            ? []
            : [
                ui.text(newest.title || I18n.T('side.untitled'), {
                  key: 'session',
                  size: 12,
                  color: 'text-weak',
                  truncate: true
                })
              ])
        ]),
        ui.text(I18n.T('browser.sessions', { count }), {
          key: 'count',
          size: 12,
          color: 'text-faint',
          noWrap: true
        })
      ]
    );
  };

  // Body --------------------------------------------------------------------------------------

  const note = (key: string, text: string) =>
    ui.text(text, { key, size: 12, color: 'text-weak', px: 8, py: 4 });

  const tabs = (shown: Listing) =>
    ui.row(
      { key: 'tabs', gap: 2, align: 'center', role: 'group', label: I18n.T('browser.views') },
      VIEWS.map((view) => {
        const icon = TAB_ICONS[view];
        return ui.row(
          {
            key: `tab-${view}`,
            gap: 4,
            align: 'center',
            px: 8,
            h: 26,
            radius: 6,
            hover: 'surface-hover',
            selected: state.view === view,
            role: 'tab',
            label: I18n.T(`browser.view.${view}`),
            onPress: () => switchView(view)
          },
          [
            ...(icon === undefined ? [] : [ui.icon(icon, { size: 14, color: 'icon-weak' })]),
            ui.text(I18n.T(`browser.view.${view}`), { size: 13, color: 'text-chrome' }),
            ui.text(`${shown.counts[view]}`, { size: 12, color: 'text-faint', tabular: true })
          ]
        );
      })
    );

  const scopeButton = () =>
    ui.button({
      key: 'scope',
      icon: 'folder',
      size: 'small',
      variant: 'ghost',
      text:
        state.pick === 'project' && state.origin !== undefined
          ? baseName(state.origin.directory)
          : I18n.T('browser.scope.all'),
      label: I18n.T('browser.scope'),
      disabled: state.origin === undefined,
      onPress: () => setScope(state.pick === 'all' ? 'project' : 'all')
    });

  const hint = (key: string, label: string, command?: string) =>
    ui.row({ key: `hint-${label}`, gap: 4, align: 'center' }, [
      command === undefined ? ui.keybind({ keys: key }) : ui.keybind({ command }),
      ui.text(label, { size: 12, color: 'text-weak' })
    ]);
  const commandId = (action: Action) => `${ctx.id}.browser.${action}`;

  const notes = (shown: Listing, models: readonly BrowserModel[]): UiNode[] => {
    const nodes: UiNode[] = [];
    const missing = models.filter((model) => model.missing());
    if (missing.length > 0) {
      nodes.push(
        note(
          'plugin-missing',
          Servers.List().length < 2
            ? I18n.T('browser.pluginMissing')
            : I18n.T('browser.pluginMissingOn', {
                count: missing.length,
                machines: I18n.List(missing.map((model) => machine(model.server) ?? model.server))
              })
        )
      );
    }
    if (shown.search?.status === 'error' && state.view !== 'pulls') {
      nodes.push(note('search-failed', I18n.T('browser.search.failed')));
    }
    if (shown.status === 'ready') {
      for (const model of models) {
        if (model.data().status !== 'error') continue;
        nodes.push(
          note(
            `failed-${model.server}`,
            I18n.T('browser.machine.failed', { machine: machine(model.server) ?? model.server })
          )
        );
      }
    }
    if (state.pick === 'all') {
      for (const server of Servers.List()) {
        if (server.state === 'ready') continue;
        nodes.push(
          note(`offline-${server.key}`, I18n.T('browser.machine.offline', { machine: server.name }))
        );
      }
    }
    return nodes;
  };

  const list = (shown: Listing, models: readonly BrowserModel[], now: number): UiNode => {
    if (shown.status === 'loading' || (models.length === 0 && shown.items.length === 0)) {
      return ui.box({ key: 'state', w: 'full', grow: 1, center: true }, [ui.loader({ size: 20 })]);
    }
    if (shown.status === 'error') {
      return ui.col({ key: 'state', w: 'full', grow: 1, center: true, gap: 8 }, [
        ui.text(I18n.T('browser.error'), { size: 13, color: 'text-weak' }),
        ui.button({
          key: 'retry',
          text: I18n.T('browser.retry'),
          size: 'small',
          onPress: () => void load(true)
        })
      ]);
    }
    if (shown.rows.length === 0) {
      const empty =
        shown.search !== undefined && state.view !== 'pulls'
          ? 'browser.empty.search'
          : `browser.empty.${state.view}`;
      return ui.box({ key: 'state', w: 'full', grow: 1, center: true }, [
        ui.text(I18n.T(empty), { size: 13, color: 'text-weak' })
      ]);
    }
    // Pinned rows show their slot, the key that opens them.
    const slots = new Map(deps.sessions.pins().map((pin, index) => [pin.sessionId, index + 1]));
    const items = shown.items;
    const selectedIndex = items.findIndex((item) => item.key === state.selected);
    return ui.virtualList({
      key: 'list',
      w: 'full',
      grow: 1,
      minH: 0,
      count: items.length,
      estimatedRowHeight: 44,
      version: version(),
      rowKey: (index: number) => items[index]?.key ?? `${index}`,
      ...(selectedIndex === -1 ? {} : { scrollToIndex: selectedIndex }),
      renderRow: (index: number) => {
        const item = items[index];
        if (item === undefined) return ui.box({}, []);
        if (item.kind === 'header') return header(item, now);
        if (item.kind === 'pull') return pullRow(item);
        const inPinned = state.view === 'active' && shown.search === undefined;
        return sessionRow(item.session, shown, now, inPinned ? (slots.get(item.key) ?? 0) : 0);
      }
    });
  };

  const hints = (models: readonly BrowserModel[]) => {
    const allMissing = models.length > 0 && models.every((model) => model.missing());
    const pulls = state.view === 'pulls';
    return ui.row({ key: 'hints', w: 'full', gap: 12, align: 'center', px: 12, py: 8 }, [
      hint('enter', I18n.T('browser.hint.open')),
      ...(pulls
        ? []
        : [
            hint('alt+f', I18n.T('browser.hint.pin'), commandId('pin')),
            hint(
              'alt+s',
              I18n.T(state.view === 'archived' ? 'browser.hint.restore' : 'browser.hint.archive'),
              commandId('archive')
            ),
            ...(allMissing ? [] : [hint('alt+q', I18n.T('browser.hint.done'), commandId('done'))])
          ]),
      ...(allMissing ? [] : [hint('alt+g', I18n.T('browser.hint.web'), commandId('web'))]),
      ui.spacer({}),
      hint('alt+p', I18n.T('browser.hint.scope'), commandId('scope'))
    ]);
  };

  ctx.AddDialog({
    id: BROWSER,
    title: I18n.T('browser.title'),
    size: 'x-large',
    onDismiss: closed,
    render: (view) =>
      view.Memo('browser', `${version()}:${state.view}:${state.pick}`, () => {
        const now = System.Now();
        const shown = current();
        const models = listed();
        const selected = selectedSession();
        const owner = selected === undefined ? undefined : shown.owners.get(selected.id);
        const main: UiNode[] = [
          ui.col({ key: 'island', h: 'full', grow: 1, shrink: true, minW: 0, gap: 4 }, [
            ui.row({ key: 'search', w: 'full', gap: 4, align: 'center' }, [
              ui.field({
                key: 'search-field',
                editor,
                grow: 1,
                icon: 'magnifying-glass',
                placeholder: I18n.T(
                  state.view === 'pulls' ? 'browser.search.pulls' : 'browser.search.placeholder'
                ),
                clearable: state.query !== '',
                keys: ['ArrowUp', 'ArrowDown', 'Escape'],
                onSubmit: (event: UiEvent) => open(selectedSession(), event.mod === true)
              }),
              ui.iconButton({
                key: 'new',
                icon: 'plus',
                size: 'small',
                label: I18n.T('browser.new'),
                help: I18n.T('browser.new'),
                onPress: newSession
              })
            ]),
            ...notes(shown, models),
            list(shown, models, now)
          ])
        ];
        if (showPreview) {
          main.push(
            ui.col(
              {
                key: 'preview-column',
                h: 'full',
                w: Math.round(880 * previewShare),
                shrink: false,
                fill: 'bg-weak',
                radius: 8
              },
              [
                selected === undefined || owner === undefined
                  ? note('preview-empty', I18n.T('browser.preview.empty'))
                  : preview.render(selected, owner, owner.running(selected), now)
              ]
            )
          );
        }
        return ui.frame(
          {
            key: 'browser',
            w: 'full',
            h: 'full',
            direction: 'col',
            gap: 8,
            pad: 12,
            keys: LIST_KEYS,
            onKey: (event: UiEvent) => {
              const name = event.keyName;
              if (name === 'ArrowDown') move(1);
              else if (name === 'ArrowUp') move(-1);
              else if (name === 'Enter') open(selectedSession());
              else if (name === 'mod+Enter') open(selectedSession(), true);
              else {
                const command = IN_DIALOG.find((item) => item.bind === name);
                if (command !== undefined) run(command.action);
              }
            }
          },
          [
            ui.row({ key: 'bar', w: 'full', gap: 12, align: 'center' }, [
              ui.text(I18n.T('browser.title'), {
                size: 15,
                weight: 'semibold',
                color: 'text-strong'
              }),
              tabs(shown),
              ui.spacer({}),
              scopeButton()
            ]),
            ui.row({ key: 'main', w: 'full', grow: 1, minH: 0, gap: 12 }, main),
            hints(models)
          ]
        );
      })
  });
}
