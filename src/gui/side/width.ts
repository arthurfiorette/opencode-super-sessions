import type { Win } from '../kit/window.js';
import type { SidePrefsStore } from './prefs.js';

// The side region's width the first time the tab shows in a session. The app ignores
// `PanelSpec.width`: nothing at v2.6.4 reads it for a panel (it is parsed in packages/desktop/
// crates/opencode-plugin-spec/src/generated/specs.rs:120 and read only for aux windows,
// plugin_host/aux_windows/mod.rs:303). The region has no width of its own: the chat keeps 600
// points, or the width the user dragged it to, and the region takes the rest of the row
// (`chat_width` and `side_width` in packages/desktop/features/panels/src/width.rs:323-341), 816
// points in a 1440-point window. `Layout.ResizeSide` stores that session's chat width as a drag
// does (plugin_host/bridge/requests/dispatch.rs:177-189), so the tab asks for its width once per
// session and leaves every later width to the user and the app. The API exposes no chat width, so
// a drag cannot be told from a window resize or the app's sidebar toggling, which change only the
// region: no width is carried from one session to another.

/** The tab's width the first time it shows in a session, in points: the old Desktop GUI's. */
export const SIDE_WIDTH = 360;

/** Fits the side region to the tab; see {@link createSideWidth}. */
export interface SideWidth {
  /** Call it from the tab's render while it is the selected tab of the side pane. */
  fit(props: PanelProps): void;
}

/** Fits the side region to the tab once per session. Call it once in setup. */
export function createSideWidth(win: Win, prefs: SidePrefsStore): SideWidth {
  const { Layout } = win.services;
  // Sessions sized since the last render, before the deferred store write lands.
  const asked = new Set<string>();
  return {
    fit(props) {
      if (props.placement !== 'side' || !props.active) return;
      const session = props.sessionId;
      if (session === undefined || session === '') return;
      if (asked.has(session) || prefs.sized(session)) return;
      const width = Layout.SideWidth();
      if (!(width > 0)) return;
      asked.add(session);
      task.defer(() => {
        prefs.markSized(session);
        if (Math.abs(width - SIDE_WIDTH) >= 1) Layout.ResizeSide(SIDE_WIDTH);
      });
    }
  };
}
