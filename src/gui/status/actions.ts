import { serverPluginMissing } from '../../host/rpc-error.js';
import { FORGE_NAMES, linkFailure } from '../../link-failure.js';
import { refKind, refNumber } from '../../refs/keys.js';
import type { Ref } from '../../refs/ref.js';
import { linkLabel } from '../../refs/work-link.js';
import { CALL_TIMEOUT } from '../forge-queue.js';
import { openUrl } from '../kit/links.js';
import type { Win } from '../kit/window.js';
import type { RefsStore, SessionTarget } from '../refs-store.js';

// What the Work list does to a session's work: open, copy, unlink, link and refresh. Mirrors the
// TUI browser's Work keys and link dialog (`src/page/view.ts`), with the app's dialogs and toasts.

/** One item of the Work list an action applies to. */
export interface WorkItem {
  /** `refKey` of a ref, or a work link's key: what `unlink` takes. */
  readonly key: string;
  readonly url: string;
  /** How the item reads in a dialog or toast, such as `PR #12` or `Linear COR-1466`. */
  readonly label: string;
}

/** The actions on a session's work; see {@link createWorkActions}. */
export interface WorkActions {
  /** Opens the item's page; Shift opens it in the session's browser pane. */
  open(target: SessionTarget, item: WorkItem, event?: Pick<UiEvent, 'shift'>): void;
  copy(item: WorkItem): void;
  /** Unlinks after the user confirms. Resolves once the list no longer shows the item. */
  unlink(target: SessionTarget, item: WorkItem): Promise<void>;
  /** Asks for a URL, `owner/repo#N` or `#N` and links it. */
  link(target: SessionTarget): Promise<void>;
  /** Refetches the session's refs from the forges, and its git checkout; once at a time. */
  refresh(target: SessionTarget): Promise<void>;
  /** Whether a refresh of the session is under way. */
  refreshing(target: SessionTarget): boolean;
  /** Grows whenever {@link refreshing} changes, after which the window redraws. */
  version(): number;
}

/** How a ref reads in a dialog or toast: `PR #12`, `MR !3` or `issue #7`. */
export function refLabel(ref: Ref): string {
  return `${refKind(ref)} ${refNumber(ref)}`;
}

/** The toast for a `link` that failed, by the error the server answered with. */
export function linkError(win: Pick<Win, 't'>, error: unknown): string {
  const failure = linkFailure(error);
  switch (failure.reason) {
    case 'invalid':
      return win.t('link.invalid');
    case 'not-found':
      return win.t('link.notFound');
    case 'disabled':
      return win.t('link.disabled', { forge: failure.forge ?? win.t('link.forge') });
    case 'unavailable':
      return win.t('link.unavailable', { forge: failure.forge ?? win.t('link.forge') });
    case 'missing':
      return win.t('link.missing');
    default:
      return win.t('link.failed');
  }
}

/** One set of actions per refs store, which setup makes once per window. */
const made = new WeakMap<RefsStore, WorkActions>();

/**
 * The window's {@link WorkActions}, made on first use, so the side tab and the session browser's
 * preview share which refreshes are under way. Each action reads the session's refs again through
 * `refs` after a change, so every surface that shows them follows at once.
 */
export function workActionsOf(win: Win, refs: RefsStore): WorkActions {
  let actions = made.get(refs);
  if (actions === undefined) {
    actions = createWorkActions(win, refs);
    made.set(refs, actions);
  }
  return actions;
}

/** Creates the actions; see {@link workActionsOf}. */
function createWorkActions(win: Win, refs: RefsStore): WorkActions {
  const { Dialog, System, Toast } = win.services;
  const changed = win.ctx.CreateSignal<[]>();
  // Sessions whose refresh is under way, by server and id.
  const refreshing = new Set<string>();
  /** A session's key in {@link refreshing}: sessions are unique per server only. */
  const keyOf = (target: SessionTarget) => `${target.server}\n${target.sessionID}`;
  /** Shows a failure as an error toast. */
  const error = (title: string) => void Toast.Show({ title, variant: 'error' });

  return {
    open(target, item, event) {
      openUrl(win, item.url, target.sessionID, event);
    },
    copy(item) {
      try {
        System.CopyText(item.url);
        Toast.Show({ title: win.t('work.copied'), variant: 'success' });
      } catch {
        error(win.t('work.copyFailed'));
      }
    },
    async unlink(target, item) {
      const confirmed = await Dialog.ConfirmAsync({
        title: win.t('unlink.title', { label: item.label }),
        body: win.t('unlink.description'),
        confirmLabel: win.t('unlink.confirm'),
        destructive: true
      });
      if (!confirmed) return;
      try {
        await win.rpc.call('unlink', { sessionID: target.sessionID, key: item.key }, target);
      } catch {
        error(win.t('unlink.failed', { label: item.label }));
        return;
      }
      // The cached read, not a forge refresh, so the item leaves the list at once.
      await refs.reload(target);
    },
    async link(target) {
      const reference = (
        await Dialog.PromptAsync({
          title: win.t('link.title'),
          placeholder: win.t('link.placeholder'),
          confirmLabel: win.t('link.submit')
        })
      )?.trim();
      if (!reference) return;
      try {
        const linked = await win.rpc.call(
          'link',
          { sessionID: target.sessionID, reference },
          target,
          CALL_TIMEOUT
        );
        Toast.Show({
          title: win.t('link.done', {
            label: 'ref' in linked ? refLabel(linked.ref) : linkLabel(linked.url)
          }),
          variant: 'success'
        });
      } catch (failure) {
        error(linkError(win, failure));
        return;
      }
      await refs.reload(target);
    },
    async refresh(target) {
      const key = keyOf(target);
      if (refreshing.has(key)) return;
      refreshing.add(key);
      changed.Fire();
      try {
        const answer = await refs.queue.run(target.server, () =>
          win.rpc.call(
            'refresh',
            { sessionIDs: [target.sessionID], force: true },
            target,
            CALL_TIMEOUT
          )
        );
        const failed = answer[target.sessionID]?.failed ?? [];
        if (failed.length > 0) {
          error(
            win.t('refresh.failed', {
              forges: failed.map((provider) => FORGE_NAMES[provider]).join(' and ')
            })
          );
        }
        await refs.reload(target);
      } catch (failure) {
        error(win.t(serverPluginMissing(failure) ? 'refresh.missing' : 'refresh.error'));
      } finally {
        refreshing.delete(key);
        changed.Fire();
      }
    },
    refreshing: (target) => refreshing.has(keyOf(target)),
    version: () => changed.Version()
  };
}
