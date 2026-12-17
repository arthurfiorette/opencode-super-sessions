import { createActions } from './actions.js';
import { addBrowser } from './browser.js';
import { createDetailsStore } from './details.js';
import { createForgeLine } from './forge-line.js';
import { addHeader } from './header.js';
import { createLook } from './look.js';
import { addPill } from './pill.js';
import { reportPresence } from './presence.js';
import { createRefsStore, type Target } from './refs.js';
import { createRpc } from './rpc.js';
import { createSessions } from './sessions.js';
import { addSide, SIDE } from './side.js';

const plugin = require('@opencode/plugin');

// The OpenCode Desktop plugin, a Psychoscript window half (src/gui/plugin.toml). The app runs
// setup once per window and again after each reload, so every piece of state lives inside it.

/** The pin slots `alt+1` to `alt+9` open. */
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService('Server');
  const Servers = ctx.GetService('Servers');
  const Sessions = ctx.GetService('Sessions');
  const I18n = ctx.GetService('I18n');
  const Layout = ctx.GetService('Layout');

  const rpc = createRpc(Server);
  const line = createForgeLine();
  const answered = ctx.CreateSignal<[]>();
  const refs = createRefsStore({ rpc, line, server: Server, signal: answered });
  const details = createDetailsStore({ rpc, line, signal: answered });
  const look = createLook(ctx);
  const actions = createActions(ctx, { rpc, refs, look });
  const sessions = createSessions(ctx);

  /**
   * Where a session's refs are asked: its own server, which the app knows once it holds the
   * session, else the server this window works with.
   */
  const target = (sessionId: string, directory: string): Target => {
    const routed = Sessions.Routed();
    const server =
      routed?.id === sessionId
        ? routed.serverId
        : (Sessions.Get(sessionId)?.serverId ?? Servers.Current() ?? 'local');
    return { server, sessionId, directory };
  };
  /** The routed session's target, for the commands. */
  const routedTarget = (): Target | undefined => {
    const routed = Sessions.Routed();
    return routed
      ? { server: routed.serverId, sessionId: routed.id, directory: routed.directory }
      : undefined;
  };

  const side = addSide(ctx, { look, details, actions, refs, sessions, target });
  addHeader(ctx, { refs, look, side, target });
  addPill(ctx, { refs, details, look, target, answered });
  reportPresence(ctx, { rpc, sessions });
  addBrowser(ctx, { rpc, line, look, refs, details, actions, sessions });

  ctx.AddCommand({
    id: 'side',
    title: I18n.T('command.side'),
    section: 'session',
    requiresSession: true,
    run: () => Layout.TogglePanel(SIDE)
  });
  ctx.AddCommand({
    id: 'link',
    title: I18n.T('command.link'),
    section: 'session',
    requiresSession: true,
    run: () => {
      const current = routedTarget();
      if (current !== undefined) void actions.link(current);
    }
  });
  ctx.AddCommand({
    id: 'refresh',
    title: I18n.T('command.refresh'),
    section: 'session',
    requiresSession: true,
    run: () => {
      const current = routedTarget();
      if (current !== undefined) void actions.refresh(current);
    }
  });
  ctx.AddCommand({
    id: 'pin.toggle',
    title: I18n.T('command.pin.toggle'),
    section: 'session',
    requiresSession: true,
    run: () => {
      const routed = Sessions.Routed();
      if (routed) sessions.toggle(routed.serverId, routed.id);
    }
  });
  for (const slot of SLOTS) {
    ctx.AddCommand({
      id: `pin.open.${slot}`,
      title: I18n.T('command.pin.open', { slot }),
      section: 'navigation',
      bind: `alt+${slot}`,
      editable: true,
      // An empty slot declines the key, so it reaches the focused field.
      run: () => {
        const pin = sessions.pinned()[slot - 1];
        if (pin === undefined) return false;
        sessions.open(pin.server, pin.id);
        return undefined;
      }
    });
  }
});
