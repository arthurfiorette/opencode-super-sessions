import type { SessionInfo } from '@opencode/client';
import {
  type Context,
  createLatest,
  type DialogHandle,
  type Persisted,
  type PluginIconName,
  type ServerRef,
  type SessionRef,
  usePlugin
} from '@opencode/plugin/gui';
import { createMemo, createSignal, For, onCleanup, onMount, Show, untrack } from 'solid-js';
import {
  type DraftTarget,
  NEW_SESSION_KEY,
  openSession,
  openWebLink,
  PICKER_KEY,
  PIN_KEY,
  type ProjectLook,
  startDraft
} from '../../host/gui.js';
import { type PageView, VIEWS } from '../../page/state.js';
import { refUrl } from '../../refs/look.js';
import { refKey } from '../../refs/ref.js';
import { rowRefs, workLinks } from '../../refs/summary.js';
import { type LinkScope, LinkScopeProvider } from '../links.js';
import { Octicon, type OcticonName } from '../octicons.js';
import type { Pins } from '../pins.js';
import { createProjectLooks } from '../project-looks.js';
import type { RefsStore } from '../refs-store.js';
import { serverFor } from '../server.js';
import {
  createDwell,
  createListState,
  createPick,
  createRowActions,
  ListBody,
  PluginNote,
  projectSources,
  RowButtons,
  sessionStatus
} from './list.js';
import type { Machines, Origin } from './machines.js';
import { ProjectPicker } from './picker.js';
import { type BrowserPrefs, opensOnAll } from './prefs.js';
import { Preview } from './preview.js';
import { searchProjects } from './project-search.js';
import { createProjects, type ProjectEntry } from './projects.js';
import { ProjectList, ProjectPreview } from './projects-view.js';
import { PullItem, SessionRow } from './row.js';
import { createBrowserView } from './view.js';

/** Where the dialog lists from, decided when it opens. */
interface BrowserTarget {
  /** The routed session's server, or the app's own on Home. */
  readonly server: ServerRef;
  /** The routed session, whose project "this project" is; undefined on Home. */
  readonly origin: Origin | undefined;
}

// The session browser dialog: the TUI's browser (src/page/view.ts) in the window, on the same
// controller and grouping. Keys, checked against the app's and the text field's (see `onKeyDown`):
// up and down move, tab and shift+tab switch views, enter opens in a focused tab and mod+enter in
// the background, alt+f pins or unpins, alt+s archives or restores, alt+q marks Done or not Done, alt+g opens the
// session's pull request, issue or link, alt+p opens the project picker, alt+n starts a new
// session from the search and f5 reloads the session from its forge.

/** The dialog's chords without a letter that its hints show. */
const KEYS = { open: 'enter' } as const;

/** The dialog's views: the TUI's, then Projects. */
type DialogView = PageView | 'projects';

/** The dialog's views in tab order. */
const DIALOG_VIEWS: readonly DialogView[] = [...VIEWS, 'projects'];

/** The TUI's tab icons (`tabLabel` in src/page/view.ts); Active has none. */
export const TAB_ICONS: Record<PageView, OcticonName | undefined> = {
  active: undefined,
  done: 'check-circle',
  archived: 'archive',
  pulls: 'git-pull-request'
};

/**
 * The orange end of the title's fade, by app mode: the TUI's (`TITLE_ORANGE` in
 * src/page/icons.ts). The app has no orange variable, so it is a fixed color here too; the fade
 * starts from the app's warning color, as the TUI's starts from the theme's.
 */
const TITLE_ORANGE = { dark: '#fe8019', light: '#af3a03' } as const;

/** The preview's share of the dialog's width: the TUI's `previewWidth` option, 0.4 by default. */
function previewShareOf(value: unknown): number {
  return typeof value === 'number' && value >= 0.2 && value <= 0.7 ? value : 0.4;
}

/** What an `alt` chord does. */
type AltAction = 'pin' | 'archive' | 'done' | 'web' | 'project' | 'new';

/**
 * The `alt` chords by physical key. On macOS `alt` turns a letter into another character
 * (`alt+s` types `ß`), so `event.key` cannot name them; `event.code` names the key by its QWERTY
 * position on every layout.
 */
const ALT_CODES: Record<string, AltAction> = {
  [PIN_KEY.code]: 'pin',
  KeyS: 'archive',
  KeyQ: 'done',
  KeyG: 'web',
  [PICKER_KEY.code]: 'project',
  [NEW_SESSION_KEY.code]: 'new'
};

/** The physical key of each `alt` chord: the inverse of {@link ALT_CODES}. */
const ALT_KEYS: Record<AltAction, string> = {
  pin: PIN_KEY.code,
  archive: 'KeyS',
  done: 'KeyQ',
  web: 'KeyG',
  project: PICKER_KEY.code,
  new: NEW_SESSION_KEY.code
};

/**
 * The Keyboard API's layout map, which names the character each physical key types on the user's
 * layout. Chromium, and so Electron, has it; the DOM types do not list it yet.
 */
interface KeyboardLayout {
  getLayoutMap(): Promise<ReadonlyMap<string, string>>;
}

/**
 * The `alt` chord of an action as the hints and tooltips show it: the letter the user's layout
 * types on the chord's physical key, or the QWERTY letter while the layout is unknown.
 */
function altChord(action: AltAction, layout: ReadonlyMap<string, string> | undefined): string {
  const code = ALT_KEYS[action];
  const typed = layout?.get(code);
  // Only a single letter reads as a key; the keybind parser takes `+` and spaces as separators.
  const letter = typed !== undefined && /^\p{L}$/u.test(typed) ? typed : code.slice(3);
  return `alt+${letter.toLowerCase()}`;
}

/**
 * Opens the browser over whatever the window shows. "This project" is the routed session's
 * project, so it is read once here; on Home the dialog lists every project. `refs` is the store
 * the side tab's Work section reads too, so the preview shares its entries and refreshes.
 * `machines` holds every server's browser model, which outlives the dialog, and `pinning` the
 * window's pins with the pin button's icons. `closed` runs once the dialog closes, however it
 * closes.
 */
export function openBrowser(
  ctx: Context,
  prefs: Persisted<BrowserPrefs, BrowserPrefs>,
  refs: RefsStore,
  machines: Machines,
  pinning: Pinning,
  closed: () => void = () => {}
): DialogHandle {
  const routed = ctx.sessions.current();
  const server = serverFor(ctx, routed);
  const target: BrowserTarget | undefined =
    server === undefined
      ? undefined
      : {
          server,
          origin:
            routed === undefined
              ? undefined
              : { server: routed.server.id, id: routed.id, directory: routed.directory }
        };
  // The dialog's title keeps naming it for screen readers; browser.css hides it from view, since
  // the browser draws its own header with the TUI's gradient title and its own `esc`.
  return ctx.dialogs.open((dialog) => {
    // The dialog's root is disposed when it closes, by esc, a click outside or `dialog.close`.
    onCleanup(closed);
    return (
      <ctx.ui.Dialog title={ctx.t('browser.title')} size="x-large" closable={target === undefined}>
        <Show when={target} fallback={<p class="ss-note">{ctx.t('browser.noServer')}</p>}>
          {(current) => (
            <SessionBrowser
              target={current()}
              machines={machines}
              prefs={prefs}
              refs={refs}
              pinning={pinning}
              close={dialog.close}
            />
          )}
        </Show>
      </ctx.ui.Dialog>
    );
  });
}

/** Props of {@link SessionBrowser}. */
interface SessionBrowserProps {
  readonly target: BrowserTarget;
  /** Every server's browser model, kept between opens. */
  readonly machines: Machines;
  readonly prefs: Persisted<BrowserPrefs, BrowserPrefs>;
  readonly refs: RefsStore;
  readonly pinning: Pinning;
  readonly close: () => void;
}

/** The window's pins and the pin button's icons, which the bundle declares. */
export interface Pinning {
  readonly pins: Pins;
  readonly icons: { readonly pin: PluginIconName; readonly unpin: PluginIconName };
}

/** The dialog's content: the header with the project picker, the list and the preview. */
function SessionBrowser(props: SessionBrowserProps) {
  const ctx = usePlugin();
  const target = untrack(() => props.target);
  const home = target.origin === undefined;
  const machines = untrack(() => props.machines);
  // The project pick: every project on Home, where no project is routed, else the user's last
  // pick, read once per open. A pick of a project reopens on the routed session's project.
  machines.select(
    home ||
      opensOnAll(
        untrack(() => props.prefs.value),
        ctx.options.scope
      )
      ? { type: 'all' }
      : { type: 'routed' }
  );
  /** Whether the dialog lists every project now. */
  const allProjects = () => machines.pick().type === 'all';
  const [view, setView] = createSignal<DialogView>('active');
  const [query, setQuery] = createSignal('');
  const projectsView = () => view() === 'projects';
  /** The session view the list shows; the Projects view keeps the Active lists loaded. */
  const sessionView = (): PageView => {
    const current = view();
    return current === 'projects' ? 'active' : current;
  };
  const pins = untrack(() => props.pinning.pins);
  const browser = createBrowserView(machines, {
    target: () => ({ origin: target.origin, pick: machines.pick() }),
    view: sessionView,
    query: () => (projectsView() ? '' : query()),
    pins: pins.all
  });
  const store = browser.data;
  const pullView = () => view() === 'pulls';
  const list = createListState(browser, sessionView);
  const { selected, pull, selectedPull, setSelected, setPull } = list;
  /** The session the keys act on; none in the Projects view. */
  const current = () => (projectsView() ? undefined : list.current());
  const row = createRowActions(ctx, browser, () => target.server);
  const { serverOf, live, running, waiting, archive, toggleDone } = row;

  /**
   * The open session a row's links belong to: the row's own when it is routed or open in a tab,
   * else the routed one, so the app's link setting can open them in that session's browser pane.
   * On Home, with no tab of the row open, there is none and links go to the system browser.
   */
  const linkSession = (id: string | undefined): SessionRef | undefined =>
    ctx.sessions
      .list()
      .find((open) => id !== undefined && open.server.id === serverOf(id).id && open.id === id) ??
    ctx.sessions.current();
  /**
   * The links of the row `id()` gives. A page the app opens in its pane opens under this dialog,
   * so the dialog closes, and the row's tab comes to the front when it is not the routed one.
   */
  const linkScope = (id: () => string | undefined): LinkScope => ({
    session: () => linkSession(id()),
    opened(where, session) {
      if (where !== 'app') return;
      if (session !== undefined && session.key !== ctx.sessions.current()?.key) {
        openSession(ctx.tabs, { server: session.server.id, id: session.id }, true);
      }
      props.close();
    }
  });
  // The routed session's project carries the user's local name and icon.
  const looks = createProjectLooks(() => {
    const project = ctx.sessions.current()?.project;
    return project === undefined
      ? undefined
      : { server: target.server.id, id: project.id, name: project.name, icon: project.icon };
  });
  /** The project avatar a row draws: one cached object per project (src/gui/project-looks.ts). */
  const projectOf = (session: SessionInfo): ProjectLook =>
    looks.of(serverOf(session.id), session.projectID, session.location.directory);
  /**
   * A row's description, as the app's session search writes it: the project in a list of every
   * project, then the machine of a session on another server (`PALETTE_ROW` in src/host/gui.ts).
   */
  const describe = (session: SessionInfo): string | undefined => {
    const machine = browser.machine(session.id);
    const project = allProjects() ? projectOf(session).name : undefined;
    if (project !== undefined && machine !== undefined) {
      return ctx.t('browser.location', { project, machine });
    }
    return project ?? machine;
  };
  // The TUI's `preview` and `previewWidth` options, which the GUI gets unparsed.
  const showPreview = ctx.options.preview !== false;
  const previewShare = previewShareOf(ctx.options.previewWidth);
  const titleEnd = () => TITLE_ORANGE[ctx.appearance.mode() === 'light' ? 'light' : 'dark'];

  // Every machine's projects, from their loaded lists.
  const projects = createProjects({
    machines: projectSources(machines),
    origin: () => target.origin,
    all: allProjects,
    status: (server, session) => sessionStatus(machines, server, session),
    looks
  });
  // A pick lists the project's sessions, keeping the view and the search, and selects the first
  // row, at the top of the list.
  const { pickedKey, pick } = createPick(machines, projects, props.prefs, () => {
    setSelected(undefined);
    setPull(undefined);
    listElement?.scrollTo?.({ top: 0 });
  });
  const [picking, setPicking] = createSignal(false);

  // The Projects view: every machine's projects the search matches, and the selected one, the
  // first until the user picks another.
  const headed = () => machines.servers().length > 1;
  // The picker's ranking (project-search.ts), so both find a project the same way.
  const projectRows = createMemo(() => searchProjects(projects.entries(), query()));
  const [projectPick, setProjectPick] = createSignal<string>();
  const selectedProject = () => {
    const rows = projectRows();
    return rows.find((project) => project.key === projectPick()) ?? rows[0];
  };
  /** Moves the project selection by `delta` rows, clamped to the list. */
  const moveProject = (delta: number) => {
    const rows = projectRows();
    const index = rows.findIndex((project) => project.key === selectedProject()?.key);
    setProjectPick(rows[Math.min(rows.length - 1, Math.max(0, index + delta))]?.key);
  };

  // The selected row scrolls into view as the keys move it, and only then: a row the pointer
  // selected is under it already, and the first selection of a list is its top row at the top.
  // Each scroll forces a layout of the mounted rows in the task that asked for it.
  const elements = new Map<string, HTMLElement>();
  /** Moves the selection by keys: drops a pending hover selection and shows the new row. */
  const moveByKeys = (delta: number) => {
    dwell.cancel();
    if (projectsView()) moveProject(delta);
    else list.move(delta);
    const key = projectsView() ? selectedProject()?.key : pullView() ? pull() : selected();
    if (key !== undefined) elements.get(key)?.scrollIntoView?.({ block: 'nearest' });
  };
  // Resting the pointer on a row selects it (ROW_DWELL in list.tsx).
  const dwell = createDwell();
  /**
   * Remembers a row's element under its key while the row is on screen. Called from the row's
   * `ref`, under the row's owner, so the entry leaves with the row.
   */
  const track = (key: string) => (element: HTMLElement) => {
    elements.set(key, element);
    onCleanup(() => {
      if (elements.get(key) === element) elements.delete(key);
    });
  };

  // The user's keyboard layout, for the letters of the `alt` hints. Undefined where the Keyboard
  // API is missing, and the hints show the QWERTY letters.
  const layout = createLatest(
    () => (navigator as Navigator & { keyboard?: KeyboardLayout }).keyboard,
    (keyboard) => keyboard.getLayoutMap()
  );
  const alt = (action: AltAction) => altChord(action, layout.latest);

  let root: HTMLDivElement | undefined;
  let listElement: HTMLDivElement | undefined;
  let search: HTMLElement | undefined;
  onMount(() => {
    search = root?.querySelector('input') ?? undefined;
    search?.focus();
  });

  const toast = (title: string) => ctx.toast.show({ title, variant: 'error' });
  /** Selects the first row of a new list, at the top. */
  const restart = () => {
    dwell.cancel();
    setSelected(undefined);
    setPull(undefined);
    setProjectPick(undefined);
    listElement?.scrollTo?.({ top: 0 });
  };
  const switchView = (to: DialogView) => {
    setView(to);
    restart();
  };
  /** Opens the session in a tab, focused unless `background`, and closes the dialog. */
  const open = (session: SessionInfo | undefined, background = false) => {
    if (session === undefined) return;
    openSession(ctx.tabs, { server: serverOf(session.id).id, id: session.id }, !background);
    if (!background) props.close();
  };
  /**
   * A click on a row: opens its session, focused and closing the dialog, or with cmd or ctrl in
   * the background, keeping the dialog open on that row.
   */
  const clickOpen = (event: MouseEvent, session: SessionInfo | undefined, select: () => void) => {
    const background = event.metaKey || event.ctrlKey;
    if (background) {
      dwell.cancel();
      select();
    }
    open(session, background);
  };
  /** Lists a project's sessions in the Active view; the project search does not carry over. */
  const scopeTo = (project: ProjectEntry | undefined) => {
    if (project === undefined) return;
    pick(project);
    setQuery('');
    switchView('active');
  };
  /**
   * The picker's "Add project": the app's folder picker, which adds the folder as a project on the
   * machine and opens a new session there (ADD_PROJECT in src/host/gui.ts). That draft is where
   * the user goes next, so the browser closes first.
   */
  const addProject = (server: ServerRef) => {
    props.close();
    ctx.layout.project(server.id, ctx.t('browser.picker.openTitle'));
  };
  /**
   * Where a session started from the search runs. A picked project runs it in the project's root
   * on the project's machine, and a picked directory there. With All, it runs where the app's own
   * "New session" would over the routed session: that session's server and directory
   * (NEW_TAB_COMMAND in src/host/gui.ts). The routed project falls back to the same place until
   * its server knows the routed session. On Home with All the place is the app's to choose, so
   * there is none here.
   */
  const draftTarget = (): DraftTarget | undefined => {
    const picked = machines.pick();
    const routed =
      target.origin === undefined
        ? undefined
        : { server: target.origin.server, directory: target.origin.directory };
    if (picked.type === 'all') return routed;
    const project = projects.entries().find((entry) => entry.key === pickedKey());
    if (project !== undefined) return { server: project.server.id, directory: project.look.root };
    if (picked.type === 'directory') return { server: picked.server, directory: picked.directory };
    return picked.type === 'routed' ? routed : undefined;
  };
  /**
   * The `+` at the end of the search field and `alt+n`: the user searched and did not find the
   * session, so the app's new-session draft opens with the query in its composer, unsent, and the
   * browser closes first, as for "Add project", so the draft takes the focus. When only the app's
   * own command could open the draft, the query cannot reach its composer and goes to the
   * clipboard instead.
   */
  const newSession = () => {
    const text = query().trim();
    props.close();
    const started = startDraft(ctx, draftTarget(), text);
    if (started === 'none') toast(ctx.t('browser.new.failed'));
    else if (started === 'blank' && text !== '') {
      ctx.system.copy(text).then(
        () => ctx.toast.show({ title: ctx.t('browser.new.copied') }),
        () => toast(ctx.t('browser.new.copyFailed'))
      );
    }
  };
  /** Gives the search field the focus back after the picker closed, unless something took it. */
  const refocus = () => {
    if (root?.isConnected && !root.contains(document.activeElement)) search?.focus();
  };
  /** Opens a session the Projects view lists, on its project's own machine. */
  const openListed = (project: ProjectEntry, session: SessionInfo) => {
    openSession(ctx.tabs, { server: project.server.id, id: session.id }, true);
    props.close();
  };
  /**
   * Opens the selected pull request in the Pull requests view; otherwise the selected session's
   * first line: its main pull request, else its first issue, else its newest work link.
   */
  const openWeb = () => {
    const session = current();
    const scope = linkScope(() => session?.id);
    /** Opens a page as a click on the row's own link would. */
    const go = (url: string) => {
      const link = scope.session();
      const where = openWebLink(ctx, url, link);
      scope.opened?.(where, link);
    };
    const item = pullView() ? selectedPull() : undefined;
    if (item !== undefined) return go(refUrl(item.ref, item.state));
    const refs = session === undefined ? undefined : store.refs[session.id];
    const summary = refs === undefined ? undefined : rowRefs(refs);
    const primary = summary?.prs[0] ?? summary?.issues[0];
    const url =
      primary !== undefined
        ? refUrl(primary, refs?.states[refKey(primary)])
        : refs === undefined
          ? undefined
          : workLinks(refs)[0]?.url;
    if (url === undefined) ctx.toast.show({ title: ctx.t('browser.open.none') });
    else go(url);
  };
  /** Pins the session on its own server at the end of the pins, or unpins it. */
  const togglePin = (session: SessionInfo | undefined) => {
    if (session !== undefined) pins.toggle(serverOf(session.id).id, session.id);
  };
  /** Whether a row's session is pinned, on the server the row came from. */
  const pinnedRow = (session: SessionInfo) => pins.has(serverOf(session.id).id, session.id);
  /** The slot a row's pin shows in the Active view, where Pinned lists the pins in order. */
  const pinSlot = (session: SessionInfo) =>
    view() === 'active' ? pins.slot(serverOf(session.id).id, session.id) : undefined;
  /** Refetches the selected session's refs, branch pull requests and checkout, past the caches. */
  const reload = async () => {
    const session = current();
    const model = session === undefined ? undefined : browser.modelOf(session.id);
    if (session === undefined || model === undefined || model.missing()) return;
    try {
      await model.controller.reload(session.id);
    } catch {
      toast(ctx.t('browser.reload.failed'));
    }
  };

  /**
   * The dialog's keys. The app runs no command keybind while a dialog is open, so only the
   * search field and the dialog itself can clash: arrows and tab do nothing useful in a one-line
   * field, enter has no submit there, the `alt` letters only type symbols on macOS and nothing
   * elsewhere, and f5 is the browser panel's reload, a command the dialog already suspends.
   * `alt+p` opens the project picker (PICKER_KEY in src/host/gui.ts), a dialog above this one
   * that takes the keys until it closes. `alt+n` (NEW_SESSION_KEY) does what the search field's
   * `+` does, outside the Projects view. Enter on a focused button or link stays that control's. Tab switches
   * views only from the search field or the dialog itself; on a button or link it moves the focus
   * as usual, so the keyboard reaches the picker, Retry and the preview's buttons. Without the
   * server plugin on the selected row's
   * server, `alt+q`, `alt+g` and f5 have nothing to act on and do nothing; their hints are
   * hidden while no listed server has it.
   */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    const plain = !mod && !event.altKey && !event.shiftKey;
    const onlyAlt = event.altKey && !mod && !event.shiftKey;
    const selectedSession = current();
    const missing =
      selectedSession === undefined ? browser.allMissing() : browser.missing(selectedSession.id);
    let handled = true;
    if (event.key === 'ArrowDown' && plain) moveByKeys(1);
    else if (event.key === 'ArrowUp' && plain) moveByKeys(-1);
    else if (
      event.key === 'Tab' &&
      !mod &&
      !event.altKey &&
      (event.target === search || event.target === root)
    ) {
      const index = DIALOG_VIEWS.indexOf(view()) + (event.shiftKey ? -1 : 1);
      switchView(DIALOG_VIEWS[(index + DIALOG_VIEWS.length) % DIALOG_VIEWS.length] ?? 'active');
    } else if (event.key === 'Enter' && !event.altKey && !event.shiftKey) {
      if (event.target instanceof Element && event.target.closest('button, a')) return;
      if (projectsView()) scopeTo(selectedProject());
      else open(current(), mod);
    } else if (event.key === 'F5' && plain) void reload();
    else if (onlyAlt && ALT_CODES[event.code] !== undefined) {
      // Taken even when it does nothing, so the field does not type the key's `alt` symbol.
      const action = ALT_CODES[event.code];
      if (action === 'pin') togglePin(current());
      else if (action === 'archive') void archive(current());
      else if (action === 'done') void toggleDone(current());
      else if (action === 'project') setPicking(true);
      else if (action === 'new') {
        // The Projects view's search finds projects, not a prompt.
        if (!projectsView()) newSession();
      } else if (!missing) openWeb();
    } else handled = false;
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    // The keys of the list and its search field bubble here. A native listener: Solid delegates
    // `onKeyDown` to the document, after the dialog's own listeners and too late to keep `tab`
    // from moving the focus.
    <div
      ref={root}
      class="ss-browser"
      data-preview={showPreview ? 'on' : 'off'}
      style={{ '--ss-preview-share': `${previewShare * 100}%` }}
      tabIndex={-1}
      on:keydown={onKeyDown}
    >
      <div class="ss-browser-bar">
        <span class="ss-title" aria-hidden="true" style={{ '--ss-title-end': titleEnd() }}>
          {ctx.t('browser.title')}
        </span>
        <div class="ss-tabs" role="tablist" aria-label={ctx.t('browser.views')}>
          <For each={DIALOG_VIEWS}>
            {(item) => (
              <button
                type="button"
                role="tab"
                class="ss-tab"
                aria-selected={view() === item}
                data-view={item}
                onClick={() => switchView(item)}
              >
                <Show
                  when={item === 'projects'}
                  fallback={
                    <Show when={item === 'projects' ? undefined : TAB_ICONS[item]}>
                      {(icon) => <Octicon name={icon()} size={14} class="ss-tab-icon" />}
                    </Show>
                  }
                >
                  <ctx.ui.Icon name="folder" size="small" class="ss-tab-icon" />
                </Show>
                <span class="ss-tab-label">{ctx.t(`browser.view.${item}`)}</span>
                <span class="ss-tab-count">
                  {item === 'projects' ? projects.entries().length : browser.counts()[item]}
                </span>
              </button>
            )}
          </For>
        </div>
        <ProjectPicker
          projects={projects.entries()}
          picked={pickedKey()}
          onPick={pick}
          servers={machines.servers().filter((machine) => machine.connected)}
          onAdd={addProject}
          open={picking()}
          setOpen={setPicking}
          onClosed={refocus}
        />
        <CloseHint close={props.close} />
      </div>
      <div class="ss-browser-main">
        <div class="ss-island">
          <SearchField
            label={ctx.t('browser.search')}
            placeholder={ctx.t(
              projectsView()
                ? 'browser.search.projects'
                : pullView()
                  ? 'browser.search.pulls'
                  : 'browser.search.placeholder'
            )}
            value={query()}
            onInput={(value) => {
              setQuery(value);
              restart();
            }}
            onNew={projectsView() ? undefined : newSession}
            newKeys={alt('new')}
          />
          <PluginNote browser={browser} machines={machines} />
          <Show when={store.search?.status === 'error' && !pullView() && !projectsView()}>
            <p class="ss-note">{ctx.t('browser.search.failed')}</p>
          </Show>
          <div
            ref={listElement}
            class="ss-list"
            role="listbox"
            aria-label={ctx.t(`browser.view.${view()}`)}
            aria-busy={browser.loading()}
          >
            <Show
              when={projectsView()}
              fallback={
                <ListBody
                  browser={browser}
                  list={list}
                  view={sessionView()}
                  pull={(item) => (
                    <LinkScopeProvider scope={linkScope(() => item.sessions[0]?.id)}>
                      <PullItem
                        pull={item}
                        selected={list.isPull(item.key)}
                        ref={track(item.key)}
                        onOpen={(event) =>
                          clickOpen(event, item.sessions[0], () => setPull(item.key))
                        }
                        onEnter={() => dwell.start(() => setPull(item.key))}
                        onLeave={dwell.cancel}
                      />
                    </LinkScopeProvider>
                  )}
                  session={(item) => (
                    <LinkScopeProvider scope={linkScope(() => item.id)}>
                      <SessionRow
                        session={live(item)}
                        view={store.refs[item.id]}
                        selected={list.isSelected(item.id)}
                        running={running(item)}
                        waiting={waiting(item.id)}
                        now={browser.now()}
                        ageFrom={
                          store.search !== undefined
                            ? 'activity'
                            : view() === 'archived'
                              ? 'archived'
                              : view() === 'done'
                                ? 'done'
                                : 'activity'
                        }
                        pinned={pinnedRow(item)}
                        slot={pinSlot(item)}
                        actions={
                          <RowButtons
                            session={item}
                            browser={browser}
                            actions={row}
                            pins={pins}
                            icons={props.pinning.icons}
                            keys={alt}
                          />
                        }
                        project={projectOf(item)}
                        description={describe(item)}
                        ref={track(item.id)}
                        onOpen={(event) => clickOpen(event, item, () => setSelected(item.id))}
                        onEnter={() => dwell.start(() => setSelected(item.id))}
                        onLeave={dwell.cancel}
                      />
                    </LinkScopeProvider>
                  )}
                />
              }
            >
              <Show
                when={projectRows().length > 0 || projects.offline().length > 0}
                fallback={
                  <div class="ss-state" data-empty>
                    <p class="ss-note">{ctx.t('browser.empty.projects')}</p>
                  </div>
                }
              >
                <ProjectList
                  projects={projectRows()}
                  offline={projects.offline()}
                  selected={selectedProject()?.key}
                  now={browser.now()}
                  onSelect={(project) => setProjectPick(project.key)}
                  onOpen={scopeTo}
                  onSession={openListed}
                  ref={track}
                />
              </Show>
            </Show>
          </div>
        </div>
        {/* A full-height column beside the island, on the dialog's shell surface. */}
        <Show when={showPreview}>
          <aside class="ss-preview">
            <Show
              when={projectsView()}
              fallback={
                <Show
                  when={current()}
                  fallback={<p class="ss-note">{ctx.t('browser.preview.empty')}</p>}
                >
                  {(session) => (
                    <LinkScopeProvider scope={linkScope(() => session().id)}>
                      {/* Keyed by server: the preview reads its server's events and client once. */}
                      <Show when={serverOf(session().id)} keyed>
                        {(server) => (
                          <Preview
                            server={server}
                            session={live(session())}
                            running={running(session())}
                            now={browser.now()}
                            refs={props.refs}
                          />
                        )}
                      </Show>
                    </LinkScopeProvider>
                  )}
                </Show>
              }
            >
              <Show when={selectedProject()} keyed>
                {(project) => (
                  <ProjectPreview
                    project={project}
                    headed={headed()}
                    now={browser.now()}
                    onSession={(session) => openListed(project, session)}
                  />
                )}
              </Show>
            </Show>
          </aside>
        </Show>
      </div>
      {/* The TUI's footer: actions on the selected row on the left, the picker's key on the right. */}
      <div class="ss-hints">
        <div class="ss-hints-actions">
          <Hint
            keys={KEYS.open}
            label={ctx.t(projectsView() ? 'browser.hint.scope' : 'browser.hint.open')}
          />
          <Show
            when={projectsView() ? undefined : pullView()}
            fallback={
              projectsView() ? undefined : (
                <>
                  <Hint keys={alt('pin')} label={ctx.t('browser.hint.pin')} />
                  <Hint
                    keys={alt('archive')}
                    label={ctx.t(
                      view() === 'archived' ? 'browser.hint.restore' : 'browser.hint.archive'
                    )}
                  />
                  <Show when={!browser.allMissing()}>
                    <Hint keys={alt('done')} label={ctx.t('browser.hint.done')} />
                  </Show>
                </>
              )
            }
          >
            <Show when={!browser.allMissing()}>
              <Hint keys={alt('web')} label={ctx.t('browser.hint.web')} />
            </Show>
          </Show>
        </div>
        <Hint keys={alt('project')} label={ctx.t('browser.hint.project')} />
      </div>
    </div>
  );
}

/** One key hint of the dialog's footer: the chord in the app's key chips, then what it does. */
function Hint(props: { keys: string; label: string }) {
  const ctx = usePlugin();
  return (
    <span class="ss-hint">
      <ctx.ui.Keybind keys={ctx.keybinds.keys(props.keys)} />
      <span>{props.label}</span>
    </span>
  );
}

/** Props of {@link SearchField}. */
interface SearchFieldProps {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onInput: (value: string) => void;
  /** Starts a new session from the query; the `+` shows only with it. */
  readonly onNew?: (() => void) | undefined;
  /** The chord of {@link onNew}, which the `+` button's tooltip shows. */
  readonly newKeys: string;
}

/**
 * The search field at the top of the list, as the Settings screen's "Search models" field: the
 * app's text input markup with its magnifying glass (TEXT_INPUT in src/host/gui.ts), filled and
 * without a ring. `ui.TextInput` has no leading icon. A `+` at its end starts a new session from
 * the query, where a search that found nothing leaves the user.
 */
function SearchField(props: SearchFieldProps) {
  const ctx = usePlugin();
  return (
    <div class="ss-search">
      <div
        data-component="text-input-v2"
        data-appearance="base"
        data-surface="base"
        data-leading-icon=""
      >
        <div data-slot="text-input-v2-value">
          <span data-slot="text-input-v2-leading-icon">
            <ctx.ui.Icon name="magnifying-glass" />
          </span>
          <input
            data-slot="text-input-v2-input"
            type="search"
            aria-label={props.label}
            placeholder={props.placeholder}
            value={props.value}
            spellcheck={false}
            autocomplete="off"
            onInput={(event) => props.onInput(event.currentTarget.value)}
          />
          <Show when={props.onNew}>
            {(run) => (
              <ctx.ui.Tooltip value={ctx.t('browser.new')} keys={ctx.keybinds.keys(props.newKeys)}>
                <ctx.ui.IconButton
                  icon="plus"
                  size="small"
                  class="ss-search-new"
                  label={ctx.t('browser.new')}
                  onClick={() => run()()}
                />
              </ctx.ui.Tooltip>
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}

/** The muted `esc` the TUI shows at the top right; a click closes the browser too. */
function CloseHint(props: { close: () => void }) {
  const ctx = usePlugin();
  return (
    <button type="button" class="ss-esc" aria-label={ctx.t('browser.close')} onClick={props.close}>
      esc
    </button>
  );
}
