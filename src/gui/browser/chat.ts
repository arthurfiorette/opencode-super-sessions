import type {
  SessionMessageAssistantReasoning,
  SessionMessageAssistantTool,
  SessionMessageInfo
} from '@opencode/client';

// How OpenCode Desktop's session timeline folds a turn at its default detail (Compact), for the
// browser's preview to draw the same rows. Mirrors, at v2.6.4 of anomalyco/opencode, under
// packages/desktop/crates/:
// - the fold: session-view/src/turns/mod.rs:267-313 and :440-622, with the Compact placements of
//   opencode-runtime/src/detail.rs:96 and :113-118;
// - the tool modes and legacy names: session-view/src/activity/rules.rs:45-104;
// - the summary line's segments, their order and counts: session-view/src/activity/label.rs:
//   188-248, :337-495;
// - the thought line: session-view/src/style/outline.rs:28-88 and the heading rule of
//   opencode-kit/src/model/reasoning.rs:440-460;
// - the words: opencode-i18n/locales/official/en.json:2834-2873 and locales/rune/en.json:785.
// Keep it in step with those when the app's timeline changes. Left out, as a read-only glance
// does not need them: question and secret cards, failed background shells' event rows (both
// still end a run), Code Mode's script steps and namespace chips, and an open group's contents.

/** A count a summary segment shows, by its word in the app's catalog. */
export type ChatCount =
  | 'files'
  | 'commands'
  | 'searches'
  | 'webSearches'
  | 'pages'
  | 'skills'
  | 'modelCalls'
  | 'shells';

/** One clause of a segment: a count, or a name the app shows as it is (a file, a tool). */
export type ChatClause =
  | { readonly kind: 'count'; readonly word: ChatCount; readonly count: number }
  | { readonly kind: 'name'; readonly text: string };

/** A segment's verb, by its word in the app's catalog. */
export type ChatVerb = 'edited' | 'ran' | 'used' | 'read' | 'explored' | 'started';

/** One segment of a summary line, such as "Ran 1 command". */
export interface ChatSegment {
  readonly verb: ChatVerb;
  readonly clauses: readonly ChatClause[];
}

/** One row of the preview's transcript, as the timeline draws it. */
export type ChatRow =
  | { readonly kind: 'user'; readonly key: string; readonly text: string }
  | { readonly kind: 'text'; readonly key: string; readonly text: string }
  | { readonly kind: 'activity'; readonly key: string; readonly segments: readonly ChatSegment[] }
  | {
      readonly kind: 'thought';
      readonly key: string;
      readonly heading: string | undefined;
      /** Seconds the thinking took, once settled; undefined while it runs or when unknown. */
      readonly seconds: number | undefined;
    }
  | { readonly kind: 'agent'; readonly key: string; readonly agent: string; readonly title: string }
  | { readonly kind: 'error'; readonly key: string; readonly text: string }
  | { readonly kind: 'compaction'; readonly key: string; readonly status: CompactionStatus };

/** Where a compaction stands. */
export type CompactionStatus = 'running' | 'completed' | 'failed';

/** A step of an open group: a tool call or a thought. */
type Step =
  | { readonly kind: 'tool'; readonly part: SessionMessageAssistantTool }
  | { readonly kind: 'thought'; readonly part: SessionMessageAssistantReasoning }
  /** A command the user ran with `!`, which the app folds as a started shell. */
  | { readonly kind: 'command' };

/** The current name of a tool the server may still store under a legacy one (rules.rs:45-52). */
function currentName(name: string): string {
  if (name === 'bash') return 'shell';
  if (name === 'task') return 'subagent';
  if (name === 'apply_patch' || name === 'multiedit') return 'patch';
  return name;
}

/** The tools that count as exploring, editing and running (rules.rs:64-86). */
const EXPLORE = new Set([
  'read',
  'list',
  'glob',
  'grep',
  'webfetch',
  'websearch',
  'skill',
  'codemode_search'
]);
const EDIT = new Set(['edit', 'write', 'patch']);
const RUN = new Set(['shell', 'execute']);
const SEARCH = new Set(['glob', 'grep', 'list', 'codemode_search']);

/** How the app titles a tool it names in a "Used" segment (turns/mod.rs:730-751). */
const TOOL_TITLES: Record<string, string> = {
  read: 'Read',
  list: 'List',
  glob: 'Glob',
  grep: 'Grep',
  browser: 'Browser',
  webfetch: 'Webfetch',
  websearch: 'Web Search',
  subagent: 'Agent',
  shell: 'Shell',
  execute: 'Execute',
  wait: 'Background result',
  edit: 'Edit',
  write: 'Write',
  patch: 'Patch',
  question: 'Questions',
  skill: 'Skill'
};

/** A record field as a non-empty string. */
function text(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** A tool call's input, empty while it still streams as raw text. */
function inputOf(part: SessionMessageAssistantTool): Record<string, unknown> {
  return typeof part.state.input === 'string' ? {} : part.state.input;
}

/** A tool call's metadata, empty while it streams. */
function metadataOf(part: SessionMessageAssistantTool): Record<string, unknown> {
  return part.state.status === 'streaming' ? {} : (part.state.metadata ?? {});
}

/** The file a call names: `filePath`, else `path` (opencode-kit tool/input/accessors.rs:31-36). */
function pathOf(part: SessionMessageAssistantTool): string | undefined {
  const input = inputOf(part);
  return text(input, 'filePath') ?? text(input, 'path');
}

/** The last segment of a path (session-view tools/mod.rs:717-722). */
function basename(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
}

/** A shell call that runs in the background, which the app reports as events (rules.rs:91-93). */
function background(part: SessionMessageAssistantTool): boolean {
  return currentName(part.name) === 'shell' && inputOf(part).background === true;
}

/** A shell call that already started its command (rules.rs:97-104). */
function started(part: SessionMessageAssistantTool): boolean {
  if (part.state.status === 'completed') return true;
  const metadata = metadataOf(part);
  if (['shellID', 'exit', 'timeout', 'interrupted'].some((key) => metadata[key] !== undefined)) {
    return true;
  }
  const content = 'content' in part.state ? part.state.content : undefined;
  return content?.some((item) => item.type === 'text' && item.text !== '') ?? false;
}

/** A background shell that failed: errored, timed out or exited nonzero (detail.rs:219-226). */
function failedShell(part: SessionMessageAssistantTool): boolean {
  if (part.state.status === 'error') return true;
  const metadata = metadataOf(part);
  return (
    part.state.status === 'completed' &&
    (metadata.timeout === true || (typeof metadata.exit === 'number' && metadata.exit !== 0))
  );
}

/** The files an edit changed: its metadata's `files`, else the file it names (label.rs:205-215). */
function editedFiles(part: SessionMessageAssistantTool): string[] {
  const files = metadataOf(part).files;
  const listed = Array.isArray(files)
    ? files.flatMap((item) => {
        const file =
          typeof item === 'object' && item !== null && !Array.isArray(item)
            ? text(item as Record<string, unknown>, 'file')
            : undefined;
        return file === undefined ? [] : [file];
      })
    : [];
  if (listed.length > 0) return listed;
  const path = pathOf(part);
  return path === undefined ? [] : [path];
}

/** The segments of a group's summary line, in the app's order (label.rs:337-495). */
function summarize(steps: readonly Step[]): ChatSegment[] {
  const files: string[] = [];
  const reads = new Set<string>();
  const used: string[] = [];
  let searches = 0;
  let webSearches = 0;
  let pages = 0;
  let skills = 0;
  let runs = 0;
  let modelCalls = 0;
  let shells = 0;
  for (const step of steps) {
    if (step.kind === 'command') {
      runs++;
      continue;
    }
    if (step.kind !== 'tool') continue;
    const part = step.part;
    const name = currentName(part.name);
    if (name === 'subagent') continue;
    if (background(part)) {
      if (started(part)) shells++;
      continue;
    }
    if (name === 'shell' && !started(part)) continue;
    if (EDIT.has(name)) {
      for (const file of editedFiles(part)) if (!files.includes(file)) files.push(file);
    } else if (RUN.has(name)) {
      runs++;
    } else if (!EXPLORE.has(name)) {
      if (name === 'codemode_llm') modelCalls++;
      else {
        // A dotted name is a Code Mode namespace, which the app draws as a chip of its own.
        const title = TOOL_TITLES[name] ?? name;
        if (!used.includes(title)) used.push(title);
      }
    }
    const path = pathOf(part);
    if (name === 'read' && path !== undefined) reads.add(path);
    if (SEARCH.has(name)) searches++;
    if (name === 'websearch') webSearches++;
    if (name === 'webfetch') pages++;
    if (name === 'skill') skills++;
  }
  const count = (word: ChatCount, value: number): ChatClause[] =>
    value > 0 ? [{ kind: 'count', word, count: value }] : [];
  const segments: ChatSegment[] = [];
  if (files.length > 0) {
    segments.push({
      verb: 'edited',
      clauses:
        files.length > 2
          ? count('files', files.length)
          : files.map((file) => ({ kind: 'name', text: basename(file) }))
    });
  }
  if (runs > 0) segments.push({ verb: 'ran', clauses: count('commands', runs) });
  const usedClauses: ChatClause[] = [
    ...count('modelCalls', modelCalls),
    ...used.map((title): ChatClause => ({ kind: 'name', text: title }))
  ];
  if (usedClauses.length > 0) segments.push({ verb: 'used', clauses: usedClauses });
  const explored = [
    ...count('files', reads.size),
    ...count('searches', searches),
    ...count('webSearches', webSearches),
    ...count('pages', pages),
    ...count('skills', skills)
  ];
  if (explored.length > 0) {
    segments.push({ verb: reads.size > 0 ? 'read' : 'explored', clauses: explored });
  }
  if (shells > 0) segments.push({ verb: 'started', clauses: count('shells', shells) });
  return segments;
}

/**
 * The latest completed heading of a reasoning text: the last ATX heading or standalone bold
 * line (`reasoning_heading`, opencode-kit model/reasoning.rs:440-460). HTML and setext headings,
 * which models seldom write, are left out.
 */
function reasoningHeading(source: string): string | undefined {
  let heading: string | undefined;
  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    const atx = /^#{1,6}\s+(.+?)\s*#*$/.exec(trimmed);
    const bold = /^(?:\*\*(.+)\*\*|__(.+)__)$/.exec(trimmed);
    const found = atx?.[1] ?? bold?.[1] ?? bold?.[2];
    if (found !== undefined && found.trim() !== '') heading = found.trim();
  }
  return heading;
}

/** A thought-only group as the app labels it: the last heading and the time it took. */
function thoughtRow(key: string, steps: readonly Step[]): ChatRow {
  const parts = steps.flatMap((step) => (step.kind === 'thought' ? [step.part] : []));
  // `findLast` is known to exist in the app's engine; `toReversed` was never seen to.
  const heading = parts
    .map((part) => reasoningHeading(part.text))
    .findLast((found) => found !== undefined);
  const settled = parts.every((part) => part.time?.completed !== undefined);
  const millis = parts.reduce(
    (sum, part) =>
      part.time?.completed === undefined ? sum : sum + part.time.completed - part.time.created,
    0
  );
  const seconds = Math.floor(millis / 1000);
  return { kind: 'thought', key, heading, seconds: settled && seconds > 0 ? seconds : undefined };
}

/** A subagent's name as the app writes it: "General Agent" (`ui.tool.agent`). */
function agentName(input: Record<string, unknown>): string {
  const agent = text(input, 'subagent_type') ?? text(input, 'agent') ?? 'general';
  return agent.charAt(0).toUpperCase() + agent.slice(1);
}

/**
 * The rows of messages in chronological order, folded as the timeline folds each turn: a user
 * message, then every assistant step until the next one, with tool calls and thoughts in one
 * summary line until a reply's text, a subagent or a question ends the run.
 */
export function chatRows(messages: readonly SessionMessageInfo[]): ChatRow[] {
  const rows: ChatRow[] = [];
  let group: Step[] = [];
  let groupKey = '';
  const flush = () => {
    if (group.length === 0) return;
    if (group.every((step) => step.kind === 'thought')) rows.push(thoughtRow(groupKey, group));
    else {
      const segments = summarize(group);
      if (segments.length > 0) rows.push({ kind: 'activity', key: groupKey, segments });
    }
    group = [];
  };
  const add = (key: string, step: Step) => {
    if (group.length === 0) groupKey = key;
    group.push(step);
  };
  for (const message of messages) {
    if (message.type === 'user') {
      flush();
      if (message.text.trim()) rows.push({ kind: 'user', key: message.id, text: message.text });
    } else if (message.type === 'shell') {
      flush();
      add(message.id, { kind: 'command' });
    } else if (message.type === 'compaction') {
      flush();
      rows.push({ kind: 'compaction', key: message.id, status: message.status });
    } else if (message.type === 'assistant') {
      message.content.forEach((part, index) => {
        const key = `${message.id}:${index}`;
        if (part.type === 'text') {
          if (!part.text.trim()) return;
          flush();
          rows.push({ kind: 'text', key, text: part.text });
        } else if (part.type === 'reasoning') {
          if (part.text.trim()) add(key, { kind: 'thought', part });
        } else {
          const name = currentName(part.name);
          const input = inputOf(part);
          if (name === 'todowrite') return;
          // A call stopped before its input arrived draws nothing (turns/mod.rs:580-591).
          if (part.state.status === 'error' && Object.keys(input).length === 0) return;
          if (name === 'question' || name === 'request_secret') {
            const live = part.state.status === 'streaming' || part.state.status === 'running';
            if (name === 'question' && live) return;
            flush();
          } else if (name === 'subagent') {
            flush();
            rows.push({
              kind: 'agent',
              key,
              agent: agentName(input),
              title: text(input, 'description') ?? ''
            });
          } else if (background(part) && failedShell(part)) {
            flush();
          } else add(key, { kind: 'tool', part });
        }
      });
      if (message.error !== undefined) {
        flush();
        rows.push({ kind: 'error', key: `${message.id}:error`, text: message.error.message });
      }
    }
  }
  flush();
  return rows;
}
