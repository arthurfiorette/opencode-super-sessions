import { pullRequests, trackedRefs, workLinks } from '../../refs/summary.js';
import { workLines } from '../../refs/work.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { refLine } from '../ref-view.js';
import type { RefsStore } from '../refs-store.js';
import { targetOf } from '../status/index.js';
import { mainPull } from '../status/pill.js';
import { createWorkList } from '../status/work-list.js';
import type { Section } from './section.js';

// The side tab's main content: the routed session's work, always listed, above the Pinned and
// Working sections, as tall as what it lists and scrolling on its own when the tab is shorter. A
// session switch changes only what it lists.

/** What {@link createWorkSection} needs from the rest of the window. */
interface WorkSectionDeps {
  readonly refs: RefsStore;
}

/** The height of the summary line, the app sidebar's section header, and the space above it. */
const HEAD = 28;
const TOP = 4;

/** The Work section, which also says how tall it is when that is known before layout. */
export interface WorkSection extends Section {
  /**
   * The section's height while it lists nothing, its summary line alone, else undefined: the
   * height of what it lists is known only once laid out.
   */
  height(props: PanelProps): number | undefined;
}

/**
 * Creates the Work section. Call it once in setup. It draws the tab's session's work under a
 * summary line that names what it tracks (`Work · 1 PR · 1 link`) with the main pull request's
 * state; a session that tracks nothing reads "Nothing linked" with a link action. Until the first
 * answer for a session with nothing cached the line reads only "Work" over a placeholder of the
 * same height, so the previous session's work never shows under the new one and "Nothing linked"
 * never flashes.
 */
export function createWorkSection(win: Win, deps: WorkSectionDeps): WorkSection {
  const { refs } = deps;
  const list = createWorkList(win, refs);
  return {
    height(props) {
      const state = refs.read(targetOf(win, props));
      const status = state?.status ?? 'loading';
      if (status === 'loading') return TOP + HEAD;
      if (status !== 'ready') return undefined;
      return state?.view === undefined || workLines(state.view).length === 0
        ? TOP + HEAD
        : undefined;
    },
    render(view, props) {
      const target = targetOf(win, props);
      // The same store entry as the session's header and composer pill, seeded from the
      // browser's cached refs, so a switch shows the session's work at once.
      const state = refs.read(target);
      const version = [
        target?.server,
        target?.sessionID,
        target?.directory,
        list.version(target),
        view.dark
      ].join(':');
      return view.Memo('side:work', version, () => {
        const status = state?.status ?? 'loading';
        const current = status === 'ready' ? state?.view : undefined;
        const empty =
          status === 'ready' && (current === undefined || workLines(current).length === 0);

        const summary: UiNode[] = [];
        const heading = (text: string) =>
          ui.text(text, {
            key: 'side:work:title',
            size: 13,
            weight: 500,
            color: 'text-muted',
            noWrap: true
          });
        if (empty) summary.push(heading(win.t('side.work.none')));
        else {
          summary.push(heading(win.t('side.work')));
          if (status === 'loading') {
            // The app's skeleton bar for something that loads.
            summary.push(
              ui.box({ key: 'side:work:placeholder', w: 48, h: 8, radius: 4, fill: 'surface-3' })
            );
          } else if (current !== undefined) {
            const pulls = pullRequests(current).length;
            const issues = trackedRefs(current).filter((ref) => ref.kind === 'issue').length;
            const links = workLinks(current).length;
            const counts = [
              ...(pulls > 0 ? [win.t('side.work.pulls', { count: pulls })] : []),
              ...(issues > 0 ? [win.t('side.work.issues', { count: issues })] : []),
              ...(links > 0 ? [win.t('side.work.links', { count: links })] : [])
            ];
            if (counts.length > 0) {
              summary.push(
                ui.text(counts.map((count) => `· ${count}`).join(' '), {
                  key: 'side:work:counts',
                  size: 13,
                  weight: 'regular',
                  color: 'text-faint',
                  tabular: true,
                  truncate: true,
                  shrink: true
                })
              );
            }
          }
        }

        const head: UiNode[] = [
          ui.row(
            {
              key: 'side:work:summary',
              grow: 1,
              shrink: true,
              minW: 0,
              gap: 6,
              px: 4,
              align: 'center'
            },
            summary
          )
        ];
        const main = mainPull(current);
        if (main !== undefined && target !== undefined) {
          head.push(
            refLine(win, view, main.ref, main.state, {
              sessionID: target.sessionID,
              titled: false,
              counts: false,
              scope: 'side:work:main'
            })
          );
        }
        if (empty && target !== undefined) {
          head.push(
            ui.button({
              key: 'side:work:link',
              text: win.t('side.work.link'),
              size: 'small',
              variant: 'ghost-muted',
              onPress: view.Handler(() => void list.actions.link(target))
            })
          );
        }

        const children: UiNode[] = [
          ui.row({ key: 'side:work:head', w: 'full', h: HEAD, gap: 6, align: 'center' }, head)
        ];
        // No body while there is nothing to list, so its padding leaves no empty band.
        if (status !== 'loading' && !empty) {
          children.push(
            ui.col(
              {
                key: 'side:work:body',
                w: 'full',
                shrink: true,
                minH: 0,
                scrollY: true,
                pt: 4,
                px: 4,
                pb: 8
              },
              [list.render(view, target, { actions: true, scope: 'side:work:list' })]
            )
          );
        }
        return ui.col(
          {
            key: 'side:work',
            role: 'group',
            label: win.t('side.work'),
            w: 'full',
            // Its content's height, giving way to the shelves' heights (see the tab's render in
            // index.ts).
            shrink: true,
            minH: 0,
            pt: TOP,
            px: 8
          },
          children
        );
      });
    }
  };
}
