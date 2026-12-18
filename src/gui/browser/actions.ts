import type { SessionInfo } from '@opencode/client';
import { archiveKeepingDate, type KeepActivity } from '../../archive.js';
import type { MessageKey } from '../kit/i18n.js';
import type { Win } from '../kit/window.js';
import type { BrowserView } from './view.js';

// What a row's buttons and the browser's keys do to a session, each through the client and RPC
// of the server the row came from.

/** The browser's actions on a session; see {@link createRowActions}. */
export interface RowActions {
  /** The key of the server a session's row came from. */
  serverOf(sessionID: string): string;
  /**
   * Archives the session, or restores it when it is archived, keeping its date. An archive
   * closes the session's tab unless `closeTabOnArchive` is off; a restore keeps auto-archive from
   * taking the session again, as the TUI's restores do.
   */
  archive(session: SessionInfo | undefined): Promise<void>;
  /** Marks the session Done, or not Done when it is Done by any means. */
  toggleDone(session: SessionInfo | undefined): Promise<void>;
}

/** Closes every tab of a session on a server, as the user does. */
export function closeSessionTabs(win: Win, server: string, sessionID: string): void {
  const { Tabs } = win.services;
  for (const tab of Tabs.List()) {
    if (tab.server === server && tab.sessionId === sessionID) Tabs.Close(tab.id);
  }
}

/**
 * The actions over a showing's lists. `fallback` is the server of a row the view no longer
 * lists, such as one that just left the list.
 */
export function createRowActions(
  win: Win,
  browser: BrowserView,
  fallback: () => string
): RowActions {
  /** Says an action failed, in a toast that goes away on its own. */
  const failed = (key: MessageKey) =>
    win.services.Toast.Show({ title: win.t(key), variant: 'error' });
  const serverOf = (sessionID: string) => browser.modelOf(sessionID)?.server ?? fallback();
  return {
    serverOf,
    async archive(session) {
      if (session === undefined) return;
      const model = browser.modelOf(session.id);
      const server = model?.server ?? fallback();
      // The row's own copy: the controller moves it between the lists right after each update.
      const archived = session.time.archived === undefined;
      // A server without the server plugin has nothing to stamp with.
      const keep: KeepActivity =
        model === undefined || model.missing()
          ? undefined
          : (sessionIDs) => win.rpc.call('activity.keep', { sessionIDs }, model.rpcTarget());
      try {
        await archiveKeepingDate(win.client(server), keep, session.id, archived);
      } catch {
        failed(archived ? 'browser.archive.failed' : 'browser.restore.failed');
        return;
      }
      model?.controller.archived(session.id, archived, Date.now());
      if (archived && win.options.closeTabOnArchive) closeSessionTabs(win, server, session.id);
      // Without the server plugin there is no auto-archive to stop.
      if (!archived && model !== undefined && !model.missing()) {
        win.rpc
          .call('archive.exclude', { sessionIDs: [session.id] }, model.rpcTarget())
          .catch(() => {});
      }
    },
    async toggleDone(session) {
      if (session === undefined) return;
      const model = browser.modelOf(session.id);
      if (model === undefined || model.missing()) return;
      const done = !browser.isDone(session.id);
      try {
        await win.rpc.call('done.set', { sessionID: session.id, done }, model.rpcTarget());
      } catch {
        failed(done ? 'browser.done.failed' : 'browser.notDone.failed');
        return;
      }
      void model.controller.refresh([session.id], browser.signal());
    }
  };
}
