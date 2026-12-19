import { addBrowser } from './browser/index.js';
import { createMachines } from './browser/machines.js';
import { firstPick } from './browser/prefs.js';
import { addCommands } from './commands.js';
import { createForgeQueue } from './forge-queue.js';
import { plugin } from './kit/host.js';
import { createWindow } from './kit/window.js';
import { createPins } from './pins.js';
import { reportPresence } from './presence.js';
import { createRefsStore } from './refs-store.js';
import { addSidePanel } from './side/index.js';
import { addStatus } from './status/index.js';
import { addTheme } from './theme.js';

// The OpenCode Desktop window half, the entry of the plugin folder the package's
// `./gui-experimental` export points at. The app runs the setup once per window and again after
// each reload, so the setup stays synchronous and keeps every piece of state inside it.

export default plugin.defineWindow((ctx) => {
  const win = createWindow(ctx);
  const pins = createPins(win);
  reportPresence(win, pins);
  // Every server's browser model, made on first use by the dialog or the side tab and kept for
  // the window's life, so both draw the cached lists at once.
  const machines = createMachines(win, firstPick(win));
  // A session the browser listed shows its refs from the browser's copy at once, so the side
  // tab's Work section and the header never wait on the `refs` RPC after a session switch.
  const refs = createRefsStore(
    win,
    createForgeQueue(),
    (target) => machines.made(target.server)?.data().refs[target.sessionID]
  );
  const browser = addBrowser(win, { refs, machines, pins });
  const side = addSidePanel(win, { refs, machines, pins, browse: browser.open });
  addStatus(win, refs, side);
  addCommands(win, { browse: browser.open, pins, side });
  addTheme(win);
});
