import { refKey } from '../refs/keys.js';
import { rowRefs } from '../refs/summary.js';
import type { Look } from './look.js';
import type { RefsStore, Target } from './refs.js';

const ui = require('@opencode/ui');

// The session's pull requests and issues at the end of its title row, as a session row in the
// TUI browser draws them: up to three tracked pull requests with their stack place, review and
// CI badges (unresolved review threads among them), then the tracked issues, then `+N` for the
// others and the mentions, which shows or hides the side tab, whose Work section lists them all.

/** What the header needs from the side tab. */
export interface HeaderSide {
  /** Whether the side tab shows in the session. */
  shown(sessionId: string): boolean;
  /** Shows the side tab, or hides it while it shows. */
  toggle(): void;
}

/** Adds the `session.header` slot. */
export function addHeader(
  ctx: WindowContext,
  deps: {
    readonly refs: RefsStore;
    readonly look: Look;
    readonly side: HeaderSide;
    /** Where a session's refs are asked, the same for every surface so they share one fetch. */
    readonly target: (sessionId: string, directory: string) => Target;
  }
): void {
  const I18n = ctx.GetService('I18n');
  ctx.AddSlot({
    id: 'header',
    at: 'session.header',
    render: (view, props) => {
      // A hidden timeline stays mounted; it asks once it shows.
      if (!props.active || props.sessionId === undefined || props.directory === undefined) {
        return null;
      }
      const target = deps.target(props.sessionId, props.directory);
      const state = deps.refs.read(target);
      const shown = deps.side.shown(props.sessionId);
      const compact = props.compact === true;
      const version = `${props.sessionId}:${deps.refs.version()}:${compact}:${shown}:${deps.look.version()}`;
      return view.Memo('header', version, () => {
        if (state?.status !== 'ready' || state.view === undefined) return null;
        const current = state.view;
        const row = rowRefs(current);
        const first = row.prs[0] ?? row.issues[0];
        if (first === undefined) return null;
        const stateOf = (ref: typeof first) => current.states[refKey(ref)];
        const children: UiNode[] = compact
          ? [
              deps.look.refLine('header', first, stateOf(first), {
                titled: false,
                badged: false,
                stacked: false
              })
            ]
          : [
              ...row.prs.map((pr) =>
                deps.look.refLine('header', pr, stateOf(pr), { titled: false, counts: false })
              ),
              ...row.issues.map((issue) =>
                deps.look.refLine('header', issue, stateOf(issue), {
                  titled: false,
                  badged: false
                })
              )
            ];
        const drawn = compact ? 1 : row.prs.length + row.issues.length;
        const more = row.prs.length + row.issues.length + row.extra - drawn;
        if (more > 0) {
          const label = I18n.T(shown ? 'header.hideWork' : 'header.showWork', { count: more });
          children.push(
            ui.row(
              {
                key: 'more',
                px: 4,
                radius: 4,
                hover: 'surface-hover',
                press: 'surface-press',
                role: 'button',
                label,
                help: label,
                selected: shown,
                onPress: () => deps.side.toggle()
              },
              [ui.text(`+${more}`, { size: 12, color: 'text-weak', tabular: true, noWrap: true })]
            )
          );
        }
        return ui.row({ gap: 6, align: 'center', shrink: true }, children);
      });
    }
  });
}
