import type { Machines } from '../browser/machines.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import type { Pins } from '../pins.js';
import type { RefsStore } from '../refs-store.js';
import { createActivity } from './activity.js';
import { DIVIDER, divider, edgeDrag } from './divider.js';
import { addSideEdge } from './edge.js';
import { createPinnedSection } from './pinned-section.js';
import { sidePrefs } from './prefs.js';
import type { OpenSession } from './section.js';
import { shelfCaps } from './shelf.js';
import { createSideWidth, SIDE_WIDTH } from './width.js';
import { createWorkSection } from './work.js';
import { createWorkingSection } from './working-section.js';

// The Super Sessions side tab: the routed session's work, and under it the window's pins and the
// sessions that need the user on every machine, in a tab pinned to every session's strip.

/** The panel's id, and its one tab's instance. */
const SIDE = 'sessions';

/** The least the divider leaves Work, in points: its summary line and a few lines under it. */
const WORK_LEAST = 120;

/** What the session header and the pin keys read and do with the side tab. */
export interface SideControls {
  /** Whether the tab is on screen in a session. */
  shown(sessionID: string): boolean;
  /**
   * Shows the tab in a session, whose Work is always listed, or hides the side region while it
   * shows.
   */
  toggleWork(sessionID: string): void;
  /**
   * Opens a session focused, keeping this tab on screen there when it shows in the routed
   * session.
   */
  open: OpenSession;
}

/** What {@link addSidePanel} needs from the rest of the window. */
interface SideDeps {
  readonly refs: RefsStore;
  /** Every server's browser model, the dialog's own. */
  readonly machines: Machines;
  /** The window's pins, which the Pinned section lists. */
  readonly pins: Pins;
  /** Opens the session browser, as its keys do. */
  readonly browse: () => void;
}

/** Adds the side tab, and returns what the session header uses. */
export function addSidePanel(win: Win, deps: SideDeps): SideControls {
  const { Layout, Sessions, Tabs } = win.services;
  /** The tab's title, in the app's language. */
  const title = () => win.t('side.title');

  /** Whether the tab is on screen in a session. */
  const shown = (sessionID: string) => Layout.PanelState(SIDE, sessionID) === 'visible';

  /** Opens a session focused on its own server, keeping the side region open if it was. */
  const open: OpenSession = (target) => {
    const routed = Sessions.Routed();
    const keep = routed !== null && shown(routed.id);
    Tabs.Open({ server: target.server, sessionId: target.id, focus: true });
    // The side region's open state belongs to each session unless "Keep side panel open across
    // sessions" is on, so a session that never showed it opens without it. A background open
    // only adds the tab to the session's strip (`append_panel_in_background` in packages/
    // desktop/apps/desktop/src/plugin_host/bridge/requests/panels.rs:47-75 at v2.6.4); a
    // `select` one also selects it and opens the session's region (`activate_placed_tab` in
    // packages/desktop/features/panels/src/state/actions/place.rs:69-97), at the session's own
    // width, else the window's (`stored_session_width` in features/panels/src/width.rs:311-317),
    // and `background` keeps the keyboard where it is (dispatch.rs:57-68).
    if (keep) {
      Layout.OpenPanel(SIDE, {
        sessionId: target.id,
        instance: SIDE,
        background: true,
        mode: 'select'
      });
    }
  };

  /**
   * Puts the tab in a session's strip unless it is there. The app lists an instance panel's tabs
   * only among the session's stored ones, `pinned` or not (`list` in packages/desktop/apps/
   * desktop/src/plugin_host/ui/panels.rs:211-218 at v2.6.4), and builds the strip from the
   * pinned tabs it lists and the stored ones (packages/desktop/features/panels/src/state/
   * resolve.rs:137-174), so a session that never stored it shows no tab and its region an empty
   * view. A background open stores it without selecting it or opening the region
   * (`append_panel_in_background` in plugin_host/bridge/requests/panels.rs:47-75); pinned and
   * `fallback`, it is then selected while the session has no stored selection
   * (resolve.rs:176-207). `closed` is a tab not in the strip (`tab_state` in
   * features/panels/src/state/mod.rs:653-664, read by `Layout.PanelState` in
   * plugin_host/services/ui_bindings.rs:241-251).
   */
  const keepListed = (sessionID: string) => {
    if (Layout.PanelState(SIDE, sessionID) !== 'closed') return;
    Layout.OpenPanel(SIDE, { sessionId: sessionID, instance: SIDE, background: true });
  };
  Sessions.RoutedChanged.Connect((session) => {
    // The app passes null, not the declared undefined, once no session is routed
    // (`routed_changed_payload` in plugin_host/services/watch.rs:257-260 at v2.6.4).
    if (session !== undefined && session !== null) keepListed(session.id);
  });
  // The session the window opens on was routed before the setup ran.
  task.defer(() => {
    const routed = Sessions.Routed();
    if (routed !== null && routed !== undefined) keepListed(routed.id);
  });

  // The sessions whose shown tab this window already asked the app to store as selected.
  const selecting = new Set<string>();
  /**
   * Stores the tab as its pane's selection in a session that shows it only as the `fallback`.
   * `Layout.PanelState` compares the stored selection alone (`session_pane_tab` in
   * packages/desktop/features/panels/src/tabs.rs:148-155 at v2.6.4, read by `tab_state` in
   * features/panels/src/state/mod.rs:655-685), so it calls a fallback tab on screen `listed`, and
   * {@link shown} would treat it as hidden: the header's toggle would open it again instead of
   * hiding it, a row would open its session without the tab, and the shelves would wait for the
   * tab to show before reading the servers. A `select` open stores the selection
   * and shows its pane, which already shows (`show_side_tab` in features/panels/src/state/
   * actions/place.rs:137-143, reached from `OpenPanel` in plugin_host/bridge/requests/
   * dispatch.rs:62), and `background` keeps the keyboard where it is (dispatch.rs:57-68).
   */
  const keepSelected = (sessionID: string) => {
    if (selecting.has(sessionID) || Layout.PanelState(SIDE, sessionID) !== 'listed') return;
    selecting.add(sessionID);
    task.defer(() => {
      Layout.OpenPanel(SIDE, {
        sessionId: sessionID,
        instance: SIDE,
        background: true,
        mode: 'select'
      });
    });
  };

  const work = createWorkSection(win, { refs: deps.refs });
  const prefs = sidePrefs(win);
  const width = createSideWidth(win, prefs);
  const activity = createActivity(win, {
    machines: deps.machines,
    pins: deps.pins,
    shown: () => {
      const routed = Sessions.Routed();
      return routed !== null && routed !== undefined && shown(routed.id);
    }
  });
  const pinned = createPinnedSection(win, {
    pins: deps.pins,
    machines: deps.machines,
    open,
    activity,
    prefs
  });
  const working = createWorkingSection(win, {
    machines: deps.machines,
    pins: deps.pins,
    browse: deps.browse,
    open,
    activity,
    prefs
  });

  // The divider's drag, in every session's tab at once: only one is on screen. `drawn` is the
  // shelves' pane as last drawn and the most it may take, which a drag starts from.
  let drawn = { height: 0, room: 0 };
  let from = 0;
  /** The height the pointer asks for during a drag, stored on its release. */
  let pulled: number | undefined;
  const changed = win.ctx.CreateSignal<[]>();
  /**
   * Stores the shelves' height, as far as the pointer went rather than as tall as the rows let the
   * pane be, so a pane pulled over all it lists takes more once it lists more.
   */
  const keepShelves = (height: number) =>
    prefs.setShelves(Math.round(Math.max(0, Math.min(drawn.room, height))));
  const onDivider = edgeDrag({
    down() {
      from = drawn.height;
    },
    move(_dx, dy) {
      pulled = from - dy;
      changed.Fire();
    },
    up(_dx, dy, cancelled) {
      pulled = undefined;
      if (!cancelled) keepShelves(from - dy);
      changed.Fire();
    },
    doubleClick: () => prefs.setShelves(undefined)
  });

  addSideEdge(win, shown);

  win.ctx.AddPanel({
    id: SIDE,
    title: title(),
    icon: octicon('git-pull-request'),
    // What the app should open the region at; 2.6.4 ignores it, so the tab sets it (width.ts).
    width: SIDE_WIDTH,
    first: true,
    // A session with no stored side selection, such as one opened from the app's sidebar,
    // selects this tab instead of the region's empty view.
    fallback: true,
    mobile: { title: title(), order: 50, kind: 'menu', icon: octicon('git-pull-request') },
    // Pinned, the app lists the tab first in each strip that stores it (keepListed), and never
    // closes or drags it.
    list: () => [
      { instance: SIDE, title: title(), pinned: true, fallback: true, draggable: false }
    ],
    render: (view, props) => {
      if (props.active) keepSelected(props.sessionId);
      width.fit(props);
      changed.Version();
      // Two panes parted by a divider: Work above, the shelves under it. The shelves' pane is as
      // tall as the user dragged the divider to, in every session and window. Until a first drag,
      // and again after a double click on the divider, it is as tall as what the shelves list, up
      // to two thirds of the tab, their shares of the old grid. It is never taller than what they
      // list, so collapsing a shelf gives its room to Work and expanding it takes the room back.
      // None of it depends on the session's work, so the divider stays where it is from session
      // to session.
      const needs = [pinned.height(), working.height()];
      const natural = needs.reduce((sum, need) => sum + need, 0);
      const workPane = ui.col({ key: 'side:work-pane', w: 'full', h: 0, grow: 1, minH: 0 }, [
        work.render(view, props)
      ]);
      const room = props.height - DIVIDER;
      if (natural === 0 || room < 2 * WORK_LEAST) {
        return ui.col({ key: 'side', w: 'full', h: 'full', fill: 'bg-base' }, [workPane]);
      }
      const dragged = pulled ?? prefs.shelves();
      // At least a row of each shelf, or half the tab when it is too short for that.
      const rowEach = pinned.fit(0) + working.fit(0);
      const least = Math.min(rowEach, Math.floor(room / 2));
      const most = Math.max(least, Math.min(natural, room - WORK_LEAST));
      const within = (height: number) => Math.max(least, Math.min(most, Math.round(height)));
      // A pane never dragged opens on whole rows.
      const [pinnedShare = 0, workingShare = 0] = shelfCaps(
        within(Math.min(natural, (room * 2) / 3)),
        needs
      );
      const shelvesPane = within(dragged ?? pinned.fit(pinnedShare) + working.fit(workingShare));
      drawn = { height: shelvesPane, room: room - WORK_LEAST };
      // Each shelf fills its share of the pane, up to all it lists, and scrolls the rest.
      const [pinnedHeight = 0, workingHeight = 0] = shelfCaps(shelvesPane, needs);
      const shelves: UiNode[] = [];
      const pinnedNode = pinned.render(view, props, pinnedHeight);
      if (pinnedNode !== null) shelves.push(pinnedNode);
      const workingNode = working.render(view, props, workingHeight);
      if (workingNode !== null) shelves.push(workingNode);
      return ui.col({ key: 'side', w: 'full', h: 'full', fill: 'bg-base' }, [
        workPane,
        divider(view, {
          key: 'side:divider',
          dragging: pulled !== undefined,
          onDrag: onDivider,
          step: (points) => keepShelves(drawn.height - points)
        }),
        ui.col(
          {
            key: 'side:shelves',
            w: 'full',
            h: shelvesPane,
            shrink: false,
            minH: 0,
            // Only a tab too short for a row of each shelf: the pane scrolls them.
            scrollY: rowEach > shelvesPane
          },
          shelves
        )
      ]);
    }
  });

  return {
    shown,
    toggleWork(sessionID) {
      // A pinned tab is listed in every strip and never closed, so a toggle that closes a
      // visible tab does not apply: hide the region instead.
      if (shown(sessionID)) Layout.HidePanel(SIDE, { sessionId: sessionID, instance: SIDE });
      else Layout.OpenPanel(SIDE, { sessionId: sessionID, instance: SIDE });
    },
    open
  };
}
