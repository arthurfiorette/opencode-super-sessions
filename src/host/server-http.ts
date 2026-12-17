import type {
  MessageListInput,
  SessionInfo,
  SessionListInput,
  SessionMessageInfo,
  SessionsResponse
} from '@opencode/client';
import type { SessionUpdater } from './session-info.js';

// The few OpenCode HTTP routes the Desktop window calls itself. Psychoscript has no
// `@opencode/client`, only `Server.RequestAsync(method, path, body, options)`, so this builds the
// same requests the generated client does (packages/client/src/promise/generated/client.ts at
// v2.6.1: `session.list`, `session.get`, `session.update` and `message.list`) and reads their
// answers the same way. test/contract/server-http.test.ts compares each request with the
// client's. No Node.js import and no zod: the window bundles it.

/** One HTTP answer as the window gets it from `Server.RequestAsync`. */
export interface HttpAnswer {
  readonly ok: boolean;
  readonly status: number;
  readonly json?: unknown;
}

/** Sends one request: a method, a path with its query, and a JSON body or none. */
export type HttpSend = (
  method: 'GET' | 'PATCH',
  path: string,
  body?: unknown
) => Promise<HttpAnswer>;

/** A failed request, with the status the server answered (0 when nothing answered). */
export class HttpFailure extends Error {
  readonly status: number;

  constructor(status: number, path: string) {
    super(`${path} failed with status ${status}`);
    this.status = status;
  }
}

/** The routes this module knows, shaped like the generated client's methods of the same name. */
export interface SessionHttp extends SessionUpdater {
  session: SessionUpdater['session'] & {
    list(input: SessionListInput): Promise<SessionsResponse>;
    get(input: { sessionID: string }): Promise<SessionInfo>;
  };
  message: {
    list(input: MessageListInput): Promise<{ data: SessionMessageInfo[] }>;
  };
}

/**
 * A query string as the client's `appendQuery` writes one: undefined values left out, null as
 * `null`, everything else as its string (packages/client/src/promise/generated/client.ts).
 */
export function queryString(query: Readonly<Record<string, unknown>>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length === 0 ? '' : `?${parts.join('&')}`;
}

/** The session routes over `send`. */
export function sessionHttp(send: HttpSend): SessionHttp {
  const session = (id: string) => `/api/session/${encodeURIComponent(id)}`;
  const read = async (method: 'GET' | 'PATCH', path: string, body?: unknown) => {
    const answer = await send(method, path, body);
    if (!answer.ok) throw new HttpFailure(answer.status, path);
    return answer.json;
  };
  return {
    session: {
      async list(input) {
        const path = `/api/session${queryString({
          limit: input.limit,
          order: input.order,
          search: input.search,
          parentID: input.parentID,
          archived: input.archived,
          directory: input.directory,
          project: input.project,
          subpath: input.subpath,
          cursor: input.cursor
        })}`;
        return (await read('GET', path)) as SessionsResponse;
      },
      async get(input) {
        const body = (await read('GET', session(input.sessionID))) as { data: SessionInfo };
        return body.data;
      },
      async update(input) {
        const { sessionID, ...fields } = input;
        await read('PATCH', session(sessionID), fields);
      }
    },
    message: {
      async list(input) {
        const path = `${session(input.sessionID)}/message${queryString({
          limit: input.limit,
          order: input.order,
          cursor: input.cursor,
          type: input.type
        })}`;
        return (await read('GET', path)) as { data: SessionMessageInfo[] };
      }
    }
  };
}
