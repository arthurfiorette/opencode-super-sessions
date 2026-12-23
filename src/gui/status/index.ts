import type { Win } from '../kit/window.js';
import type { RefsStore, SessionTarget } from '../refs-store.js';
import type { SideControls } from '../side/index.js';
import { pullDetailsOf } from './details.js';
import { headerStatus } from './header.js';
import { type PillInput, pillMenu, pillView } from './pill.js';

// A session's pull request status around its timeline: the refs in its title row, whose `+N`
// shows the side tab's Work section, and the main pull request's pill above the composer.

/**
 * Where a session's refs are asked for, from what a surface of the app says about the session it
 * draws for. The app's own copy of the session fills in what the surface left out: the routed
 * one's when the surface names no server, as a panel and a composer pill do, since that copy
 * knows its server even when it is not the app's current one. Without a directory there is no
 * Location to ask yet.
 */
export function targetOf(
  win: Win,
  props: { sessionId?: string; server?: string; directory?: string }
): SessionTarget | undefined {
  if (props.sessionId === undefined || props.sessionId === '') return undefined;
  const { Servers, Sessions } = win.services;
  const routed = Sessions.Routed();
  const session =
    props.server === undefined && routed?.id === props.sessionId
      ? routed
      : Sessions.Get(props.sessionId, props.server);
  // A pill's directory is empty while the window shows a session of a server other than the
  // app's current one (packages/desktop/apps/desktop/src/plugin_host/ui/slots/pills.rs:332-371
  // at v2.6.4).
  const directory = props.directory || session?.directory;
  if (directory === undefined || directory === '') return undefined;
  // A session the app holds no copy of is on the server the window works with, which is not the
  // app's own for a copy the app fetched from another server.
  const server = props.server ?? session?.serverId ?? Servers.Current() ?? undefined;
  if (server === undefined) return undefined;
  return { server, sessionID: props.sessionId, directory };
}

/**
 * Adds the header slot and the composer pill. `side` is the side tab the header's `+N` shows.
 */
export function addStatus(win: Win, refs: RefsStore, side: SideControls): void {
  const details = pullDetailsOf(win, refs);

  win.ctx.AddSlot({
    id: 'refs',
    at: 'session.header',
    render: (view, props) => {
      // A hidden timeline keeps its header; it reads again once it shows.
      const target = props.active === false ? undefined : targetOf(win, props);
      if (target === undefined) return null;
      const state = refs.read(target);
      const workShown = side.shown(target.sessionID);
      const version = [
        target.server,
        target.sessionID,
        refs.version(target),
        props.compact === true,
        workShown,
        view.dark
      ].join(':');
      return view.Memo('header', version, () =>
        headerStatus(win, view, {
          sessionID: target.sessionID,
          state,
          compact: props.compact === true,
          workShown,
          toggleWork: () => side.toggleWork(target.sessionID)
        })
      );
    }
  });

  /** What the pill and its menu draw from for a composer's session; none without a target. */
  const pillInput = (props: ComposerPillProps): PillInput | undefined => {
    const target = targetOf(win, props);
    if (target === undefined) return undefined;
    const state = refs.read(target);
    return {
      sessionID: target.sessionID,
      view: state?.status === 'ready' ? state.view : undefined,
      details: (ref, pull) => details.read(target, ref, pull)
    };
  };

  win.ctx.AddComposerPill({
    id: 'pull',
    // No memo: the app keeps the answer until a signal of the window fires
    // (packages/desktop/apps/desktop/src/plugin_host/ui/slots/pills.rs:48-51 and
    // runtime/redraw.rs:10-14 at v2.6.4).
    show: (props) => {
      const input = pillInput(props);
      return input === undefined ? null : pillView(input);
    },
    renderMenu: (view, props) => {
      const input = pillInput(props);
      return input === undefined ? null : pillMenu(win, view, input);
    }
  });
}
