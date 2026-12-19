import type { Plugin } from '@opencode/plugin/tui';
import { MouseButton, type MouseEvent } from '@opentui/core';
import { canOpenBrowser, openUrl, webUrl } from './browser.js';

/**
 * Copies a URL to the clipboard through the terminal (OSC 52) and says so in a toast. Terminals
 * that refuse OSC 52, or a renderer that cannot tell, get an error toast instead.
 */
export function copyLink(context: Plugin.Context, url: string): void {
  const copied = context.renderer.copyToClipboardOSC52(url);
  context.ui.toast.show(
    copied
      ? { message: 'Copied link', variant: 'success' }
      : { message: 'This terminal does not allow copying.', variant: 'error' }
  );
}

/**
 * Opens `url` in the web browser, or where {@link canOpenBrowser} says no browser can open it,
 * copies its {@link webUrl} through OSC 52 instead. Anything but an http(s) URL gets an error
 * toast and is never copied.
 */
export function openLink(context: Plugin.Context, url: string): void {
  if (canOpenBrowser(context.renderer.capabilities?.remote === true)) {
    if (!openUrl(url)) {
      context.ui.toast.show({ message: 'Could not open the browser.', variant: 'error' });
    }
    return;
  }
  const href = webUrl(url);
  if (href === undefined) {
    context.ui.toast.show({ message: 'Could not open the browser.', variant: 'error' });
    return;
  }
  context.ui.toast.show(
    context.renderer.copyToClipboardOSC52(href)
      ? { message: 'Copied link. This SSH session has no browser.', variant: 'success' }
      : {
          message: 'This SSH session has no browser, and this terminal does not allow copying.',
          variant: 'error'
        }
  );
}

/**
 * Handles a mouse-up on a drawn link: a left click opens `url` with {@link openLink}, and a left
 * click with ctrl held copies it. A plain release that ends a text selection does neither.
 * Returns whether the event was handled, after stopping its propagation; other buttons and a
 * missing URL are left alone.
 */
export function clickLink(
  context: Plugin.Context,
  url: string | undefined,
  event: MouseEvent
): boolean {
  if (event.button !== MouseButton.LEFT || !url) return false;
  event.stopPropagation();
  if (event.modifiers.ctrl) copyLink(context, url);
  else if (!context.renderer.getSelection()?.getSelectedText()) openLink(context, url);
  return true;
}
