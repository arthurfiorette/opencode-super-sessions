import { refKey } from '../../refs/keys.js';
import type { Ref } from '../../refs/ref.js';
import { rowRefs } from '../../refs/summary.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { refLine } from '../ref-view.js';
import type { RefsState } from '../refs-store.js';

// The session's pull requests and issues in its title row, as a session row in the TUI browser
// draws them.

/** The height of the rule between two refs, the refs' text size. */
const RULE = 12;

/** The states of a pull request that is over. One not fetched yet counts as open. */
const LANDED: ReadonlySet<string> = new Set(['merged', 'closed']);

/** What {@link headerStatus} draws. */
interface HeaderStatusInput {
  /** The header's session, whose browser pane a Shift click opens a ref in. */
  readonly sessionID: string;
  /** The session's refs as the store holds them. */
  readonly state: RefsState | undefined;
  /** The title needs the room: only the first ref's glyph and number, and `+N` for the rest. */
  readonly compact: boolean;
  /** The session's Super Sessions side tab is on screen. */
  readonly workShown: boolean;
  /** Shows the side tab, which always lists the session's work, or hides it while it shows. */
  readonly toggleWork: () => void;
}

/**
 * Up to three open pull requests with their stack place, review and CI badges, then the tracked
 * issues, then `+N` for the others and the mentions (`rowRefs`), which shows or hides the side
 * tab, whose Work section lists them all. Each ref opens its page. Nothing while the refs
 * load, when the session tracks nothing, or when its server runs no server half of this plugin.
 */
export function headerStatus(win: Win, view: View, input: HeaderStatusInput): UiNode | null {
  const current = input.state;
  if (current?.status !== 'ready' || current.view === undefined) return null;
  const row = rowRefs(current.view);
  // The ref the compact form keeps: the first pull request, else the first issue.
  const first = row.prs[0] ?? row.issues[0];
  if (first === undefined) return null;
  const states = current.view.states;
  /** A ref's live state, if the server knows it. */
  const stateOf = (ref: Ref) => states[refKey(ref)];
  const line = { sessionID: input.sessionID, titled: false, scope: 'header' } as const;
  // The header is for what still needs the user: a merged or closed pull request has no status
  // to watch, so it counts in `+N` once another one is open. With none open the first one
  // stays, so a session whose work all landed still says so.
  const open = row.prs.filter((pr) => !LANDED.has(stateOf(pr)?.status ?? ''));
  const prs = open.length > 0 ? open : row.prs.slice(0, 1);
  const drawn = input.compact ? 1 : prs.length + row.issues.length;
  // What `+N` counts: everything the current form leaves out.
  const more = row.prs.length + row.issues.length + row.extra - drawn;
  const lines: UiNode[] = input.compact
    ? [refLine(win, view, first, stateOf(first), { ...line, badged: false, stacked: false })]
    : [
        ...prs.map((pr) => refLine(win, view, pr, stateOf(pr), { ...line, counts: false })),
        ...row.issues.map((issue) =>
          refLine(win, view, issue, stateOf(issue), { ...line, badged: false })
        )
      ];
  // A rule between two refs: a ref's badges end in glyphs and counts that would otherwise read
  // as the start of the next ref.
  const children: UiNode[] = lines.flatMap((node, index) =>
    index === 0
      ? [node]
      : [
          ui.divider({
            key: `header:rule:${index}`,
            vertical: true,
            h: RULE,
            color: 'border-base'
          }),
          node
        ]
  );
  if (more > 0) {
    // What `+N` does, as its tooltip and accessible name say. The name alone carries the state:
    // `selected` would also draw a fill, and `+N` reads as plain text until the pointer is on it.
    const label = win.t(input.workShown ? 'header.hideWork' : 'header.showWork', { count: more });
    children.push(
      ui.row(
        {
          key: 'header:more',
          role: 'button',
          label,
          help: label,
          px: 4,
          radius: 4,
          align: 'center',
          hover: 'surface-hover',
          press: 'surface-press',
          cursor: 'pointer',
          hoverGroup: true,
          onPress: view.Handler(input.toggleWork)
        },
        [
          ui.text(`+${more}`, {
            size: 12,
            color: 'text-muted',
            // The old GUI's hover color, `--v2-text-text-base`: `text-base` is a grey at v2.6.4.
            hoverGroupColor: 'text-chrome',
            tabular: true,
            noWrap: true
          })
        ]
      )
    );
  }
  return ui.row({ key: 'header', gap: 8, align: 'center', shrink: true }, children);
}
