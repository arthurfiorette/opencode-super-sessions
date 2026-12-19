import type { SessionInfo, SessionMessageInfo } from '@opencode/client';
import { TIMELINE, type TimelineRowKind, timelineGap } from '../../host/gui.js';
import { activityTime } from '../../host/session-info.js';
import { formatAge } from '../../page/age.js';
import { contextUsage } from '../../page/preview-model.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import type { RefsStore } from '../refs-store.js';
import { createWorkList } from '../status/work-list.js';
import { type ChatClause, type ChatRow, type ChatSegment, chatRows } from './chat.js';

// The browser's preview pane beside the list, laid out like the TUI's (src/page/preview.ts and
// src/page/preview-header.ts): the title and age, Context (usage, cost, run state), Work, and the
// latest messages filling the rest of the column. What it loads belongs to the selected session,
// so a slow answer for a row the selection passed never shows.

/** What the preview shows: the selected session, on the server its row came from. */
interface PreviewInput {
  readonly session: SessionInfo | undefined;
  /** The key of the session's server. */
  readonly server: string | undefined;
  readonly running: boolean;
  /** When ages read from, kept to the minute. */
  readonly now: number;
}

/** What {@link createPreview} needs from the rest of the window. */
interface PreviewDeps {
  /** The store the side tab's Work section reads, so the preview shares its entries. */
  readonly refs: RefsStore;
}

/** The preview pane of one showing of the browser; see {@link createPreview}. */
export interface Preview {
  /** Moves whenever what {@link render} draws changed beyond its input. */
  version(): string;
  /** The pane's content for the selected session. */
  render(view: View, input: PreviewInput): UiNode;
  /** Ends what the pane reads. */
  dispose(): void;
}

/**
 * The selection settles this long before the preview loads its messages and Work, as in the TUI:
 * moving through the list quickly would otherwise load every row passed.
 */
const FOLLOW_DELAY = 150;
/**
 * Messages loaded per session. `message.list` cannot leave out tool output, and a long session's
 * newest 30 messages measured up to 1.45 MB; the newest 12 at most 184 KB on the same sessions,
 * which still covers the last turn or two the column has room for.
 */
const PAGE_SIZE = 12;
/** A burst of the session's events settles this long before the messages load again. */
const RELOAD_DELAY = 300;
/** The events of the shown session that load its messages again. */
const RELOADS = [
  'session.text.ended',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.inbox.delivered'
] as const;

/** The settled session: where it is, and its latest messages once they came. */
interface Shown {
  readonly server: string;
  readonly sessionID: string;
  readonly directory: string;
  /** Moves with each load, so an older answer is dropped. */
  load: number;
  page:
    | { status: 'loading' }
    | { status: 'error' }
    | { status: 'ready'; rows: ChatRow[]; messages: SessionMessageInfo[] };
}

/** A session's run state as the Context section names it. */
type RunStatus = 'running' | 'failed' | 'interrupted' | 'idle';

/** Creates the preview pane for one showing of the browser. */
export function createPreview(win: Win, deps: PreviewDeps): Preview {
  const { Sessions, Models, I18n } = win.services;
  const changed = win.ctx.CreateSignal<[]>();
  const work = createWorkList(win, deps.refs);
  /** The selected session the last render drew, which the settle timer waits on. */
  let selected: string | undefined;
  let shown: Shown | undefined;
  let follow: ReturnType<typeof setTimeout> | undefined;
  let reload: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  /** Loads the shown session's latest messages; an answer for an older load is dropped. */
  const load = (target: Shown) => {
    const ticket = ++target.load;
    win
      .client(target.server)
      .message.list({ sessionID: target.sessionID, order: 'desc', limit: PAGE_SIZE })
      .then((answer) => {
        if (disposed || shown !== target || target.load !== ticket) return;
        const messages = [...answer.data].reverse();
        target.page = { status: 'ready', messages, rows: chatRows(messages) };
        changed.Fire();
      })
      .catch(() => {
        if (disposed || shown !== target || target.load !== ticket) return;
        // Messages already on screen stay; only a first load says it failed.
        if (target.page.status === 'loading') target.page = { status: 'error' };
        changed.Fire();
      });
  };

  const offs = RELOADS.map((type) =>
    win.events.on(type, (event) => {
      const target = shown;
      if (target === undefined || event.server !== target.server) return;
      if (event.data.sessionID !== target.sessionID) return;
      if (reload !== undefined) clearTimeout(reload);
      reload = setTimeout(() => {
        reload = undefined;
        if (shown === target) load(target);
      }, RELOAD_DELAY);
    })
  );

  // The app's live copy carries the usage and cost the Context section shows.
  const live = Sessions.Changed.Connect((session) => {
    if (shown !== undefined && session.id === shown.sessionID) changed.Fire();
  });

  /** Follows the selection: drops what the last session loaded, and settles on the new one. */
  const select = (session: SessionInfo | undefined, server: string | undefined) => {
    const id =
      session === undefined || server === undefined ? undefined : `${server}\n${session.id}`;
    if (id === selected) return;
    selected = id;
    if (follow !== undefined) clearTimeout(follow);
    follow = undefined;
    if (shown !== undefined && id !== `${shown.server}\n${shown.sessionID}`) shown = undefined;
    if (session === undefined || server === undefined) return;
    const directory = session.location.directory;
    const sessionID = session.id;
    follow = setTimeout(() => {
      follow = undefined;
      if (disposed || selected !== id) return;
      const target: Shown = { server, sessionID, directory, load: 0, page: { status: 'loading' } };
      shown = target;
      load(target);
      changed.Fire();
    }, FOLLOW_DELAY);
  };

  /**
   * Tokens in the context window and their share of the model's limit: the app's live copy of
   * the session when it holds one, else the loaded messages.
   */
  const usageOf = (session: SessionInfo, server: string, current: Shown | undefined) => {
    const live = Sessions.Get(session.id, server);
    const limit = (provider: string | undefined, model: string | undefined) =>
      provider === undefined || model === undefined
        ? undefined
        : Models.Get(provider, model).contextLimit;
    if (live?.usage !== undefined) {
      const { input, output, reasoning, cacheRead, cacheWrite } = live.usage;
      const tokens = input + output + reasoning + cacheRead + cacheWrite;
      if (tokens > 0) {
        const context = limit(live.usageProviderId, live.usageModelId);
        return { tokens, percent: context ? Math.round((tokens / context) * 100) : undefined };
      }
    }
    if (current?.page.status !== 'ready') return undefined;
    const models = current.page.messages.flatMap((message) =>
      message.type === 'assistant'
        ? [
            {
              providerID: message.model.providerID,
              id: message.model.id,
              limit: { context: limit(message.model.providerID, message.model.id) ?? 0 }
            }
          ]
        : []
    );
    return contextUsage(current.page.messages, models, session.revert?.messageID);
  };

  /** A section's title, as the sidebar's section headers: 12 points, medium and faint. */
  const heading = (key: string, text: string) =>
    ui.text(text, { key, size: 12, weight: 500, color: 'text-faint', noWrap: true });

  /** A note in place of the messages. */
  const note = (key: string, text: string, color: 'text-muted' | 'status-danger' = 'text-muted') =>
    ui.text(text, { key, size: 13, color, wrap: true });

  /**
   * The latest messages as the session's timeline draws them, newest at the bottom, with the
   * timeline's Working line under them while the session runs.
   */
  const messages = (current: Shown | undefined, running: boolean): UiNode => {
    if (current === undefined || current.page.status === 'loading') {
      return note('preview:note', win.t('browser.preview.loading'));
    }
    if (current.page.status === 'error') {
      return note('preview:note', win.t('browser.preview.messagesFailed'), 'status-danger');
    }
    const rows = current.page.rows;
    if (rows.length === 0 && !running) {
      return note('preview:note', win.t('browser.preview.noMessages'));
    }
    const drawn: UiNode[] = [];
    let above: TimelineRowKind | undefined;
    const push = (kind: TimelineRowKind, node: UiNode) => {
      drawn.push(
        above === undefined
          ? node
          : ui.col({ key: `gap:${drawn.length}`, w: 'full', mt: timelineGap(above, kind) }, [node])
      );
      above = kind;
    };
    for (const row of rows) {
      push(row.kind === 'user' ? 'prompt' : row.kind === 'text' ? 'reply' : 'label', chatRow(row));
    }
    if (running) {
      push(
        'label',
        labelRow('preview:chat:working', [
          ui.shimmer(win.t('browser.chat.working'), { key: 'text', ...labelText('text-muted') })
        ])
      );
    }
    return ui.col(
      {
        key: `preview:chat:${current.sessionID}`,
        role: 'list',
        label: win.t('browser.preview.messages'),
        w: 'full',
        grow: 1,
        minH: 0,
        scrollY: true,
        stickBottom: true
      },
      [
        // Pushes a short transcript to the bottom, under its newest message, as the old one sat.
        ui.spacer({ key: 'preview:chat:top' }),
        ...drawn
      ]
    );
  };

  /** A label line's text: the timeline's 13-point UI face. */
  const labelText = (color: Color) => ({
    size: TIMELINE.label.size,
    lineHeight: TIMELINE.label.lineHeight,
    weight: TIMELINE.label.weight,
    tracking: TIMELINE.label.tracking,
    color,
    noWrap: true
  });

  /** A label line in the timeline's 28-point row, clipped where it runs past the column. */
  const labelRow = (key: string, children: UiNode[]) =>
    ui.row(
      {
        key,
        w: 'full',
        h: TIMELINE.labelRow,
        gap: TIMELINE.labelGap,
        align: 'center',
        clip: true
      },
      children
    );

  /** A clause as the app words it: a count with its noun, or a name. */
  const clauseText = (clause: ChatClause) =>
    clause.kind === 'name'
      ? clause.text
      : win.t(`browser.chat.count.${clause.word}`, { count: clause.count });

  /**
   * A summary line: each segment's verb in the muted ink, its counts and names in the body ink,
   * segments apart by a muted `·`.
   */
  const summaryLine = (key: string, segments: readonly ChatSegment[]) =>
    labelRow(
      key,
      segments.flatMap((segment, index) => [
        ...(index === 0 ? [] : [ui.text('·', { key: `dot:${index}`, ...labelText('text-muted') })]),
        ui.text(win.t(`browser.chat.verb.${segment.verb}`), {
          key: `verb:${index}`,
          ...labelText('text-muted')
        }),
        ui.text(segment.clauses.map(clauseText).join(', '), {
          key: `clauses:${index}`,
          ...labelText('text-chrome'),
          shrink: true,
          minW: 0,
          truncate: true
        })
      ])
    );

  /** A duration as the timeline writes one: "3s", "1m 5s", "1h 2m". */
  const elapsed = (seconds: number) =>
    seconds < 60
      ? win.t('browser.chat.seconds', { seconds })
      : seconds < 3600
        ? win.t('browser.chat.minutesSeconds', {
            minutes: Math.floor(seconds / 60),
            seconds: seconds % 60
          })
        : win.t('browser.chat.hoursMinutes', {
            hours: Math.floor(seconds / 3600),
            minutes: Math.floor(seconds / 60) % 60
          });

  /** One row of the transcript, drawn as the session's timeline draws it. */
  const chatRow = (row: ChatRow): UiNode => {
    switch (row.kind) {
      case 'user':
        // The prompt's bubble at the right, at most the timeline's share of the column.
        return ui.row({ key: row.key, w: 'full', justify: 'end' }, [
          ui.box({ key: 'lane', w: `${Math.round((1 - TIMELINE.bubble.share) * 100)}%` }),
          ui.row({ key: 'end', grow: 1, minW: 0, justify: 'end' }, [
            ui.col(
              {
                key: 'bubble',
                shrink: true,
                minW: 0,
                maxW: TIMELINE.bubble.maxW,
                px: TIMELINE.bubble.px,
                py: TIMELINE.bubble.py,
                radius: TIMELINE.bubble.radius,
                fill: 'surface-2'
              },
              [
                ui.text(row.text, {
                  key: 'text',
                  ...TIMELINE.prompt,
                  color: 'text-chrome',
                  wrap: true,
                  selectable: true
                })
              ]
            )
          ])
        ]);
      case 'text':
        return ui.markdown({
          key: row.key,
          w: 'full',
          source: row.text,
          size: TIMELINE.body.size,
          lineHeight: TIMELINE.body.lineHeight,
          selectable: true
        });
      case 'activity':
        return summaryLine(row.key, row.segments);
      case 'thought': {
        // The heading, and the time only once it reached 10 seconds (style/outline.rs:28-88).
        const took =
          row.seconds !== undefined && row.seconds >= 10 ? elapsed(row.seconds) : undefined;
        const children = [
          ui.text(win.t('browser.chat.thought'), { key: 'word', ...labelText('text-muted') })
        ];
        if (row.heading !== undefined) {
          children.push(
            ui.text(row.heading, {
              key: 'heading',
              ...labelText('text-muted'),
              shrink: true,
              minW: 0,
              truncate: true
            })
          );
        }
        if (took !== undefined) {
          // Faint after a heading, muted in its place.
          children.push(
            ui.text(row.heading === undefined ? took : `· ${took}`, {
              key: 'took',
              ...labelText(row.heading === undefined ? 'text-muted' : 'text-faint'),
              tabular: true
            })
          );
        }
        return labelRow(row.key, children);
      }
      case 'agent':
        return labelRow(row.key, [
          ui.text(win.t('browser.chat.agent', { name: row.agent }), {
            key: 'agent',
            ...labelText('text-muted')
          }),
          ui.text(row.title, {
            key: 'title',
            ...labelText('text-chrome'),
            shrink: true,
            minW: 0,
            truncate: true
          })
        ]);
      case 'error':
        return ui.row({ key: row.key, w: 'full', gap: 8, align: 'start', py: 6 }, [
          ui.icon('outline-hexagonal-warning', { key: 'icon', size: 16, color: 'status-danger' }),
          ui.text(row.text, {
            key: 'text',
            ...labelText('text-chrome'),
            noWrap: false,
            wrap: true,
            shrink: true,
            minW: 0,
            selectable: true
          })
        ]);
      case 'compaction':
        return ui.row({ key: row.key, w: 'full', gap: 12, align: 'center', h: TIMELINE.labelRow }, [
          ui.divider({ key: 'before', grow: 1 }),
          ui.text(win.t(`browser.chat.compaction.${row.status}`), {
            key: 'label',
            ...labelText('text-faint')
          }),
          ui.divider({ key: 'after', grow: 1 })
        ]);
    }
  };

  return {
    version: () => `${changed.Version()}:${work.version()}`,
    render(view, input) {
      const { session, server } = input;
      select(session, server);
      if (session === undefined || server === undefined) {
        return ui.col({ key: 'preview', w: 'full', h: 'full', center: true }, [
          ui.text(win.t('browser.preview.empty'), { size: 13, color: 'text-muted' })
        ]);
      }
      const current =
        shown?.server === server && shown.sessionID === session.id ? shown : undefined;
      const usage = usageOf(session, server, current);
      const cost = Sessions.Get(session.id, server)?.cost || (session.cost ?? 0);
      const outcome = session.outcome;
      const status: RunStatus = input.running
        ? 'running'
        : outcome === 'failed' || outcome === 'interrupted'
          ? outcome
          : 'idle';
      const items: string[] = [];
      if (usage !== undefined) {
        items.push(win.t('browser.preview.tokens', { count: I18n.Number(usage.tokens) }));
        if (usage.percent !== undefined) {
          items.push(win.t('browser.preview.used', { percent: usage.percent }));
        }
      }
      if (cost > 0) {
        items.push(
          win.t('browser.preview.spent', { cost: I18n.Number(cost, { style: 'currency' }) })
        );
      }
      const statusColor =
        status === 'running'
          ? 'status-warning'
          : status === 'failed'
            ? 'status-danger'
            : 'text-muted';
      /** One item of the context line: the Settings rows' 13-point muted description. */
      const item = (key: string, text: string, color: Color = 'text-muted') =>
        ui.text(text, { key, size: 13, weight: 440, color, tabular: true, noWrap: true });
      return ui.col({ key: 'preview', w: 'full', h: 'full', gap: 16, py: 4, minH: 0 }, [
        ui.row({ key: 'preview:head', w: 'full', gap: 8, align: 'start' }, [
          ui.text(session.title || win.t('browser.untitled'), {
            key: 'preview:title',
            size: 13,
            weight: 530,
            tracking: -0.04,
            color: 'text-chrome',
            wrap: true,
            grow: 1,
            shrink: true,
            selectable: true
          }),
          // The TUI's short age, as the old preview wrote it.
          ui.text(formatAge(input.now - activityTime(session)), {
            key: 'preview:age',
            size: 13,
            color: 'text-strong',
            tabular: true,
            noWrap: true,
            help: win.services.I18n.Date(activityTime(session), 'monthDayYearTime')
          })
        ]),
        ui.col({ key: 'preview:context', w: 'full', gap: 6 }, [
          heading('preview:context:title', win.t('browser.preview.context')),
          ui.row(
            { key: 'preview:context:items', w: 'full', gap: 12, wrap: true, align: 'center' },
            [
              ...items.map((text, index) => item(`item:${index}`, text)),
              item('status', win.t(`browser.preview.status.${status}`), statusColor)
            ]
          )
        ]),
        ui.col({ key: 'preview:work', w: 'full', gap: 6, maxH: 280, shrink: true, minH: 0 }, [
          heading('preview:work:title', win.t('browser.preview.work')),
          current === undefined
            ? ui.loader({ key: 'preview:work:loading', size: 16 })
            : ui.col(
                { key: 'preview:work:list', w: 'full', scrollY: true, shrink: true, minH: 0 },
                [
                  work.render(
                    view,
                    { server, sessionID: session.id, directory: current.directory },
                    { actions: true, scope: 'preview:work' }
                  )
                ]
              )
        ]),
        // The transcript under a hairline instead of a heading, as the old preview drew it. A wide
        // code block scrolls in its own box; the column clips what still runs over.
        ui.frame(
          {
            key: 'preview:messages',
            role: 'region',
            label: win.t('browser.preview.messages'),
            w: 'full',
            grow: 1,
            minH: 0,
            pt: 8,
            borderSides: [1, 0, 0, 0],
            border: 'border-base',
            clip: true
          },
          [messages(current, input.running)]
        )
      ]);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      shown = undefined;
      if (follow !== undefined) clearTimeout(follow);
      if (reload !== undefined) clearTimeout(reload);
      for (const off of offs) off();
      live.Disconnect();
    }
  };
}
