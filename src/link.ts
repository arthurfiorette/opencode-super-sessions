import type { Plugin } from '@opencode/plugin/tui';
import { MAX_LINK_URL_BYTES, MouseButton, type MouseEvent } from '@opentui/core';
import { jsx } from '@opentui/solid/jsx-runtime';
import { type Accessor, createComponent, type JSX, Show } from 'solid-js';
import { canOpenBrowser, openUrl, webUrl } from './browser.js';

/**
 * Copies a link's {@link webUrl} to the clipboard through the terminal (OSC 52) and says so in a
 * toast. Anything but an http(s) URL gets an error toast and is never copied.
 */
export function copyLink(context: Plugin.Context, url: string): void {
  const href = webUrl(url);
  if (href === undefined) {
    context.ui.toast.show({ message: 'Could not copy the link.', variant: 'error' });
    return;
  }
  const copied = context.renderer.copyToClipboardOSC52(href);
  context.ui.toast.show(
    copied
      ? { message: 'Copied link', variant: 'success' }
      : { message: 'This terminal does not allow copying.', variant: 'error' }
  );
}

/**
 * Opens `url` in the web browser, or where {@link canOpenBrowser} says no browser can open it,
 * copies its {@link webUrl} through OSC 52 instead. The copy's toast ends in `hint`, by default
 * that the SSH session has no browser. Anything but an http(s) URL gets an error toast and is
 * never copied. An opener that does not start gets the error toast locally and the copy over SSH.
 */
export function openLink(context: Plugin.Context, url: string, hint?: string): void {
  const remote = context.renderer.capabilities?.remote === true;
  if (canOpenBrowser(remote) && openUrl(url)) return;
  const href = webUrl(url);
  if (!remote || href === undefined) {
    context.ui.toast.show({ message: 'Could not open the browser.', variant: 'error' });
    return;
  }
  context.ui.toast.show(
    context.renderer.copyToClipboardOSC52(href)
      ? {
          message: `Copied link. ${hint ?? 'This SSH session has no browser.'}`,
          variant: 'success'
        }
      : {
          message: 'This SSH session has no browser, and this terminal does not allow copying.',
          variant: 'error'
        }
  );
}

const LINK_SHORTCUT = "Your terminal's link shortcut opens it on your machine.";

/**
 * Handles a mouse-up on a drawn link: a left click opens `url` with {@link openLink}, and a left
 * click with ctrl held copies it. A plain release that ends a text selection does neither. Where
 * the terminal draws the link as a hyperlink, a copy's toast points to the terminal's own link
 * shortcut. Returns whether the event was handled, after stopping its propagation; other buttons
 * and a missing URL are left alone.
 */
export function clickLink(
  context: Plugin.Context,
  url: string | undefined,
  event: MouseEvent
): boolean {
  if (event.button !== MouseButton.LEFT || !url) return false;
  event.stopPropagation();
  if (event.modifiers.ctrl) copyLink(context, url);
  else if (!context.renderer.getSelection()?.getSelectedText()) {
    const drawn = context.renderer.capabilities?.hyperlinks === true && linkHref(url) !== undefined;
    openLink(context, url, drawn ? LINK_SHORTCUT : undefined);
  }
  return true;
}

/**
 * The href {@link linked} draws for `url`: its {@link webUrl} when that fits OpenTUI's link
 * limit, undefined where the text stays plain.
 */
export function linkHref(url: string | undefined): string | undefined {
  const href = url === undefined ? undefined : webUrl(url);
  if (href === undefined || new TextEncoder().encode(href).length > MAX_LINK_URL_BYTES) {
    return undefined;
  }
  return href;
}

/** Props of `Show` with a non-keyed render function, whose overloads do not infer from getter props. */
interface LinkShowProps {
  when: string | undefined;
  fallback: JSX.Element;
  children: (href: Accessor<string>) => JSX.Element;
}

/**
 * Draws `children` as a terminal hyperlink (OSC 8) to {@link linkHref} of `url()`, and as they are
 * where that is undefined. Meant inside a `text` renderable; the link shows only where the
 * terminal supports hyperlinks. Non-keyed `Show` updates the href in place; the tree changes only
 * when a link appears or goes.
 */
export function linked(url: () => string | undefined, children: () => JSX.Element): JSX.Element {
  return createComponent<LinkShowProps>(Show, {
    get when() {
      return linkHref(url());
    },
    get fallback() {
      return children();
    },
    children: (href) =>
      jsx('a', {
        get href() {
          return href();
        },
        get children() {
          return children();
        }
      })
  });
}
