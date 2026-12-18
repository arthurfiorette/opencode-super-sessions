import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import type { RefsStore } from '../refs-store.js';

// The Super Sessions side tab: the routed session's work, and under it the window's pins and the
// sessions that need the user on every machine, in a tab pinned to every session's strip.

/** The panel's id, and its one tab's instance. */
const SIDE = 'sessions';

/** The side region's width for the tab until the user drags it, in points. */
const WIDTH = 360;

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
  open(target: { server: string; id: string }): void;
}

/** What {@link addSidePanel} needs from the rest of the window. */
export interface SideDeps {
  readonly refs: RefsStore;
  /** Opens the session browser, as `mod+shift+s` does. */
  readonly browse: () => void;
}

/** Adds the side tab, and returns what the session header uses. */
export function addSidePanel(win: Win, _deps: SideDeps): SideControls {
  const { Layout, Sessions, Tabs } = win.services;
  const title = () => win.t('side.title');

  win.ctx.AddPanel({
    id: SIDE,
    title: title(),
    icon: octicon('git-pull-request'),
    width: WIDTH,
    first: true,
    // A session with no stored side selection, such as one opened from the app's sidebar,
    // selects this tab instead of the region's empty view.
    fallback: true,
    mobile: { title: title(), order: 50, kind: 'menu', icon: octicon('git-pull-request') },
    // Pinned, the app lists the tab in every session's strip without storing it, and never
    // closes or drags it.
    list: () => [
      { instance: SIDE, title: title(), pinned: true, fallback: true, draggable: false }
    ],
    render: (_view, props) =>
      ui.col({ key: 'side', w: 'full', h: 'full', fill: 'bg-base' }, [
        ui.text(props.sessionId, { size: 12, color: 'text-muted', pad: 12 })
      ])
  });

  /** Whether the tab is on screen in a session. */
  const shown = (sessionID: string) => Layout.PanelState(SIDE, sessionID) === 'visible';

  return {
    shown,
    toggleWork(sessionID) {
      // A pinned tab is listed in every strip and never closed, so a toggle that closes a
      // visible tab does not apply: hide the region instead.
      if (shown(sessionID)) Layout.HidePanel(SIDE, { sessionId: sessionID, instance: SIDE });
      else Layout.OpenPanel(SIDE, { sessionId: sessionID, instance: SIDE });
    },
    open(target) {
      const routed = Sessions.Routed();
      const keep = routed !== null && shown(routed.id);
      Tabs.Open({ server: target.server, sessionId: target.id, focus: true });
      // The side region's open state belongs to each session, so a session that never showed
      // it opens without it.
      if (keep) Layout.OpenPanel(SIDE, { sessionId: target.id, instance: SIDE, background: true });
    }
  };
}
