import { refKey, refNumber } from '../refs/keys.js';
import {
  type Badge,
  type LookIcon,
  openBadges,
  parseColors,
  refGlyph,
  refUrl,
  stateColor,
  type Tone
} from '../refs/look.js';
import type { Ref, RefState } from '../refs/ref.js';
import type { ShownLink } from '../refs/summary.js';
import { LINK_PROVIDER_NAMES } from '../refs/work-link.js';

const ui = require('@opencode/ui');

// One ref or work link as every surface draws it: the header, the Work list and the composer
// pill. The decisions (glyph, badges, their order and tones) come from `src/refs/look.ts`, the
// same ones the TUI draws with Nerd Font glyphs. The glyphs are octicons the plugin ships as its
// own `icons/<name>.svg` (vite.config.ts), which the app tints with `currentColor`.

/** The octicon of each glyph the shared look names. */
const OCTICONS: Record<LookIcon, string> = {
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

/** The octicon of a shared glyph. */
export function octicon(icon: LookIcon): string {
  return OCTICONS[icon];
}

/** The theme color of a shared tone. */
export function toneColor(tone: Tone): Color {
  if (tone === 'success') return 'status-success';
  if (tone === 'error') return 'status-danger';
  if (tone === 'warning') return 'status-warning';
  return 'text-weak';
}

/** The composer pill's and an icon's tone of a shared tone; muted has none. */
export function pillTone(tone: Tone): 'success' | 'warning' | 'danger' | undefined {
  if (tone === 'error') return 'danger';
  return tone === 'muted' ? undefined : tone;
}

/** Whether a URL opens in a web browser. Anything else is never handed to the system. */
export function webUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** How {@link createLook}'s nodes are drawn. */
export interface RefLineOptions {
  /** Draws the title after the number. Defaults to true. */
  readonly titled?: boolean;
  /** Draws the review and CI badges of an open pull request. Defaults to true. */
  readonly badged?: boolean;
  /** Draws `passed/total` among the badges. Defaults to true. */
  readonly counts?: boolean;
  /** Draws a stacked pull request's place in its stack. Defaults to true. */
  readonly stacked?: boolean;
  /** Draws an open pull request's lines added and removed. Defaults to false. */
  readonly diff?: boolean;
  /** Text size. Defaults to 12. */
  readonly size?: number;
}

/** The node builders every surface shares; see {@link createLook}. */
export interface Look {
  /** Opens a web page in the system's browser. */
  open(url: string): void;
  /** The cache version of everything these nodes draw with: the theme and the language. */
  version(): string;
  /** One ref: its state glyph and number in its state color, its badges, then its title. */
  refLine(key: string, ref: Ref, state: RefState | undefined, options?: RefLineOptions): UiNode;
  /** One work link: the link glyph and the tracker's id, then its title. */
  linkLine(key: string, link: ShownLink, titled: boolean): UiNode;
}

/** Creates the shared node builders for a window. */
export function createLook(ctx: WindowContext): Look {
  const System = ctx.GetService('System');
  const Theme = ctx.GetService('Theme');
  const I18n = ctx.GetService('I18n');
  const colors = parseColors(ctx.options.colors);

  const open = (url: string) => {
    if (webUrl(url)) System.OpenExternal(url);
  };

  /** A ref's context menu, as a link's was in the Electron app: open it or copy its address. */
  const linkMenu = (anchorKey: string, url: string) => {
    if (!webUrl(url)) return;
    ctx
      .GetService('Menu')
      .OpenAsync({
        anchorKey,
        items: [
          { id: 'open', title: I18n.T('ref.menu.open'), icon: 'arrow-up-right' },
          { id: 'copy', title: I18n.T('ref.menu.copy'), icon: 'copy' }
        ]
      })
      .then((picked) => {
        if (picked === 'open') open(url);
        else if (picked === 'copy') System.CopyText(url);
      })
      .catch(() => undefined);
  };

  /** A badge's tooltip, when the catalog words it. */
  const badgeHelp = (badge: Badge): string | undefined => {
    const key = `badge.${badge.icon ?? badge.kind}`;
    return I18n.Has(key) ? I18n.T(key, { count: badge.count ?? '' }) : undefined;
  };

  const badgeNode = (key: string, badge: Badge, size: number): UiNode => {
    const color = toneColor(badge.tone);
    const help = badgeHelp(badge);
    const children: UiNode[] = [];
    if (badge.icon !== undefined) children.push(ui.icon(octicon(badge.icon), { size, color }));
    if (badge.text !== undefined) {
      children.push(ui.text(badge.text, { size: size - 1, color, tabular: true, noWrap: true }));
    }
    return ui.row(
      { key, gap: 2, align: 'center', ...(help === undefined ? {} : { help }) },
      children
    );
  };

  return {
    open,
    version: () => `${Theme.Current().id}:${Theme.IsDark()}:${I18n.Locale().id}`,
    refLine(key, ref, state, options = {}) {
      const size = options.size ?? 12;
      const status = state?.status;
      const ink: Color =
        status === undefined
          ? 'text-weak'
          : ui.hex(stateColor(colors, status, Theme.IsDark() ? 'dark' : 'light'));
      const children: UiNode[] = [
        ui.icon(octicon(refGlyph(ref.kind, status)), { size: size + 2, color: ink }),
        ui.text(refNumber(ref), { size, weight: 'medium', color: ink, noWrap: true, tabular: true })
      ];
      if ((options.stacked ?? true) && state?.stack !== undefined) {
        children.push(
          ui.row({ key: 'stack', gap: 2, align: 'center', help: I18n.T('ref.stack') }, [
            ui.icon(octicon('stack'), { size, color: 'text-weak' }),
            ui.text(`${state.stack.position}/${state.stack.size}`, {
              size: size - 1,
              color: 'text-weak',
              tabular: true,
              noWrap: true
            })
          ])
        );
      }
      if (options.badged ?? true) {
        openBadges(state, options.counts ?? true, options.diff ?? false).forEach((badge, index) => {
          children.push(badgeNode(`badge-${index}`, badge, size));
        });
      }
      if ((options.titled ?? true) && state?.title) {
        children.push(
          ui.text(state.title, { size, color: 'text-base', truncate: true, shrink: true })
        );
      }
      const url = refUrl(ref, state);
      const nodeKey = `${key}:${refKey(ref)}`;
      // A frame, not a row: only a frame takes a secondary click.
      return ui.frame(
        {
          key: nodeKey,
          direction: 'row',
          gap: 4,
          align: 'center',
          shrink: true,
          radius: 4,
          px: 2,
          hover: 'surface-hover',
          press: 'surface-press',
          role: 'link',
          label: state?.title ? `${refNumber(ref)} ${state.title}` : refNumber(ref),
          ...(state?.title ? { help: state.title } : {}),
          onPress: () => open(url),
          onContextMenu: () => linkMenu(nodeKey, url)
        },
        children
      );
    },
    linkLine(key, link, titled) {
      // A link without an id shows its title in the id's place.
      const showTitle = titled || link.name === undefined;
      const children: UiNode[] = [ui.icon('link', { size: 14, color: 'status-info' })];
      if (link.name !== undefined) {
        children.push(
          ui.text(link.name, { size: 12, weight: 'medium', color: 'status-info', noWrap: true })
        );
      }
      if (showTitle && link.title) {
        children.push(ui.text(link.title, { size: 12, truncate: true, shrink: true }));
      }
      return ui.row(
        {
          key: `${key}:${link.key}`,
          gap: 4,
          align: 'center',
          shrink: true,
          radius: 4,
          px: 2,
          hover: 'surface-hover',
          press: 'surface-press',
          role: 'link',
          label: link.title ?? link.url,
          help: LINK_PROVIDER_NAMES[link.provider],
          onPress: () => open(link.url)
        },
        children
      );
    }
  };
}
