import type { SessionInfo, SessionMessageInfo } from '@opencode/client';
import { activityTime } from '../../host/session-info.js';
import { formatAge } from '../../page/age.js';
import { type ChatLine, chatLines, contextUsage } from '../../page/preview-model.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import type { RefsStore } from '../refs-store.js';
import { createWorkList } from '../status/work-list.js';

// The browser's preview pane beside the list, laid out like the TUI's (src/page/preview.ts and
// src/page/preview-header.ts): the title and age, Context (usage, cost, run state), Work, and the
// latest messages filling the rest of the column. What it loads belongs to the selected session,
// so a slow answer for a row the selection passed never shows.

/** What the preview shows: the selected session, on the server its row came from. */
export interface PreviewInput {
  readonly session: SessionInfo | undefined;
  /** The key of the session's server. */
  readonly server: string | undefined;
  readonly running: boolean;
  /** When ages read from, kept to the minute. */
  readonly now: number;
}

/** What {@link createPreview} needs from the rest of the window. */
export interface PreviewDeps {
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

/** The size of the pane's notes and context items, the Work list's text. */
const TEXT = 12;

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
    | { status: 'ready'; lines: ChatLine[]; messages: SessionMessageInfo[] };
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
        target.page = { status: 'ready', messages, lines: chatLines(messages, target.directory) };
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

  /** The latest messages, newest at the bottom. */
  const messages = (current: Shown | undefined): UiNode => {
    if (current === undefined || current.page.status === 'loading') {
      return note('preview:note', win.t('browser.preview.loading'));
    }
    if (current.page.status === 'error') {
      return note('preview:note', win.t('browser.preview.messagesFailed'), 'status-danger');
    }
    const lines = current.page.lines;
    if (lines.length === 0) return note('preview:note', win.t('browser.preview.noMessages'));
    return ui.col(
      {
        key: `preview:chat:${current.sessionID}`,
        role: 'list',
        label: win.t('browser.preview.messages'),
        w: 'full',
        grow: 1,
        minH: 0,
        gap: 8,
        scrollY: true,
        stickBottom: true
      },
      [
        // Pushes a short transcript to the bottom, under its newest message, as the old one sat.
        ui.spacer({ key: 'preview:chat:top' }),
        ...lines.map((line) => chatLine(line))
      ]
    );
  };

  /**
   * One line of the transcript: a prompt behind the accent bar, a reply in markdown, a tool call
   * in the code font.
   */
  const chatLine = (line: ChatLine): UiNode => {
    if (line.kind === 'user') {
      return ui.frame(
        {
          key: line.key,
          w: 'full',
          px: 8,
          py: 4,
          borderSides: [0, 0, 0, 2],
          border: 'border-focus'
        },
        [ui.text(line.text, { size: 13, color: 'text-chrome', wrap: true, selectable: true })]
      );
    }
    if (line.kind === 'text') {
      return ui.markdown({
        key: line.key,
        w: 'full',
        source: line.text,
        // The old preview drew replies with the old app's markdown at its own body size, larger
        // than the pane's 13: measured 15 on 23 in the reference pictures.
        size: 15,
        lineHeight: 23,
        selectable: true
      });
    }
    return ui.text(line.text, {
      key: line.key,
      w: 'full',
      size: TEXT,
      mono: true,
      color: line.running ? 'status-warning' : line.failed ? 'status-danger' : 'text-muted',
      truncate: true,
      noWrap: true
    });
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
          [messages(current)]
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
