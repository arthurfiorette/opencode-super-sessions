import type { SessionInfo } from '@opencode/client';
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
import type { Machines, Origin } from './machines.js';
import { createPicker, type Picker } from './picker.js';
import { browserPrefs, opensOnAll } from './prefs.js';
import { createPreview, type Preview } from './preview.js';
import { groupHeader, groupName, pullRow, type RowChords, sessionRow } from './row.js';
import { type BrowserView, createBrowserView } from './view.js';

// The session browser: a dialog over the window with every machine's sessions by view, a search,
// a preview and the project picker. The TUI's browser (src/page/view.ts) in the window, on the
// same controller and grouping. The search field keeps the focus, and the keys reach the browser
// through it: up and down move, tab and shift+tab switch views, enter opens in a focused tab and
// mod+enter in the background. Except on macOS (see ALT_KEYS), alt+f pins or unpins, alt+s
// archives or restores, alt+q marks Done or not Done, alt+g opens the session's pull request,
// issue or link, alt+p opens the project picker and alt+n starts a new session from the search.

/** What {@link addBrowser} needs from the rest of the window. */
export interface BrowserDeps {
  readonly refs: RefsStore;
  /** Every server's browser model. */
  readonly machines: Machines;
  /** The window's pins, which Active lists first and `alt+f` toggles. */
  readonly pins: Pins;
}

/** What the rest of the window does with the browser. */
export interface BrowserControls {
  /**
   * Opens the browser over the routed session. While it is open this does nothing, so its keys
   * never stack a second one or reach a command under it.
   */
  open(): void;
}

/** The dialog's id. */
const DIALOG = 'browser';

/** The TUI's tab icons (`tabLabel` in src/page/view.ts); Active has none. */
const TAB_ICONS: Record<PageView, OcticonName | undefined> = {
  active: undefined,
  done: 'check-circle',
  archived: 'archive',
  pulls: 'git-pull-request'
};

/** What an `alt` chord does. */
type AltAction = 'pin' | 'archive' | 'done' | 'web' | 'project' | 'new';

/**
 * The `alt` chords, everywhere but on macOS. A search field compares a key it hands over with the
 * text the key typed (packages/desktop/apps/desktop/src/plugin_host/ui/nodes/field.rs:79-100 at
 * v2.6.4), and on macOS alt+s types `ß`. A key it does not hand over types its text and stops
 * there, without reaching the frame or the window's commands (field.rs:396-409), so nothing in
 * the browser sees an `alt` letter while the search has the focus: its buttons do those actions.
 */
const ALT_KEYS: Record<AltAction, string> = {
  pin: 'alt+f',
  archive: 'alt+s',
  done: 'alt+q',
  web: 'alt+g',
  project: 'alt+p',
  new: 'alt+n'
};

/** The `alt` actions. */
const ALT_ACTIONS = Object.keys(ALT_KEYS) as AltAction[];

/**
 * The keys the search field hands to the browser instead of handling them, besides the `alt`
 * chords: arrows and tab do nothing useful in a one-line field.
 */
const FIELD_KEYS = ['ArrowUp', 'ArrowDown', 'Tab', 'Shift+Tab', 'Mod+Enter'];

/**
 * The keys the browser takes when the focus is elsewhere in it, such as on a row's button after a
 * click, besides the `alt` chords. Enter stays the focused control's, and tab moves the focus as
 * usual, so the keyboard reaches the picker, Retry and the preview's buttons.
 */
const FRAME_KEYS = ['ArrowUp', 'ArrowDown', 'mod+Enter'];

/** The browser's row height before a row is measured: a title line and one detail line. */
const ROW_ESTIMATE = 52;

/** One open browser: its target, view and list state, from open to close. */
interface Showing {
  readonly origin: Origin | undefined;
  readonly browser: BrowserView;
  readonly picker: Picker;
  readonly preview: Preview;
  view: PageView;
  /** The index of the item the keys last moved to, which the list scrolls into view. */
  scrollTo: number | undefined;
  /** The key of the detail line the pointer rested on, whose page a press opens. */
  armed: string | undefined;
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
  // See ALT_KEYS for why macOS has none.
  const altKeys = win.services.App.Platform !== 'macos';
  const fieldKeys = altKeys ? [...FIELD_KEYS, ...Object.values(ALT_KEYS)] : FIELD_KEYS;
  const frameKeys = altKeys ? [...FRAME_KEYS, ...Object.values(ALT_KEYS)] : FRAME_KEYS;
  const changed = win.ctx.CreateSignal<[]>();
  const search = win.ctx.CreateEditor('');
  const rows = createSelection();
  const pulls = createSelection();
  const dwell = createDwell();
  const lineDwell = createDwell();
  let showing: Showing | undefined;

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
    if (showing !== undefined) showing.scrollTo = 0;
    redraw();
  };

  search.Changed.Connect(() => {
    if (showing !== undefined) restart();
  });

  /** The items the list shows now, and the selection over them. */
  const listOf = (current: Showing) => {
    const { browser } = current;
    const serverOf = (id: string) => browser.modelOf(id)?.server ?? '';
    const items =
      current.view === 'pulls'
        ? pullItems(browser.pullGroups())
        : sessionItems(browser.groups(), serverOf);
    const selection = current.view === 'pulls' ? pulls : rows;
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
    const { items, selection } = listOf(current);
    selection.move(delta);
    const index = items.findIndex((item) => item.key === selection.current());
    current.scrollTo = index === -1 ? undefined : index;
    redraw();
  };

  /** Shows another view, from its first row. */
  const switchView = (current: Showing, to: PageView) => {
    current.view = to;
    restart();
  };

  /**
   * The `+` beside the search field and `alt+n`: the user searched and did not find the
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
    const action = altKeys ? ALT_ACTIONS.find((item) => ALT_KEYS[item] === key) : undefined;
    if (action !== undefined) runAction(current, action);
    else if (key === 'arrowdown') moveByKeys(current, 1);
    else if (key === 'arrowup') moveByKeys(current, -1);
    else if (key === 'tab' || key === 'shift+tab') {
      const index = VIEWS.indexOf(current.view) + (key === 'tab' ? 1 : -1);
      switchView(current, VIEWS[(index + VIEWS.length) % VIEWS.length] ?? 'active');
    } else if (key === 'mod+enter') {
      const session = selectedSession(current);
      if (session === undefined) return;
      dwell.cancel();
      openSession(current.browser.modelOf(session.id)?.server ?? '', session.id, true);
    }
  };

  search.KeyPressed.Connect(onKey);

  /**
   * One of the `alt` actions on the selected row. Without the server plugin on the row's server,
   * Done and the web page have nothing to act on and do nothing.
   */
  const runAction = (current: Showing, action: AltAction) => {
    const session = selectedSession(current);
    const actions = createRowActions(win, current.browser, () => current.origin?.server ?? '');
    if (action === 'pin') {
      if (session !== undefined) pins.toggle(actions.serverOf(session.id), session.id);
    } else if (action === 'archive') void actions.archive(session);
    else if (action === 'done') void actions.toggleDone(session);
    else if (action === 'project') current.picker.open();
    else if (action === 'new') newSession(current);
    else {
      const missing =
        session === undefined ? current.browser.allMissing() : current.browser.missing(session.id);
      if (!missing) openWeb(current);
    }
  };

  /** The chords the row buttons' tooltips show, where the browser has them. */
  const rowChords: RowChords | undefined = altKeys
    ? { pin: ALT_KEYS.pin, archive: ALT_KEYS.archive, done: ALT_KEYS.done }
    : undefined;

  /** Opens the selected session in a focused tab, as enter does. */
  const submit = () => {
    const current = showing;
    if (current === undefined) return;
    const session = selectedSession(current);
    if (session === undefined) return;
    const server = current.browser.modelOf(session.id)?.server ?? current.origin?.server;
    if (server !== undefined) openSession(server, session.id, false);
  };

  /** One key hint of the footer: the chord in the app's key chips, then what it does. */
  const hint = (key: string, chord: string, label: string) =>
    ui.row({ key, gap: 6, align: 'center' }, [
      ui.keybind({ keys: chord }),
      ui.text(label, { size: 12, color: 'text-weak', noWrap: true })
    ]);

  /** The hint of an `alt` action. */
  const actionHint = (action: AltAction, label: string) => hint(action, ALT_KEYS[action], label);

  /**
   * The footer: actions on the selected row on the left, the picker's key on the right. Without
   * the `alt` chords it names enter alone.
   */
  const hints = (current: Showing): UiNode => {
    const { browser } = current;
    const left: UiNode[] = [hint('open', 'enter', win.t('browser.hint.open'))];
    if (!altKeys) {
      return ui.row({ key: 'hints', w: 'full', gap: 16, align: 'center' }, left);
    }
    if (current.view === 'pulls') {
      if (!browser.allMissing()) left.push(actionHint('web', win.t('browser.hint.web')));
    } else {
      left.push(actionHint('pin', win.t('browser.hint.pin')));
      left.push(
        actionHint(
          'archive',
          win.t(current.view === 'archived' ? 'browser.hint.restore' : 'browser.hint.archive')
        )
      );
      if (!browser.allMissing()) left.push(actionHint('done', win.t('browser.hint.done')));
    }
    return ui.row({ key: 'hints', w: 'full', gap: 16, align: 'center', justify: 'between' }, [
      ui.row({ key: 'actions', gap: 16, align: 'center', wrap: true, shrink: true }, left),
      actionHint('project', win.t('browser.hint.project'))
    ]);
  };

  /** The view tabs with their counts. */
  const tabs = (current: Showing): UiNode => {
    const counts = current.browser.counts();
    return ui.tabs({
      key: 'views',
      label: win.t('browser.views'),
      size: 'small',
      value: current.view,
      items: VIEWS.map((view) => {
        const icon = TAB_ICONS[view];
        return {
          id: view,
          label: win.t(`browser.view.${view}`),
          badge: win.services.I18n.Number(counts[view]),
          ...(icon === undefined ? {} : { icon: octicon(icon) })
        };
      }),
      onChange: (event) => {
        const to = VIEWS.find((view) => view === event.value);
        if (to !== undefined) switchView(current, to);
      }
    });
  };

  /** The search field, and the `+` that starts a new session from it. */
  const searchRow = (current: Showing): UiNode => {
    const placeholder = win.t(
      current.view === 'pulls' ? 'browser.search.pulls' : 'browser.search.placeholder'
    );
    const label = win.t('browser.new');
    return ui.row({ key: 'search', w: 'full', gap: 6, pad: 6, align: 'center' }, [
      ui.field({
        key: 'search-field',
        editor: search,
        label: win.t('browser.search'),
        placeholder,
        icon: 'magnifying-glass',
        clearable: search.Text() !== '',
        grow: 1,
        keys: fieldKeys,
        onSubmit: submit
      }),
      ui.tooltip({ key: 'new:tip', side: 'top' }, [
        ui.iconButton({
          key: 'new',
          icon: 'plus',
          label,
          size: 'small',
          onPress: () => newSession(current)
        }),
        altKeys
          ? ui.row({ gap: 6, align: 'center' }, [
              ui.text(label, { size: 12 }),
              ui.keybind({ keys: ALT_KEYS.new })
            ])
          : label
      ])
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
        ui.text(text, { size: 12, color: 'text-weak', shrink: true }),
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
    if (browser.data().search?.status === 'error' && current.view !== 'pulls') {
      nodes.push(note('note:search', win.t('browser.search.failed')));
    }
    return nodes;
  };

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

  /** The list: the spinner, the error, the empty note, or the view's rows. */
  const list = (view: View, current: Showing): UiNode => {
    const { browser } = current;
    const data = browser.data();
    if (data.status === 'loading') return middle('loading', [ui.loader({ size: 24 })]);
    if (data.status === 'error') {
      return middle('error', [
        ui.text(win.t('browser.error'), { size: 13, color: 'text-weak' }),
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
      return middle('empty', [ui.text(empty, { size: 13, color: 'text-weak' })]);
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
    const renderRow = (index: number): UiNode => {
      const item = items[index] as ListItem;
      if (item.kind === 'header') {
        return groupHeader(item.key, groupName(win, item.title, item.day, now));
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
    return ui.col({ key: 'list-box', w: 'full', grow: 1, minH: 0 }, [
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
        count: items.length,
        estimatedRowHeight: ROW_ESTIMATE,
        version: [
          browser.version(),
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

  /** The browser's whole body for the showing. */
  const body = (view: View, current: Showing): UiNode => {
    const session = selectedSession(current);
    const header = ui.row({ key: 'bar', w: 'full', h: 28, gap: 16, align: 'center' }, [
      ui.text(win.t('browser.title'), {
        key: 'title',
        size: 15,
        weight: 530,
        color: 'text-strong',
        noWrap: true
      }),
      tabs(current),
      ui.spacer({ key: 'gap' }),
      current.picker.render(view),
      ui.iconButton({
        key: 'close',
        icon: 'close',
        label: win.t('browser.close'),
        size: 'small',
        onPress: close
      })
    ]);
    const island = ui.col(
      {
        key: 'island',
        grow: 1,
        minW: 0,
        h: 'full',
        radius: 10,
        fill: 'bg-base',
        border: 'border-weak',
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
          [
            current.preview.render(view, {
              session,
              server:
                session === undefined ? undefined : current.browser.modelOf(session.id)?.server,
              running: session === undefined ? false : current.browser.isRunning(session.id),
              now: current.browser.now()
            })
          ]
        )
      );
    }
    return ui.frame(
      {
        key: 'browser',
        w: 'full',
        h: 'full',
        gap: 12,
        pt: 12,
        px: 16,
        pb: 12,
        keys: frameKeys,
        onKey: (event) => {
          if (event.keyName !== undefined) onKey(event.keyName);
        }
      },
      [header, ui.row({ key: 'main', w: 'full', grow: 1, minH: 0, gap: 16 }, main), hints(current)]
    );
  };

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
        Tabs.List().length,
        view.dark
      ].join(':');
      return view.Memo('browser', version, () => body(view, current));
    },
    onDismiss: end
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
      const current: Showing = {
        origin,
        browser,
        picker: createPicker(win, { machines, origin, picked: restart, close }),
        preview: createPreview(win, { refs: deps.refs }),
        get view() {
          return state.view;
        },
        set view(next) {
          state.view = next;
        },
        scrollTo: undefined,
        armed: undefined
      };
      showing = current;
      search.SetText('');
      rows.pick(undefined);
      pulls.pick(undefined);
      Dialog.Open(DIALOG);
      search.Focus();
    }
  };
}
