import type { SessionInfo } from '@opencode/client';
import {
  BROWSER_ACTION_KEYS as ACTION_KEYS,
  coversDisplay,
  BROWSER_FIELD_KEYS as FIELD_KEYS,
  BROWSER_FRAME_KEYS as FRAME_KEYS,
  FULLSCREEN_DIALOG_INSET,
  type BrowserKeyAction as KeyAction,
  type ProjectLook,
  projectLook,
  type WindowControls,
  windowControls
} from '../../host/gui.js';
import { isUnread } from '../../host/session-info.js';
import { type PageView, VIEWS } from '../../page/state.js';
import { refKey } from '../../refs/keys.js';
import { refUrl } from '../../refs/look.js';
import { rowRefs, workLinks } from '../../refs/summary.js';
import { ui } from '../kit/host.js';
import { openUrl } from '../kit/links.js';
import type { Win } from '../kit/window.js';
import { type OcticonName, octicon } from '../octicons.js';
import type { Pins } from '../pins.js';
import type { RefsStore } from '../refs-store.js';
import { createRowActions } from './actions.js';
import { createDwell, createSelection, type ListItem, pullItems, sessionItems } from './list.js';
import { gradientTitle, islandRing, keyChips, scrim } from './look.js';
import type { Machines, Origin } from './machines.js';
import { createPicker, PICKER_POPOVER, PICKER_SPOT, PICKER_WIDTH, type Picker } from './picker.js';
import { browserPrefs, opensOnAll } from './prefs.js';
import { createPreview, type Preview } from './preview.js';
import { searchProjects } from './project-search.js';
import {
  createProjectCatalogs,
  createProjects,
  machineKey,
  type ProjectEntry,
  type Projects,
  projectKey
} from './projects.js';
import { projectPreview, projectRow } from './projects-view.js';
import { groupHeader, groupName, pullRow, type RowChords, sessionRow, smallButton } from './row.js';
import { type BrowserView, createBrowserView } from './view.js';

// The session browser: a dialog over the window with every machine's sessions by view, a search,
// a preview and the project picker. The TUI's browser (src/page/view.ts) in the window, on the
// same controller and grouping, with a Projects view after the TUI's. The search field keeps the
// focus, and the keys reach the browser through it: up and down move, tab and shift+tab switch
// views, enter opens in a focused tab and mod+enter in the background. The letter keys of
// ACTION_KEYS pin, archive, mark Done, open the session's page, refresh its refs, open the
// project picker and start a new session from the search.

/** What {@link addBrowser} needs from the rest of the window. */
interface BrowserDeps {
  readonly refs: RefsStore;
  /** Every server's browser model. */
  readonly machines: Machines;
  /** The window's pins, which Active lists first and the pin key toggles. */
  readonly pins: Pins;
}

/** What the rest of the window does with the browser. */
interface BrowserControls {
  /**
   * Opens the browser over the routed session. While it is open this does nothing, so its keys
   * never stack a second one or reach a command under it.
   */
  open(): void;
}

/** The dialog's id. */
const DIALOG = 'browser';

/** A view of the browser: the TUI's, then Projects. */
type Tab = PageView | 'projects';

/** The views in tab order. */
const TABS: readonly Tab[] = [...VIEWS, 'projects'];

/**
 * The TUI's tab icons (`tabLabel` in src/page/view.ts); Active has none. Projects takes the
 * app's folder.
 */
const TAB_ICONS: Record<Tab, OcticonName | 'folder' | undefined> = {
  active: undefined,
  done: 'check-circle',
  archived: 'archive',
  pulls: 'git-pull-request',
  projects: 'folder'
};

/** The letter actions. */
const KEY_ACTIONS = Object.keys(ACTION_KEYS.other) as KeyAction[];

/** The browser's row height before a row is measured: a title line and one detail line. */
const ROW_ESTIMATE = 52;

/** The browser frame's padding at the sides, and at the top where no window button is in the way. */
const FRAME_X = 16;
const FRAME_Y = 12;
/** The title row's height, and the space between its items. */
const BAR_H = 28;
const BAR_GAP = 16;

/**
 * Where the title row sits in the frame so the window's buttons stay clear of it: after the
 * buttons by the row's own gap, so it reads as a title bar (buttons, title, tabs), and on the
 * traffic lights' middle line, but at least 4 points below the dialog's top edge.
 */
function barInsets(controls: WindowControls): { pt: number; pl: number; pr: number } {
  const clear = (edge: number) =>
    edge === 0 ? 0 : Math.max(0, edge + BAR_GAP - FULLSCREEN_DIALOG_INSET - FRAME_X);
  return {
    pt:
      controls.start === 0
        ? FRAME_Y
        : Math.max(4, Math.round(controls.middle - FULLSCREEN_DIALOG_INSET - BAR_H / 2)),
    pl: clear(controls.start),
    pr: clear(controls.end)
  };
}

/** One open browser: its target, view and list state, from open to close. */
interface Showing {
  readonly origin: Origin | undefined;
  readonly browser: BrowserView;
  readonly picker: Picker;
  readonly preview: Preview;
  readonly projects: Projects;
  view: Tab;
  /** The index of the item the keys last moved to, which the list scrolls into view. */
  scrollTo: number | undefined;
  /** The number of the list since the last open or new list, in its key; see `listTop`. */
  list: number;
  /** The key of the detail line the pointer rested on, whose page a press opens. */
  armed: string | undefined;
  /** The window's buttons over the title row, read once per open. */
  readonly controls: WindowControls;
}

/** A project's name as the sidebar shows one without a name of its own: its last segment. */
function projectName(directory: string): string {
  const trimmed = directory.replace(/[/\\]+$/, '');
  return (
    trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || directory
  );
}

/** Adds the browser's dialog. Call it once in setup. */
export function addBrowser(win: Win, deps: BrowserDeps): BrowserControls {
  const { machines, pins } = deps;
  const { Dialog, Sessions, Tabs, Layout, System, Toast } = win.services;
  const keys = ACTION_KEYS[win.services.App.Platform === 'macos' ? 'macos' : 'other'];
  const fieldKeys = [...FIELD_KEYS, ...Object.values(keys)];
  const frameKeys = [...FRAME_KEYS, ...Object.values(keys)];
  const changed = win.ctx.CreateSignal<[]>();
  const search = win.ctx.CreateEditor('');
  const pickerSearch = win.ctx.CreateEditor('');
  const catalogs = createProjectCatalogs(win);
  const rows = createSelection();
  const pulls = createSelection();
  const projectRows = createSelection();
  const dwell = createDwell();
  const lineDwell = createDwell();
  let showing: Showing | undefined;
  /** The last list's number; see {@link Showing.list}. */
  let lists = 0;

  /** Asks the app to draw the browser again. */
  const redraw = () => changed.Fire();

  /** Ends the showing: its forge calls stop, and the next open starts over. */
  const end = () => {
    const current = showing;
    if (current === undefined) return;
    showing = undefined;
    dwell.cancel();
    lineDwell.cancel();
    current.browser.dispose();
    current.preview.dispose();
    current.picker.dispose();
  };

  /** Closes the browser, however it closes. */
  const close = () => {
    end();
    if (Dialog.IsOpen(DIALOG)) Dialog.Close();
  };

  /** Selects the first row of a new list, at the top. */
  const restart = () => {
    dwell.cancel();
    rows.pick(undefined);
    pulls.pick(undefined);
    projectRows.pick(undefined);
    if (showing !== undefined) {
      showing.scrollTo = 0;
      showing.list = ++lists;
    }
    redraw();
  };

  search.Changed.Connect(() => {
    if (showing !== undefined) restart();
  });

  /** The projects the Projects view lists now, and the selection over them. */
  const projectsOf = (current: Showing) => {
    const entries = searchProjects(current.projects.entries(), search.Text());
    projectRows.sync(entries.map((entry) => entry.key));
    return { entries, selection: projectRows };
  };

  /** The project selected in the Projects view. */
  const selectedProject = (current: Showing): ProjectEntry | undefined => {
    const { entries, selection } = projectsOf(current);
    const key = selection.current();
    return entries.find((entry) => entry.key === key);
  };

  /** The items the list shows now, and the selection over them. */
  const listOf = (current: Showing) => {
    const { browser } = current;
    const serverOf = (id: string) => browser.modelOf(id)?.server ?? '';
    const items =
      current.view === 'projects'
        ? []
        : current.view === 'pulls'
          ? pullItems(browser.pullGroups())
          : sessionItems(browser.groups(), serverOf);
    const selection = current.view === 'pulls' ? pulls : rows;
    // The Projects view keeps the sessions' selection for the way back.
    if (current.view === 'projects') return { items, selection };
    selection.sync(items.filter((item) => item.kind !== 'header').map((item) => item.key));
    return { items, selection };
  };

  /** The session the keys act on: the selected row, or the selected pull request's newest. */
  const selectedSession = (current: Showing): SessionInfo | undefined => {
    const { items, selection } = listOf(current);
    const key = selection.current();
    const item = items.find((entry) => entry.key === key);
    if (item?.kind === 'session') return item.session;
    if (item?.kind === 'pull') return item.pull.sessions[0];
    return undefined;
  };

  /**
   * The open session a row's links belong to: the row's own when it has a tab, else the routed
   * one, so a Shift click opens a page in that session's browser pane.
   */
  const linkSession = (server: string, sessionID: string): string | undefined => {
    const own = Tabs.List().some((tab) => tab.server === server && tab.sessionId === sessionID);
    return own ? sessionID : (Sessions.Routed()?.id ?? undefined);
  };

  /** Opens a session in a tab, focused and closing the browser, or in the background. */
  const openSession = (server: string, sessionID: string, background: boolean) => {
    Tabs.Open({ server, sessionId: sessionID, focus: !background });
    if (!background) close();
  };

  /** Moves the selection by keys: drops a pending hover selection and shows the new row. */
  const moveByKeys = (current: Showing, delta: number) => {
    dwell.cancel();
    if (current.view === 'projects') {
      const { entries, selection } = projectsOf(current);
      selection.move(delta);
      const index = entries.findIndex((entry) => entry.key === selection.current());
      current.scrollTo = index === -1 ? undefined : index;
      return redraw();
    }
    const { items, selection } = listOf(current);
    selection.move(delta);
    const index = items.findIndex((item) => item.key === selection.current());
    const first = items.findIndex((item) => item.kind !== 'header');
    // The first row shows from the list's top, which a new list box does (see `listTop`); the
    // host would align the row itself with the top and hide its group's header.
    current.scrollTo = index === -1 || index === first ? undefined : index;
    redraw();
  };

  /** Shows another view, from its first row. */
  const switchView = (current: Showing, to: Tab) => {
    current.view = to;
    restart();
  };

  /** Scopes the browser to a project from the Projects view, and lists its Active sessions. */
  const scopeTo = (current: Showing, project: ProjectEntry) => {
    current.picker.pick(project);
    search.SetText('');
    switchView(current, 'active');
  };

  /**
   * Refetches the selected session's refs, branch pull requests and checkout past the caches, and
   * the Work list's copy with them. Does nothing on a server without the plugin.
   */
  const reload = async (current: Showing) => {
    const session = selectedSession(current);
    const model = session === undefined ? undefined : current.browser.modelOf(session.id);
    if (session === undefined || model === undefined || model.missing()) return;
    try {
      await model.controller.reload(session.id);
    } catch {
      Toast.Show({ title: win.t('browser.reload.failed'), variant: 'error' });
      return;
    }
    void deps.refs.reload({
      server: model.server,
      sessionID: session.id,
      directory: session.location.directory
    });
  };

  /**
   * The `+` beside the search field and its key: the user searched and did not find the
   * session, so the app's new-session draft opens with the query in its composer, unsent, in the
   * picked project on its machine. The browser closes first, so the draft takes the focus.
   * Without a place to start in, the app's own new draft opens and the query goes to the
   * clipboard instead.
   */
  const newSession = (current: Showing) => {
    const text = search.Text().trim();
    const target = current.picker.draftTarget();
    close();
    if (target !== undefined) {
      Layout.OpenDraft({ serverKey: target.server, directory: target.directory, prompt: text });
      return;
    }
    if (Tabs.Open({}) === null) {
      Toast.Show({ title: win.t('browser.new.failed'), variant: 'error' });
      return;
    }
    if (text !== '') {
      System.CopyText(text);
      Toast.Info(win.t('browser.new.copied'));
    }
  };

  /**
   * Opens the selected pull request in the Pull requests view; otherwise the selected session's
   * first line: its main pull request, else its first issue, else its newest work link.
   */
  const openWeb = (current: Showing) => {
    const session = selectedSession(current);
    if (session === undefined) return;
    const server = current.browser.modelOf(session.id)?.server ?? '';
    const go = (url: string) => openUrl(win, url, linkSession(server, session.id));
    if (current.view === 'pulls') {
      const { items, selection } = listOf(current);
      const item = items.find((entry) => entry.key === selection.current());
      if (item?.kind === 'pull') return go(refUrl(item.pull.ref, item.pull.state));
    }
    const refs = current.browser.data().refs[session.id];
    const summary = refs === undefined ? undefined : rowRefs(refs);
    const primary = summary?.prs[0] ?? summary?.issues[0];
    const url =
      primary !== undefined
        ? refUrl(primary, refs?.states[refKey(primary)])
        : refs === undefined
          ? undefined
          : workLinks(refs)[0]?.url;
    if (url === undefined) Toast.Info(win.t('browser.open.none'));
    else go(url);
  };

  /** One of the browser's keys, from the search field or the browser's frame, by its name. */
  const onKey = (name: string) => {
    const current = showing;
    if (current === undefined) return;
    const key = name.toLowerCase();
    const action = KEY_ACTIONS.find((item) => keys[item] === key);
    if (action !== undefined) runAction(current, action);
    else if (key === 'arrowdown') moveByKeys(current, 1);
    else if (key === 'arrowup') moveByKeys(current, -1);
    else if (key === 'tab' || key === 'shift+tab') {
      const index = TABS.indexOf(current.view) + (key === 'tab' ? 1 : -1);
      switchView(current, TABS[(index + TABS.length) % TABS.length] ?? 'active');
    } else if (key === 'mod+enter') {
      const session = selectedSession(current);
      if (session === undefined) return;
      dwell.cancel();
      openSession(current.browser.modelOf(session.id)?.server ?? '', session.id, true);
    }
  };

  search.KeyPressed.Connect(onKey);

  /**
   * One of the letter actions on the selected row. Without the server plugin on the row's server,
   * Done, the web page and refresh have nothing to act on and do nothing. The Projects view has
   * no session rows, so only the picker and a new session act there.
   */
  const runAction = (current: Showing, action: KeyAction) => {
    if (action === 'project') return current.picker.open();
    if (action === 'new') return newSession(current);
    if (current.view === 'projects') return;
    const session = selectedSession(current);
    const actions = createRowActions(win, current.browser, () => current.origin?.server ?? '');
    if (action === 'reload') void reload(current);
    else if (action === 'pin') {
      if (session !== undefined) pins.toggle(actions.serverOf(session.id), session.id);
    } else if (action === 'archive') void actions.archive(session);
    else if (action === 'done') void actions.toggleDone(session);
    else {
      const missing =
        session === undefined ? current.browser.allMissing() : current.browser.missing(session.id);
      if (!missing) openWeb(current);
    }
  };

  /** The chords the row buttons' tooltips show. */
  const rowChords: RowChords = { pin: keys.pin, archive: keys.archive, done: keys.done };

  /** Opens the selected session in a focused tab, as enter does; scopes to a selected project. */
  const submit = () => {
    const current = showing;
    if (current === undefined) return;
    if (current.view === 'projects') {
      const project = selectedProject(current);
      if (project !== undefined) scopeTo(current, project);
      return;
    }
    const session = selectedSession(current);
    if (session === undefined) return;
    const server = current.browser.modelOf(session.id)?.server ?? current.origin?.server;
    if (server !== undefined) openSession(server, session.id, false);
  };

  /** One key hint of the footer: the chord in the old footer's key chips, then what it does. */
  const hint = (key: string, chord: string, label: string) =>
    ui.row({ key, gap: 6, align: 'center' }, [
      keyChips(chord, win.services.App.Platform),
      ui.text(label, { size: 12, lineHeight: 16, color: 'text-faint', noWrap: true })
    ]);

  /** The hint of a letter action, with the running platform's key. */
  const actionHint = (action: KeyAction, label: string) => hint(action, keys[action], label);

  /** The footer: actions on the selected row on the left, the picker's key on the right. */
  const hints = (current: Showing): UiNode => {
    const { browser } = current;
    const left: UiNode[] = [];
    if (current.view === 'projects') {
      left.push(hint('open', 'enter', win.t('browser.hint.scope')));
    } else if (current.view === 'pulls') {
      left.push(hint('open', 'enter', win.t('browser.hint.open')));
      if (!browser.allMissing()) left.push(actionHint('web', win.t('browser.hint.web')));
    } else {
      left.push(hint('open', 'enter', win.t('browser.hint.open')));
      left.push(actionHint('pin', win.t('browser.hint.pin')));
      left.push(
        actionHint(
          'archive',
          win.t(current.view === 'archived' ? 'browser.hint.restore' : 'browser.hint.archive')
        )
      );
      if (!browser.allMissing()) {
        left.push(actionHint('done', win.t('browser.hint.done')));
        left.push(actionHint('reload', win.t('browser.hint.reload')));
      }
    }
    return ui.row({ key: 'hints', w: 'full', gap: 16, align: 'center', justify: 'between' }, [
      ui.row({ key: 'actions', gap: 16, align: 'center', wrap: true, shrink: true }, left),
      actionHint('project', win.t('browser.hint.project'))
    ]);
  };

  /**
   * The view tabs with their counts, as the app's segmented control drew them in the old browser:
   * a 28-point track of layer-01 in a hairline ring, the picked view on the base surface in a
   * stronger ring, 13-point labels and the count after each in faint 11-point figures.
   * `ui.tabs` boxes each count in a chip and draws 12-point labels.
   */
  const tabs = (current: Showing): UiNode => {
    const counts = current.browser.counts();
    return ui.row(
      {
        key: 'views',
        role: 'group',
        label: win.t('browser.views'),
        h: 28,
        radius: 6,
        fill: 'surface-1',
        border: 'border-base',
        borderWidth: 0.5,
        align: 'center',
        shrink: true,
        minW: 0,
        clip: true
      },
      TABS.map((view) => {
        const icon = TAB_ICONS[view];
        const picked = view === current.view;
        const label = win.t(`browser.view.${view}`);
        const count = win.services.I18n.Number(
          view === 'projects' ? current.projects.entries().length : counts[view]
        );
        return ui.row(
          {
            key: `tab:${view}`,
            role: 'tab',
            label: `${label} ${count}`,
            selected: picked,
            h: 28,
            radius: 6,
            shrink: false,
            hoverGroup: true,
            onPress: () => switchView(current, view)
          },
          [
            // An opaque face over the fill the host gives a selected node, so the picked view
            // shows the base surface the old control gave it.
            ui.row(
              {
                key: 'face',
                h: 28,
                px: 10,
                gap: 6,
                radius: 6,
                align: 'center',
                ...(picked ? { fill: 'bg-base', border: 'border-strong', borderWidth: 0.5 } : {})
              },
              [
                icon === undefined
                  ? null
                  : ui.icon(icon === 'folder' ? icon : octicon(icon), {
                      size: 14,
                      color: 'icon-weak'
                    }),
                ui.text(label, {
                  key: 'label',
                  size: 13,
                  weight: 440,
                  tracking: -0.04,
                  color: picked ? 'text-chrome' : 'text-muted',
                  hoverGroupColor: 'text-chrome',
                  noWrap: true
                }),
                ui.text(count, {
                  key: 'count',
                  size: 11,
                  color: 'text-faint',
                  tabular: true,
                  noWrap: true,
                  ...(current.browser.loading() ? { opacity: 0.5 } : {})
                })
              ]
            )
          ]
        );
      })
    );
  };

  /** The search field, and the `+` that starts a new session from it. */
  const searchRow = (current: Showing): UiNode => {
    const placeholder = win.t(
      current.view === 'pulls'
        ? 'browser.search.pulls'
        : current.view === 'projects'
          ? 'browser.search.projects'
          : 'browser.search.placeholder'
    );
    const label = win.t('browser.new');
    // The Settings screen's filter field, as the old browser drew it: 36 points of layer-02 with
    // 6-point corners and no ring, the glass 16 in, and the `+` inside it at its end. A field's
    // own box draws a ring and stops at 28 points, so the bare field sits in this box.
    return ui.row({ key: 'search', w: 'full', pad: 6 }, [
      ui.row(
        {
          key: 'search-box',
          w: 'full',
          h: 36,
          pl: 16,
          pr: 6,
          gap: 8,
          radius: 6,
          fill: 'surface-2',
          align: 'center'
        },
        [
          ui.icon('magnifying-glass', { size: 16, color: 'icon-weak' }),
          ui.field({
            key: 'search-field',
            editor: search,
            label: win.t('browser.search'),
            placeholder,
            variant: 'bare',
            grow: 1,
            keys: fieldKeys,
            onSubmit: submit
          }),
          current.view === 'projects'
            ? null
            : ui.tooltip({ key: 'new:tip', side: 'top' }, [
                smallButton('new', 'plus', label, () => newSession(current)),
                ui.row({ gap: 6, align: 'center' }, [
                  ui.text(label, { size: 12 }),
                  ui.keybind({ keys: keys.new })
                ])
              ])
        ]
      )
    ]);
  };

  /**
   * The notes above the list: the machines without the server plugin, the ones whose lists
   * failed while others show, the ones not connected, and a search that failed.
   */
  const notes = (current: Showing): UiNode[] => {
    const { browser } = current;
    const note = (key: string, text: string, after?: UiNode) =>
      ui.row({ key, w: 'full', px: 14, pt: 6, gap: 8, align: 'center' }, [
        ui.text(text, { size: 12, color: 'text-muted', shrink: true }),
        after ?? null
      ]);
    const nodes: UiNode[] = [];
    const missing = browser.missingOn();
    if (missing.length > 0) {
      const text =
        machines.servers().length < 2
          ? win.t('browser.pluginMissing')
          : win.t('browser.pluginMissingOn', {
              count: missing.length,
              machines: win.services.I18n.List(missing.map((machine) => machine.name))
            });
      nodes.push(note('note:plugin', text));
    }
    for (const machine of browser.failedOn()) {
      nodes.push(
        note(
          `note:failed:${machine.key}`,
          win.t('browser.machine.failed', { machine: machine.name }),
          ui.button({
            key: `retry:${machine.key}`,
            text: win.t('browser.retry'),
            variant: 'neutral',
            size: 'small',
            onPress: () => void browser.load(true)
          })
        )
      );
    }
    for (const machine of browser.offline()) {
      nodes.push(
        note(
          `note:offline:${machine.key}`,
          win.t('browser.machine.offline', { machine: machine.name })
        )
      );
    }
    const searched = current.view !== 'pulls' && current.view !== 'projects';
    if (browser.data().search?.status === 'error' && searched) {
      nodes.push(note('note:search', win.t('browser.search.failed')));
    }
    return nodes;
  };

  /**
   * The part of a list's key that draws it anew, from its top. The app keeps a list's scroll
   * across a new search and a new showing, and holds the rows on screen in place while rows
   * arrive above them (such as the Pinned group once the pins load), so a list could open part
   * way down with its first header and first row out of sight. While the first row is selected,
   * the list's key names its first item too: a new first item draws a new list, and so does
   * moving back to the first row, which the host would scroll under its group's header.
   */
  const listTop = (current: Showing, onFirst: boolean, head: string | undefined) =>
    onFirst ? `${current.list}:top:${head ?? ''}` : String(current.list);

  /** A state of the list in its middle: the loader, the error with Retry, or an empty note. */
  const middle = (key: string, children: UiNode[]): UiNode =>
    ui.col({ key, w: 'full', grow: 1, center: true, gap: 8, pad: 16 }, children);

  /**
   * A row's description, as the app's session search writes it: the project in a list of every
   * project, then the machine of a session on another server.
   */
  const describe = (current: Showing, session: SessionInfo): string | undefined => {
    const machine = current.browser.machine(session.id);
    const project =
      machines.pick().type === 'all' ? projectName(session.location.directory) : undefined;
    if (project !== undefined && machine !== undefined) {
      return win.t('browser.location', { project, machine });
    }
    return project ?? machine;
  };

  /**
   * The project tile's look of a session: its project's entry when the lists know it, else one
   * named after its directory, so a row never waits for the project lists.
   */
  const lookOf = (
    looks: ReadonlyMap<string, ProjectLook>,
    server: string,
    session: SessionInfo
  ): ProjectLook =>
    looks.get(machineKey(server, projectKey(session))) ??
    projectLook({ id: session.projectID, root: session.location.directory });

  /** The Projects view's list: every machine's projects that match the search. */
  const projectList = (view: View, current: Showing): UiNode => {
    const { entries, selection } = projectsOf(current);
    if (entries.length === 0) {
      if (current.browser.unlisted()) {
        return middle('empty', [
          ui.text(win.t('browser.noServer'), { size: 13, color: 'text-muted' })
        ]);
      }
      if (current.browser.data().status === 'loading') {
        return middle('loading', [ui.loader({ size: 24 })]);
      }
      return middle('empty', [
        ui.text(win.t('browser.empty.projects'), { size: 13, color: 'text-muted' })
      ]);
    }
    const selected = selection.current();
    const now = current.browser.now();
    return ui.virtualList({
      key: `projects-list:${listTop(current, selected === entries[0]?.key, entries[0]?.key)}`,
      role: 'list',
      label: win.t('browser.view.projects'),
      w: 'full',
      grow: 1,
      px: 6,
      pb: 6,
      gap: 2,
      count: entries.length,
      estimatedRowHeight: 32,
      version: [current.projects.version(), current.browser.version(), view.dark].join(':'),
      rowVersions: entries.map((entry) => String(entry.key === selected)),
      rowKey: (index) => entries[index]?.key ?? String(index),
      renderRow: (index) => {
        const project = entries[index] as ProjectEntry;
        return projectRow(win, view, {
          key: project.key,
          project,
          selected: project.key === selected,
          now,
          actions: {
            open: () => scopeTo(current, project),
            hover(entered) {
              if (!entered) return dwell.cancel();
              dwell.start(() => {
                if (showing !== current) return;
                selection.pick(project.key);
                redraw();
              });
            },
            session: (session) => openSession(project.server, session.id, false)
          }
        });
      },
      ...(current.scrollTo === undefined ? {} : { scrollToIndex: current.scrollTo })
    });
  };

  /** The list: the spinner, the error, the empty note, or the view's rows. */
  const list = (view: View, current: Showing): UiNode => {
    if (current.view === 'projects') return projectList(view, current);
    const { browser } = current;
    const data = browser.data();
    if (browser.unlisted()) {
      return middle('empty', [
        ui.text(win.t('browser.noServer'), { size: 13, color: 'text-muted' })
      ]);
    }
    if (data.status === 'loading') return middle('loading', [ui.loader({ size: 24 })]);
    if (data.status === 'error') {
      return middle('error', [
        ui.text(win.t('browser.error'), { size: 13, color: 'text-muted' }),
        ui.button({
          key: 'retry',
          text: win.t('browser.retry'),
          variant: 'neutral',
          size: 'small',
          onPress: () => void browser.load(true)
        })
      ]);
    }
    const { items, selection } = listOf(current);
    if (items.length === 0) {
      const empty =
        data.search !== undefined && current.view !== 'pulls'
          ? win.t('browser.empty.search')
          : win.t(`browser.empty.${current.view}`);
      return middle('empty', [ui.text(empty, { size: 13, color: 'text-muted' })]);
    }
    const selected = selection.current();
    const now = browser.now();
    const actions = createRowActions(win, browser, () => current.origin?.server ?? '');
    /** What a row does on the user's input; `key` is the row's. */
    const rowActions = (key: string, server: string, session: SessionInfo | undefined) => ({
      open(event: UiEvent) {
        if (session === undefined) return;
        // With cmd or ctrl the session opens in the background, and the browser stays on it.
        const background = event.mod === true;
        if (background) {
          dwell.cancel();
          selection.pick(key);
          redraw();
        }
        openSession(server, session.id, background);
      },
      hover(entered: boolean) {
        if (!entered) return dwell.cancel();
        dwell.start(() => {
          if (showing !== current) return;
          selection.pick(key);
          redraw();
        });
      },
      hoverLine(line: string, entered: boolean) {
        if (!entered) {
          lineDwell.cancel();
          if (current.armed === line) {
            current.armed = undefined;
            redraw();
          }
          return;
        }
        lineDwell.start(() => {
          if (showing !== current) return;
          current.armed = line;
          redraw();
        });
      }
    });
    const looks = new Map(
      current.projects.entries().map((entry) => [entry.key, entry.look] as const)
    );
    const renderRow = (index: number): UiNode => {
      const item = items[index] as ListItem;
      if (item.kind === 'header') {
        return groupHeader(item.key, groupName(win, item.title, item.day, now), index === 0);
      }
      if (item.kind === 'pull') {
        const newest = item.pull.sessions[0];
        const server = newest === undefined ? '' : actions.serverOf(newest.id);
        return pullRow(win, view, {
          key: item.key,
          pull: item.pull,
          selected: item.key === selected,
          armed: current.armed,
          linkSession: newest === undefined ? undefined : linkSession(server, newest.id),
          actions: rowActions(item.key, server, newest)
        });
      }
      const session = item.session;
      const model = browser.modelOf(session.id);
      const server = actions.serverOf(session.id);
      return sessionRow(win, view, {
        key: item.key,
        session,
        project: lookOf(looks, server, session),
        refs: data.refs[session.id],
        selected: item.key === selected,
        running: browser.isRunning(session.id),
        waiting: model?.waiting(session.id),
        unread: isUnread(session),
        now,
        pinned: pins.has(server, session.id),
        slot: current.view === 'active' ? pins.slot(server, session.id) : undefined,
        description: describe(current, session),
        done: browser.isDone(session.id),
        missing: browser.missing(session.id),
        armed: current.armed,
        linkSession: linkSession(server, session.id),
        chords: rowChords,
        actions: {
          ...rowActions(item.key, server, session),
          pin: () => pins.toggle(server, session.id),
          archive: () => void actions.archive(session),
          done: () => void actions.toggleDone(session)
        }
      });
    };
    const firstRow = items.find((item) => item.kind !== 'header')?.key;
    const top = listTop(current, selected === firstRow, items[0]?.key);
    return ui.col({ key: `list-box:${top}`, w: 'full', grow: 1, minH: 0 }, [
      // A load over rows on screen: a thin bar over them instead of the spinner.
      browser.loading()
        ? ui.progressBar({ key: 'progress', w: 'full', height: 2, indeterminate: true })
        : null,
      ui.virtualList({
        key: 'list',
        role: 'list',
        label: win.t(`browser.view.${current.view}`),
        w: 'full',
        grow: 1,
        px: 6,
        pb: 6,
        gap: 2,
        count: items.length,
        estimatedRowHeight: ROW_ESTIMATE,
        version: [
          browser.version(),
          current.projects.version(),
          pins.version(),
          current.view,
          machines.pick().type,
          Tabs.List().length,
          view.dark
        ].join(':'),
        rowVersions: items.map((item) =>
          item.kind === 'header'
            ? ''
            : [
                item.key === selected,
                current.armed?.startsWith(`${item.key}:`) === true ? current.armed : ''
              ].join(':')
        ),
        rowKey: (index) => items[index]?.key ?? String(index),
        renderRow,
        ...(current.scrollTo === undefined ? {} : { scrollToIndex: current.scrollTo })
      })
    ]);
  };

  /** The selected session's preview. */
  const sessionPane = (view: View, current: Showing, session: SessionInfo | undefined) =>
    current.preview.render(view, {
      session,
      server: session === undefined ? undefined : current.browser.modelOf(session.id)?.server,
      running: session === undefined ? false : current.browser.isRunning(session.id),
      now: current.browser.now()
    });

  /** The selected project's preview. */
  const projectPane = (current: Showing) => {
    const project = selectedProject(current);
    const machine =
      project === undefined || machines.servers().length < 2
        ? undefined
        : machines.servers().find((item) => item.key === project.server)?.name;
    return projectPreview(win, {
      project,
      machine,
      now: current.browser.now(),
      open: (session) => {
        if (project !== undefined) openSession(project.server, session.id, false);
      }
    });
  };

  /** The browser's whole body for the showing. */
  const body = (view: View, current: Showing): UiNode => {
    const session = selectedSession(current);
    const inset = barInsets(current.controls);
    const header = ui.row(
      {
        key: 'bar',
        w: 'full',
        h: BAR_H,
        gap: BAR_GAP,
        pl: inset.pl,
        pr: inset.pr,
        align: 'center'
      },
      [
        gradientTitle(view, 'title', win.t('browser.title')),
        tabs(current),
        ui.spacer({ key: 'gap' }),
        current.picker.render(view),
        // The old browser's "esc" in the corner: the key that closes it, and a press closes it too.
        ui.row(
          {
            key: 'close',
            role: 'button',
            label: win.t('browser.close'),
            help: win.t('browser.close'),
            px: 4,
            py: 2,
            radius: 4,
            hover: 'surface-hover',
            hoverGroup: true,
            onPress: close
          },
          [
            ui.text(win.t('browser.esc'), {
              size: 12,
              lineHeight: 16,
              color: 'text-faint',
              hoverGroupColor: 'text-chrome',
              noWrap: true
            })
          ]
        )
      ]
    );
    // The list on the session content's surface, raised off the shell as the main window's is.
    const island = ui.col(
      {
        key: 'island',
        grow: 1,
        minW: 0,
        h: 'full',
        radius: 10,
        fill: 'bg-base',
        border: islandRing(view),
        borderWidth: 0.5,
        shadow: 'raised',
        clip: true
      },
      [searchRow(current), ...notes(current), list(view, current)]
    );
    const main: UiNode[] = [island];
    if (win.options.preview) {
      main.push(
        ui.col(
          {
            key: 'preview-pane',
            w: `${Math.round(win.options.previewWidth * 100)}%`,
            h: 'full',
            shrink: true,
            minW: 0
          },
          [current.view === 'projects' ? projectPane(current) : sessionPane(view, current, session)]
        )
      );
    }
    return ui.frame(
      {
        key: 'browser',
        w: 'full',
        h: 'full',
        gap: 12,
        pt: inset.pt,
        px: FRAME_X,
        pb: FRAME_Y,
        // The main window's shell under the island, over the dialog's own surface.
        fill: 'bg-weak',
        radius: 12,
        keys: frameKeys,
        onKey: (event) => {
          if (event.keyName !== undefined) onKey(event.keyName);
        }
      },
      [
        header,
        ui.row({ key: 'main', w: 'full', grow: 1, minH: 0, gap: 16 }, main),
        hints(current),
        // The point the picker's card hangs from, across the browser's middle. A pin's `top` is
        // measured from the top edge of this frame, which the app's full-window dialog puts 16
        // points below the window's top, so the card hangs 150 points from the window's top,
        // where the old picker's dialog opened.
        ui.row(
          { key: 'picker:spot-row', pin: { left: 0, right: 0, top: 134 }, h: 0, center: true },
          [ui.box({ key: PICKER_SPOT, w: 0, h: 0 })]
        ),
        // The picker is a popover over the dialog, which draws no scrim of its own: the browser
        // dims under it, as it did under the old picker's dialog.
        picking()
          ? ui.box({
              key: 'scrim',
              pin: { left: 0, top: 0, right: 0, bottom: 0 },
              radius: 12,
              fill: scrim(view)
            })
          : null
      ]
    );
  };

  /** Whether the project picker shows over the browser. */
  const picking = () => win.services.Popover.IsOpen(PICKER_POPOVER);

  win.ctx.AddDialog({
    id: DIALOG,
    title: win.t('browser.title'),
    // The window less 16 points on each side (`DialogSize::Fullscreen` in packages/desktop/
    // crates/opencode-ui/src/dialog.rs:40 and :51 at v2.6.4), as the terminal browser takes most
    // of the screen: `x-large` stops at 880 by 680, a small box in a large window.
    size: 'fullscreen',
    render: (view) => {
      const current = showing;
      if (current === undefined) return null;
      current.browser.update();
      const version = [
        current.browser.version(),
        pins.version(),
        machines.version(),
        changed.Version(),
        search.Version(),
        current.picker.version(),
        current.preview.version(),
        current.projects.version(),
        Tabs.List().length,
        picking(),
        view.dark,
        current.controls.start,
        current.controls.end
      ].join(':');
      return view.Memo('browser', version, () => body(view, current));
    },
    onDismiss: end
  });

  // The picker's card. The app shows one dialog of a plugin at a time, and draws a popover over
  // it (packages/desktop/apps/desktop/src/plugin_host/ui/overlays.rs:244, `wrap_popover_modal`).
  win.ctx.AddPopover({
    id: PICKER_POPOVER,
    title: win.t('browser.picker.search'),
    width: PICKER_WIDTH,
    render: (view) => {
      const current = showing;
      if (current === undefined) return null;
      const version = [current.picker.version(), machines.version(), view.dark].join(':');
      return view.Memo('picker', version, () => current.picker.card(view));
    }
  });

  return {
    open() {
      if (showing !== undefined || Dialog.IsOpen(DIALOG)) return;
      const routed = Sessions.Routed();
      const origin: Origin | undefined =
        routed === null
          ? undefined
          : { server: routed.serverId, id: routed.id, directory: routed.directory };
      // The project pick: every project on Home, where no project is routed, else the user's
      // last pick, read once per open. A pick of a project reopens on the routed project.
      machines.select(
        origin === undefined || opensOnAll(browserPrefs(win).Get(), win.options.scope)
          ? { type: 'all' }
          : { type: 'routed' }
      );
      const state: { view: PageView } = { view: 'active' };
      const browser = createBrowserView(win, machines, {
        target: () => ({ origin, pick: machines.pick() }),
        view: () => state.view,
        query: () => search.Text(),
        pins: () => pins.all(),
        pinsVersion: () => pins.version()
      });
      const projects = createProjects(win, machines, catalogs, origin);
      const current: Showing = {
        origin,
        browser,
        projects,
        picker: createPicker(win, {
          machines,
          origin,
          projects,
          search: pickerSearch,
          picked: restart,
          close,
          returnKey: 'search-field',
          chord: keys.project
        }),
        preview: createPreview(win, { refs: deps.refs }),
        get view() {
          return state.view;
        },
        set view(next) {
          state.view = next;
        },
        scrollTo: undefined,
        list: ++lists,
        armed: undefined,
        controls: windowControls(
          win.services.App.Platform,
          coversDisplay(win.services.Windows.ParentBounds(), win.services.Windows.Displays())
        )
      };
      showing = current;
      search.SetText('');
      rows.pick(undefined);
      pulls.pick(undefined);
      projectRows.pick(undefined);
      Dialog.Open(DIALOG);
      search.Focus();
      projects.want();
    }
  };
}
