import { refKey, refNumber } from '../../refs/keys.js';
import { checkMark, type LookIcon, pullTone, refUrl, type Tone } from '../../refs/look.js';
import type { PullCheck, PullDetails, Ref, RefState } from '../../refs/ref.js';
import { rowRefs } from '../../refs/summary.js';
import { checksPage } from '../../refs/work.js';
import type { SessionRefView } from '../../rpc.js';
import { openUrl } from '../kit/links.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';

// The composer pill: the session's main open pull request and its checks, above the composer.

/** Check rows the pill's menu lists before the rest fold into `+N more`. */
const CHECKS_SHOWN = 12;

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

/** The app's icon for each check glyph the shared look names. */
const CHECK_ICONS: Partial<Record<LookIcon, IconName>> = {
  checksPassing: 'circle-check',
  checksFailing: 'circle-x',
  actionRequired: 'warning',
  checksPending: 'refresh',
  checksCancelled: 'circle-ban-sign',
  checksSkipped: 'dash'
};

/** The pill tone of a shared tone; muted has none. */
function pillTone(tone: Tone): ComposerPillView['tone'] {
  if (tone === 'error') return 'danger';
  return tone === 'muted' ? undefined : tone;
}

/** What {@link pillView} draws. */
export interface PillInput {
  /** The session the pill sits above, whose browser pane a link would open in. */
  readonly sessionID: string;
  readonly view: SessionRefView | undefined;
  /** The main pull request's details, once read. */
  readonly details: (ref: Ref, state: RefState) => PullDetails | undefined;
}

/**
 * What the pill shows for a session, or null when it has no open pull request: the pull
 * request's number with its glyph in the tone of its review and CI together. The menu opens the
 * pull request, then lists its checks, failed first in the forge's order within each outcome,
 * each opening its own page.
 */
export function pillView(win: Win, input: PillInput): ComposerPillView | null {
  const pull = mainPull(input.view);
  if (pull === undefined) return null;
  const { ref, state } = pull;
  // The menu's rows carry no press event, so a link always opens in the system browser.
  const open = (url: string) => () => openUrl(win, url, input.sessionID);
  const shared = pullTone(state.review);
  const tone = shared === undefined ? undefined : pillTone(shared);
  const checks =
    state.review?.checks === undefined
      ? []
      : (input.details(ref, state)?.checks ?? []).toSorted(
          (a, b) => CHECK_ORDER[a.status] - CHECK_ORDER[b.status]
        );
  const rows: ComposerPillRow[] = [
    {
      id: 'open',
      label: win.t('pill.open'),
      icon: 'square-arrow-top-right',
      detail: refNumber(ref),
      run: open(refUrl(ref, state))
    },
    ...checks.slice(0, CHECKS_SHOWN).map((check, index): ComposerPillRow => {
      const mark = checkMark(check.status);
      const icon = CHECK_ICONS[mark.icon];
      const checkTone = pillTone(mark.tone);
      return {
        id: `check-${index}`,
        label: check.name,
        ...(icon === undefined ? {} : { icon }),
        ...(checkTone === undefined ? {} : { tone: checkTone }),
        ...(check.url === undefined ? {} : { run: open(check.url) })
      };
    })
  ];
  if (checks.length > CHECKS_SHOWN) {
    rows.push({
      id: 'more',
      label: win.t('pill.more', { count: checks.length - CHECKS_SHOWN }),
      run: open(checksPage(ref, state))
    });
  }
  return {
    label: refNumber(ref),
    icon: octicon(state.status === 'draft' ? 'git-pull-request-draft' : 'git-pull-request'),
    ...(tone === undefined ? {} : { tone }),
    ...(state.title === undefined ? {} : { title: state.title }),
    rows
  };
}
