import { refKey, refNumber } from '../refs/keys.js';
import { checkMark, pullTone, refUrl } from '../refs/look.js';
import type { PullCheck, Ref, RefState } from '../refs/ref.js';
import { rowRefs } from '../refs/summary.js';
import { checksPage } from '../refs/work.js';
import type { SessionRefView } from '../rpc.js';
import type { DetailsStore } from './details.js';
import { type Look, octicon, pillTone } from './look.js';
import type { RefsStore, Target } from './refs.js';

// The composer pill: the session's main open pull request and its checks, above the composer.

/** Check rows the pill's menu lists before the rest fold into `+N more`. */
const CHECKS_SHOWN = 12;

/** Where a check lists in the menu: what needs the user first, passed and skipped ones last. */
const CHECK_ORDER: Record<PullCheck['status'], number> = {
  failure: 0,
  action_required: 1,
  pending: 2,
  cancelled: 3,
  success: 4,
  neutral: 4,
  skipped: 5
};

/** The session's main pull request, the first a row shows, while it is open or a draft. */
export function mainPull(
  view: SessionRefView | undefined
): { ref: Ref; state: RefState } | undefined {
  if (view === undefined) return undefined;
  const ref = rowRefs(view).prs[0];
  const state = ref === undefined ? undefined : view.states[refKey(ref)];
  if (ref === undefined || state === undefined) return undefined;
  return state.status === 'open' || state.status === 'draft' ? { ref, state } : undefined;
}

/** Adds the composer pill. `target` names a composer's session and where to ask about it. */
export function addPill(
  ctx: WindowContext,
  deps: {
    readonly refs: RefsStore;
    readonly details: DetailsStore;
    readonly look: Look;
    readonly target: (sessionId: string, directory: string) => Target;
    /** Fires with every answer the pill draws from. */
    readonly answered: ScriptSignal;
  }
): void {
  const I18n = ctx.GetService('I18n');
  const pill = ctx.AddComposerPill({
    id: 'pull',
    show: (props) => {
      const target = deps.target(props.sessionId, props.directory);
      const pull = mainPull(deps.refs.read(target)?.view);
      if (pull === undefined) return null;
      const { ref, state } = pull;
      const shared = pullTone(state.review);
      const tone = shared === undefined ? undefined : pillTone(shared);
      const loaded =
        state.review?.checks === undefined ? undefined : deps.details.read(target, ref, state);
      const checks = [...(loaded?.checks ?? [])].sort(
        (a, b) => CHECK_ORDER[a.status] - CHECK_ORDER[b.status]
      );
      const rows: ComposerPillRow[] = [
        {
          id: 'open',
          label: I18n.T('pill.open'),
          icon: 'arrow-up-right',
          detail: refNumber(ref),
          run: () => deps.look.open(refUrl(ref, state))
        },
        ...checks.slice(0, CHECKS_SHOWN).map((check, index): ComposerPillRow => {
          const mark = checkMark(check.status);
          const checkTone = pillTone(mark.tone);
          const url = check.url;
          return {
            id: `check-${index}`,
            label: check.name,
            icon: octicon(mark.icon),
            ...(checkTone === undefined ? {} : { tone: checkTone }),
            ...(url === undefined ? {} : { run: () => deps.look.open(url) })
          };
        })
      ];
      if (checks.length > CHECKS_SHOWN) {
        rows.push({
          id: 'more',
          label: I18n.T('pill.more', { count: checks.length - CHECKS_SHOWN }),
          run: () => deps.look.open(checksPage(ref, state))
        });
      }
      return {
        label: refNumber(ref),
        icon: octicon(state.status === 'draft' ? 'prDraft' : 'prOpen'),
        ...(tone === undefined ? {} : { tone }),
        title: state.title,
        rows
      };
    }
  });
  // The host calls `show` again only when asked to.
  deps.answered.Connect(() => pill.Refresh());
}
