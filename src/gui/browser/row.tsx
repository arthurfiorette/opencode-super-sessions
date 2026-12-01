import type { SessionInfo } from '@opencode/client';
import { usePlugin } from '@opencode/plugin/gui';
import { createMemo, For, type JSX, Match, Show, Switch } from 'solid-js';
import { activitySpinner, type ProjectLook, relativeTime } from '../../host/gui.js';
import { activityTime, isUnread } from '../../host/session-info.js';
import { doneTime, type PullRow } from '../../page/state.js';
import { type Ref, refKey } from '../../refs/ref.js';
import { rowRefs, type ShownLink, workLinks } from '../../refs/summary.js';
import type { SessionRefView } from '../../rpc.js';
import { Octicon } from '../octicons.js';
import { ProjectAvatar } from '../project-avatar.js';
import { RefLine, WorkLinkLine } from '../ref-view.js';

// The browser's rows: a session with its pull request, issue and link lines, and a pull request
// of the Pull requests view. The preview's Work list is the side tab's (src/gui/status).

/**
 * Formats a time as the app's session search does (`relativeTime` in src/host/gui.ts), in the
 * user's interface language. Call it under a component.
 */
export function useAge() {
  const ctx = usePlugin();
  const copy = {
    justNow: ctx.t('time.justNow'),
    minutes: (count: number) => ctx.t('time.minutes', { count }),
    hours: (count: number) => ctx.t('time.hours', { count }),
    days: (count: number) => ctx.t('time.days', { count })
  };
  return (then: number, now: number) => relativeTime(then, now, copy, ctx.locale.locale());
}

/**
 * Issue and link lines a row lists before the rest fold into `+N more`, as the TUI's rows do
 * (`ISSUE_LINES` in src/page/row.ts, which loads OpenTUI and so stays out of the bundle).
 */
const ISSUE_LINES = 5;

/** A line under a session's title after its pull requests: an issue or a work link. */
type ItemLine = { kind: 'ref'; ref: Ref } | { kind: 'link'; link: ShownLink };

/**
 * What a row draws under its title, by the TUI's rule (`rowDetails` in src/page/row.ts): the
 * shown pull requests, then issues and work links one per line up to {@link ISSUE_LINES}. The
 * `+N` of refs the row leaves out ends the first pull request line, or the first issue line when
 * there is none.
 */
export function rowLines(view: SessionRefView) {
  const summary = rowRefs(view);
  const items: ItemLine[] = [
    ...summary.issues.map((ref): ItemLine => ({ kind: 'ref', ref })),
    ...workLinks(view).map((link): ItemLine => ({ kind: 'link', link }))
  ];
  const shown = items.slice(0, ISSUE_LINES);
  return {
    prs: summary.prs,
    items: shown,
    extra: summary.extra,
    hidden: items.length - shown.length,
    empty: summary.prs.length === 0 && shown.length === 0
  };
}

/** Props of {@link RowStatus}. */
export interface RowStatusProps {
  readonly running: boolean;
  readonly waiting: 'permission' | 'question' | undefined;
  readonly unread: boolean;
}

/**
 * The status at a row's end, as the app's sidebar draws it beside a session
 * (packages/app/src/shell/titlebar/project-session-row.tsx:171-187 at v2.4.2): its dot while the
 * session waits on the user, which also hides the spinner, else the 14px activity ring while it
 * runs, else the dot while it is unread, else nothing. The tooltip says which.
 */
export function RowStatus(props: RowStatusProps) {
  const ctx = usePlugin();
  return (
    <span class="ss-row-status">
      <Switch>
        <Match when={props.waiting}>
          {(waiting) => (
            <span
              class="ss-row-dot"
              data-marker="waiting"
              role="img"
              aria-label={ctx.t(`browser.waiting.${waiting()}`)}
              title={ctx.t(`browser.waiting.${waiting()}`)}
            />
          )}
        </Match>
        <Match when={props.running}>
          <span
            class="ss-row-running"
            data-marker="running"
            role="img"
            aria-label={ctx.t('browser.running')}
            title={ctx.t('browser.running')}
          >
            <span {...activitySpinner(14)} />
          </span>
        </Match>
        <Match when={props.unread}>
          <span
            class="ss-row-dot"
            data-marker="unread"
            role="img"
            aria-label={ctx.t('browser.unread')}
            title={ctx.t('browser.unread')}
          />
        </Match>
      </Switch>
    </span>
  );
}

/** The muted `+N` after a line. */
function Extra(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class="ss-row-extra">{`+${props.count}`}</span>
    </Show>
  );
}

/** Props of {@link SessionRow}. */
export interface SessionRowProps {
  readonly session: SessionInfo;
  readonly view: SessionRefView | undefined;
  readonly selected: boolean;
  readonly running: boolean;
  /** What the session waits on the user for, if anything. */
  readonly waiting: 'permission' | 'question' | undefined;
  readonly now: number;
  /**
   * The time the age counts from: the latest activity, or in the Archived and Done views the
   * time the session was archived or became Done, which those views sort by.
   */
  readonly ageFrom: 'activity' | 'archived' | 'done';
  /** The session is pinned: a small filled pin before the age. */
  readonly pinned: boolean;
  /** The pin's slot, 1 to 9, which the Pinned group shows after the pin; else undefined. */
  readonly slot?: number | undefined;
  /** The row's hover buttons. */
  readonly actions: JSX.Element;
  /** The session's project avatar, before the title as the app's session search draws it. */
  readonly project: ProjectLook;
  /**
   * The faint text after the title: the project in a list of every project, then the machine of
   * a session on another server (`PALETTE_ROW` in src/host/gui.ts). Undefined for none.
   */
  readonly description?: string | undefined;
  /** A click on the row, outside its buttons and armed links. */
  readonly onOpen: (event: MouseEvent) => void;
  /** The pointer entered the row. */
  readonly onEnter: () => void;
  /** The pointer left the row. */
  readonly onLeave: () => void;
  readonly ref: (element: HTMLElement) => void;
}

/**
 * Whether a pointer event started on a control of its own, which the row leaves alone: a button,
 * or a link with a page. A row's detail line has none until the pointer rests on it
 * (`ExternalLink` in src/gui/ref-view.tsx), so a click on it is the row's.
 */
export function onControl(event: MouseEvent): boolean {
  return event.target instanceof Element && event.target.closest('a[href], button') !== null;
}

/**
 * The detail lines under a session's title, by the TUI's rule ({@link rowLines}): pull requests,
 * then issues and links, with the `+N` of the refs left out. `limit` caps the lines, the rest
 * folding into one more `+N`. Nothing when the session tracks nothing. The lines are part of the
 * row's click until the pointer rests on one (`dwell` of `ExternalLink` in src/gui/ref-view.tsx).
 */
export function RowLines(props: { view: SessionRefView | undefined; limit?: number }) {
  const ctx = usePlugin();
  const view = createMemo(() => props.view);
  const lines = createMemo(() => {
    const current = view();
    if (current === undefined) return undefined;
    const all = rowLines(current);
    const limit = props.limit;
    if (limit === undefined || all.prs.length + all.items.length <= limit) return all;
    const prs = all.prs.slice(0, limit);
    const items = all.items.slice(0, limit - prs.length);
    const cut = all.prs.length - prs.length + (all.items.length - items.length);
    return { ...all, prs, items, hidden: all.hidden + cut };
  });
  return (
    <Show when={lines()?.empty === false ? lines() : undefined}>
      {(shown) => (
        <div class="ss-row-lines">
          <For each={shown().prs}>
            {(ref, index) => (
              <div class="ss-row-line">
                <RefLine item={ref} state={view()?.states[refKey(ref)]} dwell />
                <Show when={index() === 0}>
                  <Extra count={shown().extra} />
                </Show>
              </div>
            )}
          </For>
          <For each={shown().items}>
            {(item, index) => (
              <div class="ss-row-line">
                {item.kind === 'ref' ? (
                  <RefLine item={item.ref} state={view()?.states[refKey(item.ref)]} dwell />
                ) : (
                  <WorkLinkLine link={item.link} dwell />
                )}
                <Show when={index() === 0 && shown().prs.length === 0}>
                  <Extra count={shown().extra} />
                </Show>
              </div>
            )}
          </For>
          <Show when={shown().hidden > 0}>
            <div class="ss-row-line ss-row-extra">
              {props.limit === undefined
                ? ctx.t('browser.more', { count: shown().hidden })
                : `+${shown().hidden}`}
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}

/**
 * One session as the app's session search lists it (`PALETTE_ROW` in src/host/gui.ts): the
 * project avatar, the title and its faint description, the age at the end, or the activity ring
 * while it runs, and the dot while it waits or is unread. Under it the lines of
 * {@link RowLines}. A click opens the session and resting the pointer on the row selects it; a
 * click on a detail line is the row's until the pointer rested on the line.
 */
export function SessionRow(props: SessionRowProps) {
  const ctx = usePlugin();
  const age = useAge();
  const time = () => {
    if (props.ageFrom === 'done') return doneTime(props.session, props.view);
    const archived = props.ageFrom === 'archived' ? props.session.time.archived : undefined;
    return archived ?? activityTime(props.session);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list's keys are the browser's, on its root.
    <div
      ref={props.ref}
      class="ss-row"
      classList={{ 'ss-row-selected': props.selected }}
      role="option"
      tabIndex={-1}
      aria-selected={props.selected}
      data-session={props.session.id}
      onClick={(event) => {
        if (!onControl(event)) props.onOpen(event);
      }}
      onPointerEnter={() => props.onEnter()}
      onPointerLeave={() => props.onLeave()}
    >
      <div class="ss-row-head">
        <span class="ss-row-project" title={props.project.name}>
          <ProjectAvatar look={props.project} />
        </span>
        <span class="ss-row-text">
          <span class="ss-row-title">{props.session.title || ctx.t('browser.untitled')}</span>
          <Show when={props.description}>
            {(description) => <span class="ss-row-description">{description()}</span>}
          </Show>
        </span>
        <span class="ss-row-actions">{props.actions}</span>
        <Show when={props.pinned}>
          <span
            class="ss-row-pin"
            data-marker="pinned"
            role="img"
            aria-label={ctx.t('browser.pinned')}
            title={ctx.t('browser.pinned')}
          >
            <Octicon name="pin-fill" size={12} />
            <Show when={props.slot !== undefined && props.slot <= 9 ? props.slot : undefined}>
              {(slot) => <span class="ss-row-slot">{slot()}</span>}
            </Show>
          </span>
        </Show>
        <Show
          when={props.running && props.waiting === undefined}
          fallback={<span class="ss-row-meta">{age(time(), props.now)}</span>}
        >
          <span
            class="ss-row-meta ss-row-running"
            data-marker="running"
            role="img"
            aria-label={ctx.t('browser.running')}
            title={ctx.t('browser.running')}
          >
            <span {...activitySpinner(14)} />
          </span>
        </Show>
        <RowStatus running={false} waiting={props.waiting} unread={isUnread(props.session)} />
      </div>
      <RowLines view={props.view} />
    </div>
  );
}

/** Props of {@link PullItem}. */
export interface PullItemProps {
  readonly pull: PullRow;
  readonly selected: boolean;
  /** A click on the row, outside an armed link. */
  readonly onOpen: (event: MouseEvent) => void;
  /** The pointer entered the row. */
  readonly onEnter: () => void;
  /** The pointer left the row. */
  readonly onLeave: () => void;
  readonly ref: (element: HTMLElement) => void;
}

/**
 * A pull request of the Pull requests view in one line, as in the TUI (`pullLine` in
 * src/page/row.ts): its state, number, badges and title, and the number of
 * sessions that worked on it. The preview shows its newest session, which a click opens; the
 * pull request's own page opens from the line once the pointer rested on it.
 */
export function PullItem(props: PullItemProps) {
  const ctx = usePlugin();
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list's keys are the browser's, on its root.
    <div
      ref={props.ref}
      class="ss-row"
      classList={{ 'ss-row-selected': props.selected }}
      role="option"
      tabIndex={-1}
      aria-selected={props.selected}
      data-pull={props.pull.key}
      onClick={(event) => {
        if (!onControl(event)) props.onOpen(event);
      }}
      onPointerEnter={() => props.onEnter()}
      onPointerLeave={() => props.onLeave()}
    >
      <div class="ss-row-head">
        <span class="ss-row-pull">
          <RefLine item={props.pull.ref} state={props.pull.state} dwell />
        </span>
        <span class="ss-row-meta">
          {ctx.plural('browser.sessions', props.pull.sessions.length)}
        </span>
      </div>
    </div>
  );
}
