import type { Win } from './window.js';

// Where the window's links open. The app sends a link the user clicks in a session to the system
// browser unless Settings > Browser says OpenCode, and Shift picks the other one
// (packages/desktop/apps/desktop/src/surfaces/browser/links.rs:90-104 at v2.6.4). A plugin cannot
// read that setting: `System.OpenExternal` always takes the system browser and `Links.Open`
// always the session's browser pane. So the window follows the app's default, the system
// browser, and Shift opens the link in the pane of the session it belongs to.

/** Whether a URL is an http(s) page, the only kind the window opens. */
export function webUrl(url: string): boolean {
  return /^https?:\/\/[^\s/]/i.test(url);
}

/**
 * Opens an http(s) URL. `sessionID` is the open session the link belongs to and `event` the
 * press: with Shift held and a session, the link opens in that session's browser pane, and
 * falls back to the system browser when no pane takes it.
 */
export function openUrl(
  win: Win,
  url: string,
  sessionID?: string,
  event?: Pick<UiEvent, 'shift'>
): void {
  if (!webUrl(url)) return;
  const { Links, System } = win.services;
  if (event?.shift === true && sessionID !== undefined) {
    if (Links.Open({ href: url, sessionId: sessionID })) return;
  }
  System.OpenExternal(url);
}
