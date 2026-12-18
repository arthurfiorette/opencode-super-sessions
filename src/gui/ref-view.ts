import { refKey, refNumber } from '../refs/keys.js';
import {
  type Badge,
  type LookIcon,
  openBadges,
  refGlyph,
  refUrl,
  stateColor,
  type Tone
} from '../refs/look.js';
import type { Ref, RefState } from '../refs/ref.js';
import type { ShownLink } from '../refs/summary.js';
import { LINK_PROVIDER_NAMES } from '../refs/work-link.js';
import { ui } from './kit/host.js';
import { openUrl } from './kit/links.js';
import type { Win } from './kit/window.js';
import { type OcticonName, octicon } from './octicons.js';

// One ref or work link as every surface of the window draws it: the browser's rows, the session
// header, the Work list and the composer pill. The decisions (glyph, badges, their order and
// tones) come from `src/refs/look.ts`, the same ones the TUI draws with Nerd Font glyphs. The
// window has no style sheet: sizes, weights and colors are the app's node props and semantic
// tokens, and a ref's state color is GitHub's, as a literal.

/** The octicon for each glyph the shared look names. */
const OCTICONS: Record<LookIcon, OcticonName> = {
  prOpen: 'git-pull-request',
  prDraft: 'git-pull-request-draft',
  prMerged: 'git-merge',
  prClosed: 'git-pull-request-closed',
  issueOpen: 'issue-opened',
  issueCompleted: 'issue-closed',
  issueNotPlanned: 'skip',
  changesRequested: 'file-diff',
  approved: 'check-circle-fill',
  reviewRequired: 'eye',
  checksPassing: 'check',
  checksFailing: 'x',
  checksPending: 'dot-fill',
  checksCancelled: 'stop',
  checksSkipped: 'skip',
  actionRequired: 'alert',
  conflicts: 'alert',
  threads: 'comment',
  stack: 'stack'
};

/** The window's icon name of a shared glyph. */
export function lookIcon(icon: LookIcon): string {
  return octicon(OCTICONS[icon]);
}

/** The app's color of a tone, which follows the user's theme. */
const TONES: Record<Tone, SemanticToken> = {
  success: 'status-success',
  error: 'status-danger',
  warning: 'status-warning',
  muted: 'text-muted'
};

/** The app's color of a tone. */
export function toneColor(tone: Tone): SemanticToken {
  return TONES[tone];
}

/** The size of a ref line's text, the app's small label. */
const TEXT = 12;
/** The size of a ref's state glyph, and of the smaller glyphs of its badges. */
const GLYPH = 14;
const BADGE_GLYPH = 12;

/**
 * The color of a ref's glyph and number in the window's light or dark mode: the `colors` option's
 * override, else GitHub's. An unknown state reads muted, so it never passes for open.
 */
export function refColor(win: Win, view: View, state: RefState | undefined): Color {
  if (state?.status === undefined) return 'text-muted';
  return ui.hex(stateColor(win.options.colors, state.status, view.dark ? 'dark' : 'light'));
}

/** What a ref line draws besides the glyph and the number, and whose links it opens. */
export interface RefLineOptions {
  /** The open session the ref belongs to, whose browser pane a Shift click opens it in. */
  readonly sessionID?: string | undefined;
  /** Draws the title after the number. Defaults to true. */
  readonly titled?: boolean;
  /** Draws the review and CI badges of an open pull request. Defaults to true. */
  readonly badged?: boolean;
  /** Draws `passed/total` among the badges. Defaults to true; the session header has no room. */
  readonly counts?: boolean;
  /** Draws a stacked pull request's place in its stack. Defaults to true. */
  readonly stacked?: boolean;
  /**
   * Draws an open pull request's lines added and removed after the badges. Defaults to false:
   * only the Work list has room for it.
   */
  readonly diff?: boolean;
  /**
   * False draws the line without a press of its own, for a line inside a row that the row's
   * press owns. Defaults to true.
   */
  readonly link?: boolean;
  /** A prefix that keeps the line's node keys apart from another list's on the same surface. */
  readonly scope?: string;
  /** The size of the number, the title and the badges' text. Defaults to 12. */
  readonly textSize?: number;
  /** The size of the state glyph. Defaults to 14. */
  readonly glyphSize?: number;
  /** The weight of the number and the title. Defaults to the text's own. */
  readonly weight?: FontWeight;
  /** The number's weight where it differs from the title's. Defaults to `weight`. */
  readonly numberWeight?: FontWeight;
  /** The space between the glyph and number, the badges and the title. Defaults to 4. */
  readonly gap?: number;
  /** The title's color. Defaults to `text-muted`. */
  readonly titleColor?: Color;
  /** Underlines the title, as a line the pointer rested on shows it. Defaults to false. */
  readonly underline?: boolean;
  /** Shows the title's tooltip above the line at once, without the hover delay. Defaults to false. */
  readonly tip?: boolean;
}

/**
 * A pull request's stack place, then the review and CI badges of an open one and, with `diff`,
 * its lines added and removed, in the shared order (`openBadges`). Nothing for an issue or a pull
 * request without either.
 */
export function refBadges(
  win: Win,
  state: RefState | undefined,
  options: Pick<RefLineOptions, 'badged' | 'counts' | 'stacked' | 'diff' | 'textSize'> = {}
): UiNode[] {
  const size = options.textSize ?? TEXT;
  const nodes: UiNode[] = [];
  const stack = state?.stack;
  if ((options.stacked ?? true) && stack !== undefined) {
    nodes.push(
      ui.row({ gap: 2, align: 'center', help: win.t('ref.stack') }, [
        ui.icon(lookIcon('stack'), { size: BADGE_GLYPH, color: 'text-muted' }),
        ui.text(`${stack.position}/${stack.size}`, {
          size,
          color: 'text-muted',
          tabular: true,
          noWrap: true
        })
      ])
    );
  }
  if (options.badged ?? true) {
    const badges = openBadges(state, options.counts ?? true, options.diff ?? false);
    for (const badge of badges) nodes.push(badgeNode(win, badge, size));
  }
  return nodes;
}

/** One badge: its glyph, its text, or both, in its tone, named by its tooltip. */
function badgeNode(win: Win, badge: Badge, size: number): UiNode {
  const color = toneColor(badge.tone);
  const parts: UiNode[] = [];
  if (badge.icon !== undefined) {
    parts.push(ui.icon(lookIcon(badge.icon), { size: BADGE_GLYPH, color }));
  }
  if (badge.text !== undefined) {
    parts.push(ui.text(badge.text, { size, color, tabular: true, noWrap: true }));
  }
  const name = win.t(`badge.${badge.icon ?? badge.kind}` as 'badge.counts', {
    count: badge.count ?? ''
  });
  return ui.row({ gap: 2, align: 'center', help: name }, parts);
}

/** A ref's or link's title in the line's size, weight and color, underlined when asked. */
function titleText(title: string, options: RefLineOptions): UiNode {
  const style: UiTextProps = {
    size: options.textSize ?? TEXT,
    ...(options.weight === undefined ? {} : { weight: options.weight }),
    color: options.titleColor ?? 'text-muted',
    truncate: true,
    shrink: true
  };
  // Only a rich text's segment draws an underline.
  if (options.underline === true) return ui.rich([{ text: title, underline: true }], style);
  return ui.text(title, style);
}

/** The tooltip a line shows at once, above it: the full title, which the row may cut. */
function tipProps(title: string) {
  return { help: title, helpSide: 'top' as const, helpOpen: true };
}

/**
 * One ref: its state glyph and number in GitHub's state color, the stack and place of a stacked
 * pull request, the review and CI badges of an open one, then its title. A press opens the ref's
 * page.
 */
export function refLine(
  win: Win,
  view: View,
  item: Ref,
  state: RefState | undefined,
  options: RefLineOptions = {}
): UiNode {
  const color = refColor(win, view, state);
  const url = refUrl(item, state);
  const key = `${options.scope ?? 'ref'}:${refKey(item)}`;
  const gap = options.gap ?? 4;
  const weight = options.numberWeight ?? options.weight;
  const children: UiNode[] = [
    ui.row({ gap: 4, align: 'center' }, [
      ui.icon(lookIcon(refGlyph(item.kind, state?.status)), {
        size: options.glyphSize ?? GLYPH,
        color
      }),
      ui.text(refNumber(item), {
        size: options.textSize ?? TEXT,
        ...(weight === undefined ? {} : { weight }),
        color,
        tabular: true,
        noWrap: true
      })
    ]),
    ...refBadges(win, state, options)
  ];
  if ((options.titled ?? true) && state?.title !== undefined) {
    children.push(titleText(state.title, options));
  }
  const tip = options.tip === true && state?.title !== undefined ? tipProps(state.title) : {};
  if (options.link === false)
    return ui.row({ key, gap, align: 'center', shrink: true, ...tip }, children);
  return ui.row(
    {
      key,
      role: 'link',
      label: `${refNumber(item)} ${state?.title ?? ''}`.trim(),
      ...(state?.title === undefined || (options.titled ?? true) ? {} : { help: state.title }),
      ...tip,
      gap,
      align: 'center',
      shrink: true,
      cursor: 'pointer',
      onPress: view.Handler((event) => openUrl(win, url, options.sessionID, event))
    },
    children
  );
}

/** What a work link line draws, and whose links it opens. */
export type WorkLinkOptions = Pick<
  RefLineOptions,
  | 'sessionID'
  | 'titled'
  | 'link'
  | 'scope'
  | 'textSize'
  | 'glyphSize'
  | 'weight'
  | 'titleColor'
  | 'underline'
  | 'tip'
>;

/**
 * One work link: the link glyph and the tracker's id, such as `COR-1466`, in the info color, then
 * its title. Nothing reports a work link's state, so it never takes a state color.
 */
export function workLinkLine(
  win: Win,
  view: View,
  link: ShownLink,
  options: WorkLinkOptions = {}
): UiNode {
  const key = `${options.scope ?? 'link'}:${link.url}`;
  // A link without an id, such as a Notion page, shows its title in the id's place.
  const titled = (options.titled ?? true) || link.name === undefined;
  const mark: UiNode[] = [
    ui.icon(octicon('link'), { size: options.glyphSize ?? GLYPH, color: 'status-info' })
  ];
  if (link.name !== undefined) {
    mark.push(
      ui.text(link.name, {
        size: options.textSize ?? TEXT,
        ...(options.weight === undefined ? {} : { weight: options.weight }),
        color: 'status-info',
        tabular: true,
        noWrap: true
      })
    );
  }
  const children: UiNode[] = [ui.row({ gap: 4, align: 'center' }, mark)];
  if (titled && link.title !== undefined) children.push(titleText(link.title, options));
  const tip = options.tip === true && link.title !== undefined ? tipProps(link.title) : {};
  if (options.link === false)
    return ui.row({ key, gap: 4, align: 'center', shrink: true, ...tip }, children);
  return ui.row(
    {
      key,
      role: 'link',
      label: `${link.name ?? ''} ${link.title ?? ''}`.trim() || link.url,
      help: LINK_PROVIDER_NAMES[link.provider],
      ...tip,
      gap: 4,
      align: 'center',
      shrink: true,
      cursor: 'pointer',
      onPress: view.Handler((event) => openUrl(win, link.url, options.sessionID, event))
    },
    children
  );
}
