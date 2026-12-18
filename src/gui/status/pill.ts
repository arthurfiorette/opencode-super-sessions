import { closePillMenu } from '../../host/gui.js';
import { refKey, refNumber } from '../../refs/keys.js';
import { checkMark, type LookIcon, pullTone, refUrl, type Tone } from '../../refs/look.js';
import type { PullCheck, PullDetails, Ref, RefState } from '../../refs/ref.js';
import { rowRefs } from '../../refs/summary.js';
import type { SessionRefView } from '../../rpc.js';
import { ui } from '../kit/host.js';
import { openUrl } from '../kit/links.js';
import type { Win } from '../kit/window.js';
import { octicon } from '../octicons.js';
import { toneColor } from '../ref-view.js';

// The composer pill: the session's main open pull request and its checks, above the composer.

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

/** What {@link pillView} and {@link pillMenu} draw. */
export interface PillInput {
  /** The session the pill sits above, whose browser pane a link opens in. */
  readonly sessionID: string;
  readonly view: SessionRefView | undefined;
  /** The main pull request's details, once read. */
  readonly details: (ref: Ref, state: RefState) => PullDetails | undefined;
}

/**
 * What the pill shows for a session, or null when it has no open pull request: the pull
 * request's number with its glyph in the tone of its review and CI together. Its menu is
 * {@link pillMenu}.
 */
export function pillView(input: PillInput): ComposerPillView | null {
  const pull = mainPull(input.view);
  if (pull === undefined) return null;
  const { ref, state } = pull;
  const shared = pullTone(state.review);
  const tone = shared === undefined ? undefined : pillTone(shared);
  return {
    label: refNumber(ref),
    icon: octicon(state.status === 'draft' ? 'git-pull-request-draft' : 'git-pull-request'),
    ...(tone === undefined ? {} : { tone }),
    ...(state.title === undefined ? {} : { title: state.title })
  };
}

/** One row of the menu. */
interface MenuRow {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName | undefined;
  readonly color: Color;
  /** The number at the row's end, in a bordered chip. */
  readonly chip?: string | undefined;
  readonly url?: string | undefined;
}

/** A row's height, and the menu heading's. */
const ROW = 28;
const HEADING = 36;

/**
 * The pill's menu, as the old Desktop GUI's host menu drew it: the pull request's title as a
 * faint heading, "Open pull request" with the number in a bordered chip at its end, then every
 * check, failed first in the forge's order within each outcome, each opening its own page. Null
 * when the session has no open pull request.
 */
export function pillMenu(win: Win, view: View, input: PillInput): UiNode | null {
  const pull = mainPull(input.view);
  if (pull === undefined) return null;
  const { ref, state } = pull;
  const checks =
    state.review?.checks === undefined
      ? []
      : (input.details(ref, state)?.checks ?? []).toSorted(
          (a, b) => CHECK_ORDER[a.status] - CHECK_ORDER[b.status]
        );
  const rows: MenuRow[] = [
    {
      id: 'open',
      label: win.t('pill.open'),
      icon: 'square-arrow-top-right',
      color: 'icon-weak',
      chip: refNumber(ref),
      url: refUrl(ref, state)
    },
    ...checks.map((check, index): MenuRow => {
      const mark = checkMark(check.status);
      return {
        id: `check-${index}`,
        label: check.name,
        icon: CHECK_ICONS[mark.icon],
        color: mark.tone === 'muted' ? 'icon-weak' : toneColor(mark.tone),
        url: check.url
      };
    })
  ];
  const { Popover } = win.services;
  const children: UiNode[] = [];
  if (state.title !== undefined) {
    children.push(
      ui.row({ key: 'pill:heading', w: 'full', h: HEADING, px: 12, align: 'center' }, [
        ui.text(state.title, {
          size: 11,
          weight: 530,
          lineHeight: 24,
          color: 'text-faint',
          truncate: true,
          shrink: true
        })
      ])
    );
  }
  for (const row of rows) {
    const url = row.url;
    children.push(
      ui.row(
        {
          key: `pill:${row.id}`,
          role: 'button',
          label: row.chip === undefined ? row.label : `${row.label} ${row.chip}`,
          w: 'full',
          h: ROW,
          pl: 12,
          pr: 6,
          gap: 8,
          radius: 4,
          align: 'center',
          hover: 'surface-hover',
          hoverTransition: 'instant',
          ...(url === undefined
            ? {}
            : {
                onPress: view.Handler((event) => {
                  closePillMenu(Popover);
                  openUrl(win, url, input.sessionID, event);
                })
              })
        },
        [
          row.icon === undefined
            ? ui.box({ w: 14, h: 14 })
            : ui.icon(row.icon, { size: 14, color: row.color }),
          ui.text(row.label, {
            size: 13,
            lineHeight: 16,
            color: 'text-chrome',
            truncate: true,
            grow: 1,
            shrink: true
          }),
          row.chip === undefined
            ? null
            : ui.row(
                {
                  key: 'chip',
                  h: 16,
                  px: 4,
                  radius: 4,
                  fill: 'surface-2',
                  border: 'border-base',
                  borderWidth: 0.5,
                  center: true
                },
                [
                  ui.text(row.chip, {
                    size: 12,
                    lineHeight: 16,
                    color: 'text-muted',
                    tabular: true,
                    noWrap: true
                  })
                ]
              )
        ]
      )
    );
  }
  return ui.col({ key: 'pill:menu', w: 'full' }, children);
}
