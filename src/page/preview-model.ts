import type {
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo
} from '@opencode/client';

// The session preview's data side that both browsers share: the context usage of the TUI's
// header (src/page/preview-header.ts) and the tool helpers of its transcript
// (src/page/transcript-model.ts). It imports neither OpenTUI nor `node:*`, so the Desktop window
// can bundle it.

/** Context window usage: tokens in it now, and their share of the model's limit when known. */
export interface ContextUsage {
  tokens: number;
  percent: number | undefined;
}

/**
 * Tokens in the context window now, from the latest assistant step with usage after the last
 * completed compaction and before the revert boundary, with the share of the model's limit
 * (`contextUsage` in packages/tui/src/util/session.ts and `lastAssistantWithUsage` in
 * packages/client/src/solid/usage.ts, MIT). Only the loaded pages are searched.
 */
export function contextUsage(
  messages: readonly SessionMessageInfo[],
  models: readonly { providerID: string; id: string; limit: { context: number } }[] | undefined,
  boundary: string | undefined
): ContextUsage | undefined {
  const boundaryIndex = boundary ? messages.findIndex((message) => message.id === boundary) : -1;
  if (boundary && boundaryIndex === -1) return undefined;
  const end = boundaryIndex === -1 ? messages.length : boundaryIndex;
  const compaction = messages.findLastIndex(
    (message, index) =>
      message.type === 'compaction' && message.status === 'completed' && index < end
  );
  const last = messages.findLast(
    (message, index): message is SessionMessageAssistant =>
      message.type === 'assistant' &&
      message.tokens !== undefined &&
      index > compaction &&
      index < end
  );
  const usage = last?.tokens;
  if (!last || !usage) return undefined;
  const tokens =
    usage.input + usage.output + usage.reasoning + usage.cache.read + usage.cache.write;
  if (tokens <= 0) return undefined;
  const model = models?.find(
    (item) => item.providerID === last.model.providerID && item.id === last.model.id
  );
  return {
    tokens,
    percent: model?.limit.context ? Math.round((tokens / model.limit.context) * 100) : undefined
  };
}

/** Host tool name for legacy aliases (util/tool-display.ts `canonicalToolName`, MIT). */
export function canonicalTool(name: string): string {
  if (name === 'bash') return 'shell';
  if (name === 'task') return 'subagent';
  if (name === 'apply_patch') return 'patch';
  return name;
}

/** `[key=value, ...]` for the primitive inputs of a tool (util/tool-display.ts, MIT). */
export function inputSummary(input: Record<string, unknown>): string {
  const entries = Object.entries(input).filter(([, value]) =>
    ['string', 'number', 'boolean'].includes(typeof value)
  );
  if (entries.length === 0) return '';
  return `[${entries.map(([key, value]) => `${key}=${String(value)}`).join(', ')}]`;
}

/** Tool metadata, empty while the call still streams (util/tool-display.ts, MIT). */
export function toolMetadata(part: SessionMessageAssistantTool): Record<string, unknown> {
  const state = part.state;
  if (state.status === 'streaming') return {};
  return state.metadata ?? {};
}

/** Tool input as a record; a streaming call has only raw text so far. */
export function toolInput(part: SessionMessageAssistantTool): Record<string, unknown> {
  return typeof part.state.input === 'string' ? {} : part.state.input;
}

/** A file an edit or patch changed, from its metadata (index.tsx `parseApplyPatchFiles`, MIT). */
export interface PatchFile {
  type: string;
  path: string;
  patch: string;
  deletions: number;
}

/** Changed files listed in an edit or patch call's metadata. */
export function patchFiles(value: unknown): PatchFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const file = item as Record<string, unknown>;
    const status = file.status;
    const type =
      typeof file.type === 'string'
        ? file.type
        : status === 'added'
          ? 'add'
          : status === 'deleted'
            ? 'delete'
            : status === 'modified'
              ? 'update'
              : undefined;
    const path = typeof file.file === 'string' ? file.file : file.relativePath;
    if (!type || typeof path !== 'string' || typeof file.patch !== 'string') return [];
    const deletions = typeof file.deletions === 'number' ? file.deletions : 0;
    return [{ type, path, patch: file.patch, deletions }];
  });
}

/** Capitalizes each word, as the host does for agent names (packages/tui/src/util/locale.ts, MIT). */
export function titlecase(text: string): string {
  return text.replace(/\b\w/g, (letter) => letter.toUpperCase());
}
