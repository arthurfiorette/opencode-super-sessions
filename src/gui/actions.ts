import { FORGE_NAMES, linkReason } from '../link-reason.js';
import { refKind, refNumber } from '../refs/keys.js';
import type { Ref } from '../refs/ref.js';
import { linkLabel } from '../refs/work-link.js';
import type { Look } from './look.js';
import type { RefsStore, Target } from './refs.js';
import { type Rpc, RpcFailure, serverPluginMissing } from './rpc.js';

// The actions on a session's work: open, copy and unlink a row, link something new, and refresh
// from the forges. Each re-reads the session's refs after a change, so every surface follows.

/** One row of the Work list an action applies to. */
export interface WorkItem {
  /** `refKey` of a ref, or a work link's key: what `unlink` takes. */
  readonly key: string;
  readonly url: string;
  /** How the item reads in a dialog or toast, such as `PR #12` or `Linear COR-1466`. */
  readonly label: string;
}

/** The actions; see {@link createActions}. */
export interface WorkActions {
  open(item: WorkItem): void;
  copy(item: WorkItem): void;
  /** Unlinks after the user confirms. */
  unlink(target: Target, item: WorkItem): Promise<void>;
  /** Asks for a URL, `owner/repo#N` or `#N` and links it. */
  link(target: Target): Promise<void>;
  /** Refetches the session's refs from the forges, and its git checkout. */
  refresh(target: Target): Promise<void>;
}

/** How a ref reads in a dialog or toast: `PR #12`, `MR !3` or `issue #7`. */
export function refLabel(ref: Ref): string {
  return `${refKind(ref)} ${refNumber(ref)}`;
}

/** The actions of the window. */
export function createActions(
  ctx: WindowContext,
  deps: { readonly rpc: Rpc; readonly refs: RefsStore; readonly look: Look }
): WorkActions {
  const I18n = ctx.GetService('I18n');
  const Dialog = ctx.GetService('Dialog');
  const Toast = ctx.GetService('Toast');
  const System = ctx.GetService('System');
  const place = (target: Target) => ({ server: target.server, directory: target.directory });

  /** The toast for a `link` that failed, by the error the server answered with. */
  const linkError = (error: unknown): string => {
    const failure =
      error instanceof RpcFailure
        ? linkReason(error.type, error.data, serverPluginMissing(error))
        : linkReason(undefined, undefined, false);
    const forge = 'forge' in failure ? (failure.forge ?? I18n.T('link.forge')) : '';
    switch (failure.reason) {
      case 'invalid':
        return I18n.T('link.invalid');
      case 'not-found':
        return I18n.T('link.notFound');
      case 'disabled':
        return I18n.T('link.disabled', { forge });
      case 'unavailable':
        return I18n.T('link.unavailable', { forge });
      case 'missing':
        return I18n.T('link.missing');
      default:
        return I18n.T('link.failed');
    }
  };

  return {
    open(item) {
      deps.look.open(item.url);
    },
    copy(item) {
      System.CopyText(item.url);
      Toast.Success(I18n.T('work.copied'));
    },
    async unlink(target, item) {
      const confirmed = await Dialog.ConfirmAsync({
        title: I18n.T('unlink.title', { label: item.label }),
        body: I18n.T('unlink.description'),
        confirmLabel: I18n.T('unlink.confirm'),
        destructive: true
      });
      if (!confirmed) return;
      try {
        await deps.rpc('unlink', { sessionID: target.sessionId, key: item.key }, place(target));
      } catch {
        Toast.Error(I18n.T('unlink.failed', { label: item.label }));
        return;
      }
      await deps.refs.reload(target);
    },
    async link(target) {
      const reference = (
        await Dialog.PromptAsync({
          title: I18n.T('link.title'),
          placeholder: I18n.T('link.placeholder'),
          confirmLabel: I18n.T('link.submit')
        })
      )?.trim();
      if (!reference) return;
      try {
        const linked = await deps.rpc(
          'link',
          { sessionID: target.sessionId, reference },
          place(target)
        );
        const label = 'ref' in linked ? refLabel(linked.ref) : linkLabel(linked.url);
        Toast.Success(I18n.T('link.done', { label }));
      } catch (error) {
        Toast.Error(linkError(error));
        return;
      }
      await deps.refs.reload(target);
    },
    async refresh(target) {
      try {
        const view = await deps.refs.refresh(target);
        const failed = view?.failed ?? [];
        if (failed.length > 0) {
          Toast.Error(
            I18n.T('refresh.failed', {
              forges: I18n.List(failed.map((provider) => FORGE_NAMES[provider]))
            })
          );
        }
      } catch (error) {
        Toast.Error(I18n.T(serverPluginMissing(error) ? 'refresh.missing' : 'refresh.error'));
      }
    }
  };
}
