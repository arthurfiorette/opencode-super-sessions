import { refKey } from '../refs/keys.js';
import { checkMark, hasListedChecks, listedChecks, refUrl } from '../refs/look.js';
import type { Ref } from '../refs/ref.js';
import { pullRequests, trackedRefs, workLinks } from '../refs/summary.js';
import { checksPage, openReview, type WorkLine, workLines } from '../refs/work.js';
import { linkLabel } from '../refs/work-link.js';
import type { SessionRefView } from '../rpc.js';
import { refLabel, type WorkActions, type WorkItem } from './actions.js';
import type { DetailsStore } from './details.js';
import { type Look, octicon, toneColor } from './look.js';
import { mainPull } from './pill.js';
import type { RefsState, Target } from './refs.js';

const ui = require('@opencode/ui');

// The side tab's Work section: the routed session's pull requests, each with its review and CI
// badges and the checks that failed or wait for an action, the issues they close under them,
// then the other issues, the work links and the mentioned refs (`workLines`), each with open,
// copy and unlink, under a summary line and the Link and Refresh actions.

/** Failed checks listed under a pull request before the rest fold into `+N more`, as in the TUI. */
const FAILED_SHOWN = 5;

/** What the Work section draws with. */
export interface WorkDeps {
  readonly look: Look;
  readonly details: DetailsStore;
  readonly actions: WorkActions;
}

/** The section's cache version beside the refs: what else it draws with. */
export function workVersion(deps: WorkDeps): string {
  return `${deps.details.version()}:${deps.look.version()}`;
}

/** The Work section of a session. */
export function workSection(
  i18n: I18nService,
  deps: WorkDeps,
  target: Target,
  state: RefsState | undefined
): UiNode {
  const view = state?.status === 'ready' ? state.view : undefined;
  const lines = view === undefined ? [] : workLines(view);
  const loading = state === undefined || state.status === 'loading';
  const empty = state?.status === 'ready' && lines.length === 0;

  const summary: UiNode[] = [
    ui.text(i18n.T(empty ? 'side.work.none' : 'side.work'), {
      size: 13,
      weight: 'medium',
      color: 'text-muted',
      noWrap: true
    })
  ];
  if (view !== undefined && !empty) {
    const counts = countsOf(i18n, view);
    if (counts !== '') {
      summary.push(
        ui.text(counts, { size: 13, color: 'text-faint', truncate: true, shrink: true })
      );
    }
  }
  const main = mainPull(view);
  const head = ui.row({ key: 'work-head', w: 'full', gap: 6, align: 'center', px: 8, h: 28 }, [
    ui.row({ gap: 0, align: 'center', shrink: true, grow: 1 }, summary),
    ...(main === undefined
      ? []
      : [deps.look.refLine('work-main', main.ref, main.state, { titled: false, counts: false })]),
    ...(state?.status === 'unavailable'
      ? []
      : [
          ui.iconButton({
            key: 'work-link',
            icon: 'link',
            size: 'small',
            label: i18n.T('work.link'),
            help: i18n.T('work.link'),
            onPress: () => void deps.actions.link(target)
          }),
          ui.iconButton({
            key: 'work-refresh',
            icon: 'refresh',
            size: 'small',
            label: i18n.T('work.refresh'),
            help: i18n.T('work.refresh'),
            onPress: () => void deps.actions.refresh(target)
          })
        ])
  ]);

  let body: UiNode;
  if (loading) body = ui.row({ key: 'work-loading', px: 8, py: 6 }, [ui.loader({ size: 14 })]);
  else if (state.status === 'unavailable') body = note('refs.unavailable', i18n);
  else if (state.status === 'error') body = note('refs.error', i18n);
  else if (empty) body = note('refs.empty', i18n);
  else {
    body = ui.col(
      { key: 'work-list', w: 'full', gap: 2 },
      lines.flatMap((line, index) => lineNode(i18n, deps, target, view, line, index))
    );
  }
  return ui.col({ key: 'work', w: 'full', gap: 4 }, [head, body]);
}

/** The summary after "Work": what the session tracks, by kind. */
function countsOf(i18n: I18nService, view: SessionRefView): string {
  const pulls = pullRequests(view).length;
  const issues = trackedRefs(view).filter((ref) => ref.kind === 'issue').length;
  const links = workLinks(view).length;
  const parts = [
    ...(pulls > 0 ? [i18n.T('side.work.pulls', { count: pulls })] : []),
    ...(issues > 0 ? [i18n.T('side.work.issues', { count: issues })] : []),
    ...(links > 0 ? [i18n.T('side.work.links', { count: links })] : [])
  ];
  return parts.map((part) => ` · ${part}`).join('');
}

/** A muted note in the section's place of its list. */
function note(key: string, i18n: I18nService): UiNode {
  return ui.text(i18n.T(key), { key: 'work-note', size: 12, color: 'text-weak', px: 8, py: 6 });
}

/** One item of the list; a pull request's badges and failed checks draw in its own block. */
function lineNode(
  i18n: I18nService,
  deps: WorkDeps,
  target: Target,
  view: SessionRefView | undefined,
  line: WorkLine,
  index: number
): UiNode[] {
  if (line.kind === 'status') return [];
  if (line.kind === 'label') {
    return [
      ui.text(i18n.T('work.mentioned'), {
        key: `label-${index}`,
        size: 11,
        weight: 'medium',
        color: 'text-faint',
        px: 8,
        pt: 6
      })
    ];
  }
  if (line.kind === 'link') {
    const item: WorkItem = {
      key: line.link.key,
      url: line.link.url,
      label: linkLabel(line.link.url)
    };
    // A link without an id shows its title in the id's place, so it has no title line.
    const title = line.link.name === undefined ? undefined : line.link.title;
    return [
      row(i18n, deps, target, item, [
        deps.look.linkLine('work', line.link, false),
        ...(title === undefined ? [] : [titleNode(title, () => deps.look.open(line.link.url))])
      ])
    ];
  }
  const ref = line.ref;
  const state = view?.states[refKey(ref)];
  const item: WorkItem = { key: refKey(ref), url: refUrl(ref, state), label: refLabel(ref) };
  const children: UiNode[] = [deps.look.refLine('work', ref, state, { titled: false, diff: true })];
  if (state?.title) children.push(titleNode(state.title, () => deps.look.open(item.url)));
  children.push(...failedChecks(i18n, deps, target, ref, view));
  return [row(i18n, deps, target, item, children, line.closes === true)];
}

/** A row's title, under its meta line, opening its page. */
function titleNode(title: string, open: () => void): UiNode {
  return ui.box({ key: 'title', px: 2, radius: 4, role: 'link', label: title, onPress: open }, [
    ui.text(title, { size: 13, color: 'text-chrome', maxLines: 2 })
  ]);
}

/** An open pull request's failed checks, each opening its own page, then `+N more`. */
function failedChecks(
  i18n: I18nService,
  deps: WorkDeps,
  target: Target,
  ref: Ref,
  view: SessionRefView | undefined
): UiNode[] {
  const state = view?.states[refKey(ref)];
  if (!hasListedChecks(openReview(state))) return [];
  const failed = listedChecks(deps.details.read(target, ref, state)?.checks);
  const nodes = failed.slice(0, FAILED_SHOWN).map((check, index) => {
    const mark = checkMark(check.status);
    const url = check.url ?? checksPage(ref, state);
    return ui.row(
      {
        key: `check-${index}`,
        gap: 6,
        align: 'center',
        px: 2,
        radius: 4,
        hover: 'surface-hover',
        role: 'link',
        label: check.name,
        onPress: () => deps.look.open(url)
      },
      [
        ui.icon(octicon(mark.icon), { size: 12, color: toneColor(mark.tone) }),
        ui.text(check.name, { size: 12, color: 'text-weak', truncate: true, shrink: true })
      ]
    );
  });
  if (failed.length > FAILED_SHOWN) {
    const page = checksPage(ref, state);
    const more = i18n.T('work.more', { count: failed.length - FAILED_SHOWN });
    nodes.push(
      ui.box(
        {
          key: 'checks-more',
          px: 2,
          role: 'link',
          label: more,
          onPress: () => deps.look.open(page)
        },
        [ui.text(more, { size: 12, color: 'text-faint' })]
      )
    );
  }
  return nodes.length === 0 ? [] : [ui.col({ key: 'checks', gap: 2, pl: 18 }, nodes)];
}

/** One item, with its open, copy and unlink buttons while the row is hovered. */
function row(
  i18n: I18nService,
  deps: WorkDeps,
  target: Target,
  item: WorkItem,
  content: UiNode[],
  closes = false
): UiNode {
  const button = (key: string, icon: string, label: string, run: () => void) =>
    ui.iconButton({ key, icon, size: 'small', label, help: label, onPress: run });
  return ui.row(
    {
      key: `item-${item.key}`,
      w: 'full',
      gap: 4,
      align: 'start',
      px: 6,
      py: 4,
      pl: closes ? 22 : 6,
      radius: 6,
      hover: 'surface-hover',
      hoverGroup: true
    },
    [
      ui.col({ grow: 1, shrink: true, gap: 2 }, content),
      ui.row({ key: 'actions', gap: 0, revealOnHover: true }, [
        button('open', 'arrow-up-right', i18n.T('work.open'), () => deps.actions.open(item)),
        button('copy', 'copy', i18n.T('work.copy'), () => deps.actions.copy(item)),
        button(
          'unlink',
          'close',
          i18n.T('work.unlink'),
          () => void deps.actions.unlink(target, item)
        )
      ])
    ]
  );
}
