import { SIDE_EDGE } from '../../host/gui.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { edgeDrag } from './divider.js';
import { SIDE_WIDTH } from './width.js';

// A double click on the side region's edge sets the region back to the tab's width. The app's own
// handle there ignores one and tells no plugin, so while this tab is on screen a strip over it
// takes the pointer instead and does the drag too (`SIDE_EDGE` in src/host/gui.ts). Any other tab
// has the app's handle.

/** Adds the strip over the side region's edge. `shown` says whether the tab shows in a session. */
export function addSideEdge(win: Win, shown: (sessionID: string) => boolean): void {
  const { App, I18n, Layout } = win.services;
  let from = 0;
  /** The region's width once its edge moved `dx` to the right. */
  const width = (dx: number) => (I18n.Direction() === 'rtl' ? from + dx : from - dx);
  const onDrag = edgeDrag({
    down() {
      from = Layout.SideWidth();
    },
    move: (dx) => Layout.ResizeSide(width(dx)),
    up: (dx, _dy, cancelled) => Layout.ResizeSide(cancelled ? from : width(dx)),
    doubleClick: () => Layout.ResizeSide(SIDE_WIDTH)
  });

  win.ctx.AddSlot({
    id: 'side-edge',
    at: 'window.overlay',
    render: (view, props) => {
      const route = App.Route();
      // Settings covers the session, and the app takes its handle away there.
      if (route.kind !== 'session' || !route.sessionId || !shown(route.sessionId)) return null;
      const region = Layout.SideWidth();
      const left = (props.width ?? 0) - region - SIDE_EDGE.inset;
      if (region <= 0 || left <= 0) return null;
      return ui.box({ key: 'side-edge:layer', w: 'full', h: 'full' }, [
        ui.box({
          key: 'side-edge',
          pin: { left, top: SIDE_EDGE.top, bottom: SIDE_EDGE.bottom },
          w: SIDE_EDGE.width,
          cursor: 'col-resize',
          onDrag: view.Handler(onDrag)
        })
      ]);
    }
  });
}
