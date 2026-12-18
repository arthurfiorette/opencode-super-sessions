import type { SessionInfo } from '@opencode/client';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import type { RefsStore } from '../refs-store.js';

// The browser's preview pane beside the list: the selected session's work and latest messages.
// For now it names the selected session only.

/** What the preview shows: the selected session, on the server its row came from. */
export interface PreviewInput {
  readonly session: SessionInfo | undefined;
  /** The key of the session's server. */
  readonly server: string | undefined;
  readonly running: boolean;
  /** When ages read from, kept to the minute. */
  readonly now: number;
}

/** What {@link createPreview} needs from the rest of the window. */
export interface PreviewDeps {
  /** The store the side tab's Work section reads, so the preview shares its entries. */
  readonly refs: RefsStore;
}

/** The preview pane of one showing of the browser; see {@link createPreview}. */
export interface Preview {
  /** Moves whenever what {@link render} draws changed beyond its input. */
  version(): string;
  /** The pane's content for the selected session. */
  render(view: View, input: PreviewInput): UiNode;
  /** Ends what the pane reads. */
  dispose(): void;
}

/** Creates the preview pane for one showing of the browser. */
export function createPreview(win: Win, _deps: PreviewDeps): Preview {
  return {
    version: () => '',
    render(_view, input) {
      if (input.session === undefined) {
        return ui.col({ key: 'preview', w: 'full', h: 'full', center: true }, [
          ui.text(win.t('browser.preview.empty'), { size: 13, color: 'text-weak' })
        ]);
      }
      return ui.col({ key: 'preview', w: 'full', gap: 4, pt: 6 }, [
        ui.text(input.session.title || win.t('browser.untitled'), {
          size: 15,
          weight: 530,
          color: 'text-strong'
        }),
        ui.text(input.session.location.directory, { size: 12, color: 'text-weak', truncate: true })
      ]);
    },
    dispose() {}
  };
}
