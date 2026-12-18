import { createForgeQueue } from './forge-queue.js';
import { plugin } from './kit/host.js';
import { createWindow } from './kit/window.js';
import { createRefsStore } from './refs-store.js';
import { addSidePanel } from './side/index.js';
import { addStatus } from './status/index.js';

// The OpenCode Desktop window half, the entry of the plugin folder the package's
// `./gui-experimental` export points at. The app runs the setup once per window and again after
// each reload, so the setup stays synchronous and keeps every piece of state inside it.

export default plugin.defineWindow((ctx) => {
  const win = createWindow(ctx);
  const refs = createRefsStore(win, createForgeQueue());
  const side = addSidePanel(win, { refs, browse: () => {} });
  addStatus(win, refs, side);
});
