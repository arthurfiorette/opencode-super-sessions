import { LOCAL_SERVER } from '../../host/gui.js';
import type { Win } from '../kit/window.js';
import type { RefsStore, SessionTarget } from '../refs-store.js';
import type { SideControls } from '../side/index.js';
import { headerStatus } from './header.js';

// A session's pull request status around its timeline: the refs in its title row, whose `+N`
// shows the side tab's Work section, and the main pull request's pill above the composer.

/**
 * Where a session's refs are asked for, from what a surface of the app says about the session it
 * draws for. The app's own copy of the session fills in what the surface left out; without a
 * directory there is no Location to ask yet.
 */
export function targetOf(
  win: Win,
  props: { sessionId?: string; server?: string; directory?: string }
): SessionTarget | undefined {
  if (props.sessionId === undefined || props.sessionId === '') return undefined;
  const session = win.services.Sessions.Get(props.sessionId, props.server);
  const directory = props.directory ?? session?.directory;
  if (directory === undefined || directory === '') return undefined;
  return {
    server: props.server ?? session?.serverId ?? LOCAL_SERVER,
    sessionID: props.sessionId,
    directory
  };
}

/** Adds the header slot. `side` is the side tab the header's `+N` shows. */
export function addStatus(win: Win, refs: RefsStore, side: SideControls): void {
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
        refs.version(),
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
}
