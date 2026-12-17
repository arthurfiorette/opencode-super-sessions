import type { SessionInfo } from '@opencode/client';
import { activityTime } from '../host/session-info.js';
import { type ChatLine, chatLines } from '../page/preview-model.js';
import type { BrowserModel } from './browser-model.js';
import type { RefsStore } from './refs.js';
import { age } from './sessions.js';
import { type WorkDeps, workSection } from './work.js';

const ui = require('@opencode/ui');

// The browser's preview of the selected session, laid out like the TUI's (src/page/preview.ts):
// the title and age, the run state and cost, the Work list of the side tab, and the latest
// messages filling the rest of the column.

/** The selection settles this long before the preview loads its messages, in seconds. */
const FOLLOW_DELAY = 0.15;
/**
 * Messages loaded per session. `message.list` cannot leave out tool output, and a long session's
 * newest 30 messages measured up to 1.45 MB; the newest 12 at most 184 KB.
 */
const PAGE_SIZE = 12;
/** A burst of the shown session's events settles this long before its messages reload. */
const RELOAD_DELAY = 0.3;

/** Events of a session that may have added messages to it. */
const MESSAGE_EVENTS = new Set([
  'session.text.ended',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.inbox.delivered'
]);

/** The latest messages of one session, as chat lines, oldest first. */
type Page =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly lines: readonly ChatLine[] };

/** The preview's messages; see {@link createPreview}. */
export interface Preview {
  /** Changes with every answer: put it in a memo's version. */
  version(): number;
  /** The preview column of a session. */
  render(session: SessionInfo, model: BrowserModel, running: boolean, now: number): UiNode;
  /** Forgets what was shown, when the browser closes. */
  clear(): void;
}

/** Creates the preview's message loader. Call it once in the window's setup. */
export function createPreview(
  ctx: WindowContext,
  deps: WorkDeps & { readonly refs: RefsStore }
): Preview {
  const I18n = ctx.GetService('I18n');
  const Server = ctx.GetService('Server');
  const changed = ctx.CreateSignal();
  const pages = new Map<string, Page>();
  // The session the selection settled on, and the one asked to show.
  let shown: string | undefined;
  let wanted: { key: string; model: BrowserModel; session: SessionInfo } | undefined;
  let follow: TaskHandle | undefined;
  let reload: TaskHandle | undefined;
  let token = 0;

  const keyOf = (model: BrowserModel, sessionId: string) => `${model.server}\n${sessionId}`;

  const load = async (model: BrowserModel, session: SessionInfo) => {
    const key = keyOf(model, session.id);
    const mine = ++token;
    if (!pages.has(key)) pages.set(key, { status: 'loading' });
    try {
      const page = await model.http.message.list({
        sessionID: session.id,
        order: 'desc',
        limit: PAGE_SIZE
      });
      if (mine !== token) return;
      const lines = chatLines([...page.data].reverse(), session.location.directory);
      pages.set(key, { status: 'ready', lines });
    } catch {
      if (mine !== token) return;
      if (pages.get(key)?.status !== 'ready') pages.set(key, { status: 'error' });
    }
    changed.Fire();
  };

  // The shown session's own events load its messages again.
  Server.OnEvent('session.', { server: '*' }).Connect((event) => {
    if (!MESSAGE_EVENTS.has(event.type) || wanted === undefined) return;
    if (event.data?.sessionID !== wanted.session.id || event.serverId !== wanted.model.server) {
      return;
    }
    if (reload !== undefined) task.cancel(reload);
    const current = wanted;
    reload = task.delay(RELOAD_DELAY, () => {
      reload = undefined;
      void load(current.model, current.session);
    });
  });

  /** Follows the selection once it settles, so moving through the list loads nothing. */
  const want = (model: BrowserModel, session: SessionInfo) => {
    const key = keyOf(model, session.id);
    if (wanted?.key === key) return;
    wanted = { key, model, session };
    if (follow !== undefined) task.cancel(follow);
    follow = task.delay(FOLLOW_DELAY, () => {
      follow = undefined;
      shown = key;
      changed.Fire();
      void load(model, session);
    });
  };

  const chat = (page: Page | undefined): UiNode => {
    if (page === undefined || page.status === 'loading') {
      return note('chat-note', I18n.T('browser.preview.loading'));
    }
    if (page.status === 'error') return note('chat-note', I18n.T('browser.preview.messagesFailed'));
    if (page.lines.length === 0) return note('chat-note', I18n.T('browser.preview.noMessages'));
    return ui.col(
      { key: 'chat', w: 'full', grow: 1, minH: 0, gap: 8, scrollY: true, stickBottom: true },
      page.lines.map((line) => {
        if (line.kind === 'user') {
          return ui.box({ key: line.key, w: 'full', px: 8, py: 6, radius: 6, fill: 'surface-2' }, [
            ui.text(line.text, { size: 13, color: 'text-base', maxLines: 6 })
          ]);
        }
        if (line.kind === 'text') {
          return ui.markdown({ key: line.key, source: line.text, size: 13, w: 'full' });
        }
        return ui.text(line.text, {
          key: line.key,
          size: 12,
          color: line.failed ? 'status-danger' : 'text-weak',
          truncate: true,
          mono: true
        });
      })
    );
  };

  return {
    version: () => changed.Version(),
    render(session, model, running, now) {
      want(model, session);
      const key = keyOf(model, session.id);
      const settled = shown === key;
      const status = running
        ? 'running'
        : session.outcome === 'failed' || session.outcome === 'interrupted'
          ? session.outcome
          : 'idle';
      const context: UiNode[] = [];
      if (session.cost > 0) {
        context.push(
          ui.text(
            I18n.T('browser.preview.spent', {
              cost: I18n.Number(session.cost, { style: 'currency', currency: 'USD' })
            }),
            { key: 'cost', size: 12, color: 'text-weak' }
          )
        );
      }
      context.push(
        ui.text(I18n.T(`browser.preview.status.${status}`), {
          key: 'status',
          size: 12,
          color: status === 'failed' ? 'status-danger' : 'text-weak'
        })
      );
      const target = {
        server: model.server,
        sessionId: session.id,
        directory: session.location.directory
      };
      return ui.col({ key: 'preview', w: 'full', h: 'full', gap: 12, pad: 12 }, [
        ui.row({ key: 'head', w: 'full', gap: 8, align: 'start' }, [
          ui.text(session.title || I18n.T('side.untitled'), {
            size: 15,
            weight: 'semibold',
            color: 'text-strong',
            grow: 1,
            shrink: true,
            maxLines: 2
          }),
          ui.text(age(I18n, activityTime(session), now), {
            size: 12,
            color: 'text-faint',
            noWrap: true,
            tabular: true
          })
        ]),
        ui.col({ key: 'context', gap: 4 }, [
          ui.text(I18n.T('browser.preview.context'), {
            size: 12,
            weight: 'medium',
            color: 'text-muted'
          }),
          ui.row({ gap: 12, align: 'center' }, context)
        ]),
        // The Work list and the messages wait for the selection to settle on the session.
        settled
          ? workSection(I18n, deps, target, deps.refs.read(target))
          : ui.row({ key: 'work-wait', px: 8 }, [ui.loader({ size: 14 })]),
        ui.col({ key: 'messages', w: 'full', grow: 1, minH: 0, gap: 4 }, [
          ui.text(I18n.T('browser.preview.messages'), {
            size: 12,
            weight: 'medium',
            color: 'text-muted'
          }),
          settled ? chat(pages.get(key)) : note('chat-note', I18n.T('browser.preview.loading'))
        ])
      ]);
    },
    clear() {
      wanted = undefined;
      shown = undefined;
      if (follow !== undefined) task.cancel(follow);
      follow = undefined;
    }
  };
}

/** A muted note in a section's place. */
function note(key: string, text: string): UiNode {
  return ui.text(text, { key, size: 12, color: 'text-weak', py: 4 });
}
