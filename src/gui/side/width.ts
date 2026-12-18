import type { Win } from '../kit/window.js';
import type { SidePrefsStore } from './prefs.js';

// The side region's width while the tab shows. The app ignores `PanelSpec.width`: nothing at
// v2.6.4 reads it for a panel (it is parsed in packages/desktop/crates/opencode-plugin-spec/src/
// generated/specs.rs:120 and read only for aux windows, plugin_host/aux_windows/mod.rs:303). The
// region has no width of its own: the chat keeps 600 points, or the width the user dragged it
// to, and the region takes the rest of the row (`chat_width` and `side_width` in
// packages/desktop/features/panels/src/width.rs:326-341), 816 points in a 1440-point window. So
// the tab sets the region to its width once in each session it shows in, through
// `Layout.ResizeSide`, which stores that session's chat width as a drag does
// (plugin_host/bridge/requests/dispatch.rs:177-189). A width the user leaves the region at while
// the tab shows is kept and used instead, in this session and the next ones.

/** The tab's width until the user changes it, in points: the old Desktop GUI's. */
export const SIDE_WIDTH = 360;

/** How long a resize the tab asked for may take to show before a change counts as the user's. */
const SETTLE_MS = 1000;

/** Fits the side region to the tab; see {@link createSideWidth}. */
export interface SideWidth {
  /** Call it from the tab's render while it is the selected tab of the side pane. */
  fit(props: PanelProps): void;
}

/** Fits the side region to the tab. Call it once in setup. */
export function createSideWidth(win: Win, prefs: SidePrefsStore): SideWidth {
  const { Layout } = win.services;
  // Sessions this window already sized; a width seen since is the user's.
  const sized = new Set<string>();
  let last: { session: string; width: number } | undefined;
  let pending: { from: number; until: number } | undefined;
  return {
    fit(props) {
      if (props.placement !== 'side' || !props.active) return;
      const session = props.sessionId;
      // Read in the render, so the tab redraws when the region's width moves.
      const width = Layout.SideWidth();
      if (!(width > 0)) return;
      if (pending !== undefined) {
        // The app clamps a width the window has no room for, so the asked width may never come.
        if (Math.abs(width - pending.from) < 1 && Date.now() < pending.until) return;
        pending = undefined;
        last = { session, width };
        return;
      }
      if (!sized.has(session)) {
        sized.add(session);
        const wanted = prefs.width() ?? SIDE_WIDTH;
        last = { session, width };
        if (Math.abs(width - wanted) >= 1) {
          pending = { from: width, until: Date.now() + SETTLE_MS };
          task.defer(() => Layout.ResizeSide(wanted));
        }
        return;
      }
      if (last?.session === session && Math.abs(width - last.width) >= 1) {
        task.defer(() => prefs.setWidth(width));
      }
      last = { session, width };
    }
  };
}
