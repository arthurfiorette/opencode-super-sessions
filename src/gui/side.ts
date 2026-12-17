import type { HeaderSide } from './header.js';
import type { RefsStore, Target } from './refs.js';
import { type SessionsModel, sessionKey, sessionRow } from './sessions.js';
import { type WorkDeps, workSection, workVersion } from './work.js';

const ui = require('@opencode/ui');

// The Super Sessions side tab: the routed session's work, then the window's pins and the
// sessions that need the user on every connected server.

/** The panel's id. */
export const SIDE = 'sessions';

/** The side region's width for the tab until the user drags it, in points. */
const WIDTH = 360;

/** The sections' collapsed state, kept for the app. */
interface SidePrefs {
  readonly pinnedCollapsed?: boolean;
  readonly workingCollapsed?: boolean;
}

/** Adds the side tab, and returns what the session header uses. */
export function addSide(
  ctx: WindowContext,
  deps: WorkDeps & {
    readonly refs: RefsStore;
    readonly sessions: SessionsModel;
    readonly target: (sessionId: string, directory: string) => Target;
  }
): HeaderSide {
  const I18n = ctx.GetService('I18n');
  const Layout = ctx.GetService('Layout');
  const Sessions = ctx.GetService('Sessions');
  const System = ctx.GetService('System');
  const prefs = ctx.GetService('Store').Value<SidePrefs>('side', {});
  // The rows' ages move by the minute.
  const minute = ctx.CreateSignal();
  const tick = () => {
    minute.Fire();
    task.delay(60, tick);
  };
  task.delay(60, tick);

  /** A collapsible section's header: its label and count, a click folds it. */
  const sectionHead = (key: 'pinned' | 'working', count: number, collapsed: boolean) =>
    ui.row(
      {
        key: `${key}-head`,
        w: 'full',
        h: 24,
        gap: 4,
        align: 'center',
        px: 8,
        radius: 4,
        hover: 'surface-hover',
        role: 'button',
        label: I18n.T(`side.${key}`),
        onPress: () => {
          const current = prefs.Get();
          prefs.Set(
            key === 'pinned'
              ? { ...current, pinnedCollapsed: !collapsed }
              : { ...current, workingCollapsed: !collapsed }
          );
        }
      },
      [
        ui.text(I18n.T(`side.${key}`), { size: 13, weight: 'medium', color: 'text-muted' }),
        ...(count > 0
          ? [ui.text(`${count}`, { size: 12, color: 'text-faint', tabular: true })]
          : []),
        ui.icon(collapsed ? 'chevron-right' : 'chevron-down', { size: 12, color: 'icon-weak' })
      ]
    );

  ctx.AddPanel({
    id: SIDE,
    title: I18n.T('side.title'),
    description: I18n.T('side.description'),
    icon: 'git-pull-request',
    order: 20,
    width: WIDTH,
    first: true,
    fallback: true,
    mobile: { title: I18n.T('side.title'), order: 50, kind: 'menu', icon: 'git-pull-request' },
    render: (view, props) => {
      const target =
        props.sessionId === '' ? undefined : deps.target(props.sessionId, props.directory);
      const state = deps.refs.read(target);
      const routed = Sessions.Routed();
      const routedKey = routed ? sessionKey(routed.serverId, routed.id) : undefined;
      const version = [
        props.sessionId,
        deps.refs.version(),
        workVersion(deps),
        deps.sessions.version(),
        prefs.Version(),
        minute.Version(),
        routedKey
      ].join(':');
      return view.Memo('side', version, () => {
        const now = System.Now();
        const { pinnedCollapsed = false, workingCollapsed = false } = prefs.Get();
        const children: UiNode[] = [];
        if (target === undefined) {
          children.push(
            ui.text(I18n.T('refs.none'), { key: 'none', size: 12, color: 'text-weak', px: 8 })
          );
        } else {
          children.push(workSection(I18n, deps, target, state));
        }
        const pinned = deps.sessions.pinned();
        if (pinned.length > 0) {
          children.push(ui.divider({ key: 'pinned-rule' }));
          children.push(sectionHead('pinned', pinned.length, pinnedCollapsed));
          if (!pinnedCollapsed) {
            children.push(
              ui.col(
                { key: 'pinned', w: 'full', gap: 2 },
                pinned.map((entry) => sessionRow(I18n, deps.sessions, entry, now, routedKey))
              )
            );
          }
        }
        const working = deps.sessions.working();
        children.push(ui.divider({ key: 'working-rule' }));
        children.push(sectionHead('working', working.length, workingCollapsed));
        if (!workingCollapsed) {
          children.push(
            working.length === 0
              ? ui.text(I18n.T('side.working.none'), {
                  key: 'working-none',
                  size: 12,
                  color: 'text-weak',
                  px: 8,
                  py: 4
                })
              : ui.col(
                  { key: 'working', w: 'full', gap: 2 },
                  working.map((entry) => sessionRow(I18n, deps.sessions, entry, now, routedKey))
                )
          );
        }
        return ui.col(
          { w: 'full', h: 'full', gap: 8, pad: 8, scrollY: true, fill: 'bg-base' },
          children
        );
      });
    }
  });

  return {
    shown: (sessionId) => Layout.PanelState(SIDE, sessionId) === 'visible',
    toggle: () => Layout.TogglePanel(SIDE)
  };
}
