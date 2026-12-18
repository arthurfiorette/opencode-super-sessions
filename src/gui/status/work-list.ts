import { refKey } from '../../refs/keys.js';
import { checkMark, hasListedChecks, listedChecks, refUrl } from '../../refs/look.js';
import type { PullCheck, Ref, RefState } from '../../refs/ref.js';
import type { ShownLink } from '../../refs/summary.js';
import { checksPage, openReview, workLines } from '../../refs/work.js';
import { linkLabel } from '../../refs/work-link.js';
import type { SessionRefView } from '../../rpc.js';
import { ui } from '../kit/host.js';
import { openUrl } from '../kit/links.js';
import type { Win } from '../kit/window.js';
import { lookIcon, refLine, toneColor, workLinkLine } from '../ref-view.js';
import type { RefsState, RefsStore, SessionTarget } from '../refs-store.js';
import { refLabel, type WorkActions, type WorkItem, workActionsOf } from './actions.js';
import { type PullDetailsStore, pullDetailsOf } from './details.js';

// A session's linked work as one list, like the TUI's Work rows: the side tab's Work section and
// the session browser's preview draw it with its actions.

/** Failed checks listed under a pull request before the rest fold into `+N more`, as in the TUI. */
const FAILED_SHOWN = 5;

/** The size of the list's secondary text: meta lines, checks, notes. */
const TEXT = 12;
/** The line of the secondary text, the app's compact line. */
const LINE = 16;
/** The weight of an item's title and of its number (the old style sheet's `font-weight: 500`). */
const MEDIUM = 500;
/** The space between checks: with their 16-point lines they sit 20 points apart. */
const CHECK_GAP = 4;
/** The item buttons' size, the refresh button's, and their glyphs'. */
const BUTTON = 20;
const TOOLBAR_BUTTON = 24;
const BUTTON_GLYPH = 16;

/**
 * A ghost button with a full-strength 16-point glyph, as the old list drew its buttons. The app's
 * icon buttons draw smaller `icon-base` glyphs, and none is smaller than 24 points.
 */
function glyphButton(
  view: View,
  key: string,
  icon: IconName,
  label: string,
  size: number,
  run: UiHandler
): UiNode {
  return ui.row(
    {
      key,
      role: 'button',
      label,
      help: label,
      w: size,
      h: size,
      center: true,
      radius: 4,
      hover: 'surface-hover',
      press: 'surface-press',
      hoverTransition: 'instant',
      onPress: view.Handler(run)
    },
    [ui.icon(icon, { size: BUTTON_GLYPH, color: 'text-chrome' })]
  );
}

/** What a surface draws a Work list with; see {@link createWorkList}. */
interface WorkList {
  /**
   * A session's pull requests, each with its review and CI badges and the checks that failed or
   * wait for an action, the issues they close under them, then the other issues, the work links
   * and the mentioned refs (`workLines`). Says so when there is no session, while its refs load,
   * when the first load failed, when the session tracks nothing, and when its server runs no
   * server half of this plugin. Wrap it in a memo whose version holds {@link version}, the
   * target and `view.dark`.
   */
  render(view: View, target: SessionTarget | undefined, options?: WorkListOptions): UiNode;
  /**
   * Moves whenever anything the list draws from changed: refs, details, refreshes. With a target,
   * only that session's refs count.
   */
  version(target?: SessionTarget): string;
  /** The actions the list runs, for a surface's own Link button. */
  readonly actions: WorkActions;
}

/** How {@link WorkList.render} draws. */
interface WorkListOptions {
  /**
   * Draws the actions: open, copy and unlink on each item, link and refresh above the list.
   * Defaults to false.
   */
  readonly actions?: boolean;
  /** A prefix that keeps the list's node keys apart from another list's on the same surface. */
  readonly scope?: string;
}

/** Creates a surface's Work list. What it holds lives with the window's refs store. */
export function createWorkList(win: Win, refs: RefsStore): WorkList {
  const details = pullDetailsOf(win, refs);
  const actions = workActionsOf(win, refs);
  // The link under the pointer, whose text is underlined; the app has no hover underline.
  let hovered: string | undefined;
  let hoverVersion = 0;
  const hoverChanged = win.ctx.CreateSignal<[]>();
  /** Follows the pointer onto a link or off it, redrawing only when the hovered link changed. */
  const hover = (key: string, entered: boolean) => {
    const next = entered ? key : hovered === key ? undefined : hovered;
    if (next === hovered) return;
    hovered = next;
    hoverVersion++;
    hoverChanged.Fire();
  };
  return {
    actions,
    version: (target) =>
      `${refs.version(target)}.${details.version()}.${actions.version()}.${hoverVersion}`,
    render(view, target, options = {}) {
      const draw: Draw = {
        win,
        view,
        details,
        actions: options.actions === true ? actions : undefined,
        scope: options.scope ?? 'work',
        hovered,
        hover
      };
      return workList(draw, target, target === undefined ? undefined : refs.read(target));
    }
  };
}

/** What one draw of the list works with. */
interface Draw {
  readonly win: Win;
  readonly view: View;
  readonly details: PullDetailsStore;
  /** The actions, when the list draws them. */
  readonly actions: WorkActions | undefined;
  readonly scope: string;
  /** The key of the link under the pointer. */
  readonly hovered: string | undefined;
  /** Notes the pointer entering or leaving a link. */
  readonly hover: (key: string, entered: boolean) => void;
}

/**
 * A link's text that underlines while the pointer is on its row, as the old style sheet's
 * `:hover { text-decoration: underline }` did.
 */
function linkText(draw: Draw, key: string, text: string, style: UiTextProps): UiNode {
  return ui.rich([{ text, underline: draw.hovered === key }], style);
}

/** The props that make a row a link whose text {@link linkText} underlines under the pointer. */
function linkRow(draw: Draw, key: string, label: string, onPress: UiHandler): UiBoxProps {
  return {
    key,
    role: 'link',
    label,
    cursor: 'pointer',
    onHover: draw.view.Handler((event) => draw.hover(key, event.entered === true)),
    onPress
  };
}

/** The list for a session's refs as the store holds them. */
function workList(
  draw: Draw,
  target: SessionTarget | undefined,
  state: RefsState | undefined
): UiNode {
  const { win, scope } = draw;
  /** The line the list shows in place of its items. */
  const note = (key: 'refs.none' | 'refs.unavailable' | 'refs.error' | 'refs.empty') =>
    ui.text(win.t(key), { key: `${scope}:note`, size: TEXT, color: 'text-muted', wrap: true });
  const children: UiNode[] = [];
  if (target === undefined || state === undefined) {
    children.push(note('refs.none'));
    return ui.col({ key: scope, w: 'full' }, children);
  }
  // Nothing to link or refresh on a server that cannot answer.
  if (draw.actions !== undefined && state.status !== 'unavailable') {
    children.push(toolbar(draw, draw.actions, target));
  }
  if (state.status === 'unavailable') children.push(note('refs.unavailable'));
  else if (state.status === 'loading') children.push(ui.loader({ key: `${scope}:loading` }));
  else if (state.status === 'error') children.push(note('refs.error'));
  else {
    const items = state.view === undefined ? [] : itemsOf(draw, target, state.view);
    if (items.length === 0) children.push(note('refs.empty'));
    else children.push(ui.col({ key: `${scope}:items`, w: 'full', gap: 12 }, items));
  }
  return ui.col({ key: scope, w: 'full' }, children);
}

/** The list's own actions: link something to the session, and refresh it from the forges. */
function toolbar(draw: Draw, actions: WorkActions, target: SessionTarget): UiNode {
  const { win, view, scope } = draw;
  const label = win.t('work.refresh');
  const refresh = actions.refreshing(target)
    ? // The app's loader in the button's place while the refresh runs; a press would do nothing.
      ui.row({ key: `${scope}:refreshing`, w: 24, h: 24, center: true, role: 'status', label }, [
        ui.loader({ size: 14 })
      ])
    : glyphButton(view, `${scope}:refresh`, 'refresh', label, TOOLBAR_BUTTON, () => {
        void actions.refresh(target);
      });
  return ui.row(
    { key: `${scope}:toolbar`, w: 'full', mb: 8, align: 'center', justify: 'between' },
    [
      ui.button({
        key: `${scope}:link`,
        icon: 'link',
        text: win.t('work.link'),
        size: 'small',
        variant: 'ghost',
        onPress: view.Handler(() => void actions.link(target))
      }),
      refresh
    ]
  );
}

/** The items of a session's work, one node each, in `workLines` order. */
function itemsOf(draw: Draw, target: SessionTarget, refsView: SessionRefView): UiNode[] {
  const nodes: UiNode[] = [];
  for (const line of workLines(refsView)) {
    if (line.kind === 'label') {
      nodes.push(
        ui.text(draw.win.t('work.mentioned'), {
          key: `${draw.scope}:mentioned`,
          size: TEXT,
          weight: MEDIUM,
          lineHeight: LINE,
          color: 'text-faint',
          mt: 6
        })
      );
    } else if (line.kind === 'link') {
      nodes.push(linkItem(draw, target, line.link));
    } else if (line.kind === 'ref') {
      const state = refsView.states[refKey(line.ref)];
      nodes.push(refItem(draw, target, line.ref, state, line.closes === true));
    }
    // A pull request's status line is its badges and failed checks, which its item draws.
  }
  return nodes;
}

/**
 * The title under an item's meta line: the 13 pt medium row title at full strength, wrapping
 * over the whole width, which opens the item's page.
 */
function titleLine(
  draw: Draw,
  target: SessionTarget,
  key: string,
  title: string,
  url: string
): UiNode {
  const link = `${key}:title`;
  return ui.row(
    {
      ...linkRow(
        draw,
        link,
        title,
        draw.view.Handler((event) => openUrl(draw.win, url, target.sessionID, event))
      ),
      w: 'full'
    },
    [
      linkText(draw, link, title, {
        size: 13,
        weight: MEDIUM,
        lineHeight: 18,
        color: 'text-chrome',
        wrap: true,
        shrink: true
      })
    ]
  );
}

/**
 * An item's meta line on the compact 16-point line, its glyph and number, stack place and badges
 * 8 points apart, as the old `.ss-work-meta` spaced them.
 */
function metaLine(node: UiNode): UiNode {
  return ui.row({ w: 'full', h: LINE, align: 'center' }, [node]);
}

/**
 * One ref: its meta line (state glyph, number, stack place, review and CI badges, an open pull
 * request's lines added and removed) over its title, then an open pull request's failed checks.
 * An issue a pull request closes hangs under it, inset behind a faint rule, so it reads as part
 * of that pull request rather than as work of its own.
 */
function refItem(
  draw: Draw,
  target: SessionTarget,
  ref: Ref,
  state: RefState | undefined,
  closes: boolean
): UiNode {
  const { win, view } = draw;
  const key = `${draw.scope}:${refKey(ref)}`;
  const url = refUrl(ref, state);
  const children: UiNode[] = [
    metaLine(
      refLine(win, view, ref, state, {
        sessionID: target.sessionID,
        titled: false,
        diff: true,
        scope: `${key}:meta`,
        numberWeight: MEDIUM,
        gap: 8
      })
    )
  ];
  if (state?.title !== undefined) children.push(titleLine(draw, target, key, state.title, url));
  if (hasListedChecks(openReview(state))) {
    const failed = listedChecks(draw.details.read(target, ref, state)?.checks);
    if (failed.length > 0) children.push(checksBlock(draw, target, key, ref, state, failed));
  }
  const item: WorkItem = { key: refKey(ref), url, label: refLabel(ref) };
  const body = itemNode(draw, target, key, item, children);
  if (!closes) return body;
  // The rule is the row's first child, which the row stretches to the item's height.
  return ui.row({ key: `${key}:closes`, w: 'full', mt: -6 }, [
    ui.box({ w: 1, fill: 'border-base' }),
    ui.col({ w: 'full', shrink: true, minW: 0, pl: 9 }, [body])
  ]);
}

/** The checks that failed or wait for an action, each opening its run, then `+N more`. */
function checksBlock(
  draw: Draw,
  target: SessionTarget,
  key: string,
  ref: Ref,
  state: RefState | undefined,
  failed: readonly PullCheck[]
): UiNode {
  const { win, view } = draw;
  /** A press handler that opens `url`, in the session's browser pane with Shift. */
  const open = (url: string) => view.Handler((event) => openUrl(win, url, target.sessionID, event));
  const text = { size: TEXT, lineHeight: LINE, color: 'text-chrome' } as const;
  const rows: UiNode[] = failed.slice(0, FAILED_SHOWN).map((check, index) => {
    const mark = checkMark(check.status);
    const link = `${key}:check:${index}`;
    return ui.row(
      {
        ...linkRow(draw, link, check.name, open(check.url ?? checksPage(ref, state))),
        gap: 6,
        align: 'start'
      },
      [
        ui.icon(lookIcon(mark.icon), { size: TEXT, color: toneColor(mark.tone), mt: 2 }),
        linkText(draw, link, check.name, { ...text, wrap: true, shrink: true })
      ]
    );
  });
  if (failed.length > FAILED_SHOWN) {
    const more = win.t('work.more', { count: failed.length - FAILED_SHOWN });
    const link = `${key}:checks:more`;
    rows.push(
      ui.row(linkRow(draw, link, more, open(checksPage(ref, state))), [
        linkText(draw, link, more, text)
      ])
    );
  }
  // Right under the title: the item's own 2-point gap is the old list's space above its checks.
  return ui.col({ key: `${key}:checks`, w: 'full', gap: CHECK_GAP }, rows);
}

/** One work link: the tracker's id over its title. */
function linkItem(draw: Draw, target: SessionTarget, link: ShownLink): UiNode {
  const key = `${draw.scope}:${link.key}`;
  const children: UiNode[] = [
    metaLine(
      workLinkLine(draw.win, draw.view, link, {
        sessionID: target.sessionID,
        titled: false,
        scope: `${key}:meta`
      })
    )
  ];
  // A link without an id shows its title in the id's place, so it has no title line.
  if (link.name !== undefined && link.title !== undefined) {
    children.push(titleLine(draw, target, key, link.title, link.url));
  }
  const item: WorkItem = { key: link.key, url: link.url, label: linkLabel(link.url) };
  return itemNode(draw, target, key, item, children);
}

/**
 * An item's block of full-width lines, with its buttons over the meta line's right end while
 * the item is hovered or focused, on a patch of the tab's surface so the badges under them do
 * not show through and showing them never moves the text.
 */
function itemNode(
  draw: Draw,
  target: SessionTarget,
  key: string,
  item: WorkItem,
  children: UiNode[]
): UiNode {
  const { actions, view, win } = draw;
  if (actions !== undefined) {
    /** One of the item's hover buttons. */
    const button = (name: string, icon: IconName, label: string, run: UiHandler) =>
      glyphButton(view, `${key}:${name}`, icon, label, BUTTON, run);
    children.push(
      ui.row(
        {
          key: `${key}:actions`,
          pin: { top: -4, right: 0 },
          pl: 4,
          radius: 6,
          fill: 'bg-base',
          align: 'center',
          revealOnHover: true
        },
        [
          button('open', 'square-arrow-top-right', win.t('work.open'), (event) =>
            actions.open(target, item, event)
          ),
          button('copy', 'copy', win.t('work.copy'), () => actions.copy(item)),
          button(
            'unlink',
            'xmark-small',
            win.t('work.unlink'),
            () => void actions.unlink(target, item)
          )
        ]
      )
    );
  }
  return ui.col({ key, w: 'full', gap: 2, hoverGroup: true }, children);
}
