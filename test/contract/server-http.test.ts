import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpenCode } from '@opencode/client';
import { type HttpAnswer, sessionHttp } from '../../src/host/server-http.js';

// The Desktop window sends the session routes itself, through `Server.RequestAsync`, since
// Psychoscript has no `@opencode/client` (src/host/server-http.ts). Each request here must be the
// one the generated client sends for the same input, so the client's behavior that
// server.test.ts checks against a real host (list filters, archiving, message pages) holds for
// the window too.

/** One request as either side sent it: method, path, query entries and JSON body. */
interface Sent {
  method: string;
  path: string;
  query: [string, string][];
  body: unknown;
}

const BASE = 'http://opencode.test';

/** What a request becomes on the wire, query entries sorted. */
function sent(method: string, target: string, body: unknown): Sent {
  const url = new URL(target, BASE);
  return {
    method,
    path: url.pathname,
    query: [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)),
    body
  };
}

/** The generated client, answering `json` with `status`, recording what it sent. */
function client(status: number, json: unknown) {
  const requests: Sent[] = [];
  const api = OpenCode.make({
    baseUrl: BASE,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push(sent(init?.method ?? 'GET', String(input), body));
      return new Response(status === 204 ? null : JSON.stringify(json), {
        status,
        headers: { 'content-type': 'application/json' }
      });
    }) as typeof fetch
  });
  return { api, requests };
}

/** The window's routes, answering `json` with `status`, recording what they sent. */
function window(status: number, json: unknown) {
  const requests: Sent[] = [];
  const api = sessionHttp(async (method, path, body): Promise<HttpAnswer> => {
    requests.push(sent(method, path, body));
    return { ok: status >= 200 && status < 300, status, json };
  });
  return { api, requests };
}

const session = {
  id: 'ses_1',
  projectID: 'prj_1',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  location: { directory: '/work/repo' }
};

test("session.list sends the client's request and reads its answer", async () => {
  const answer = { data: [session], cursor: {} };
  const input = {
    limit: 200,
    order: 'desc' as const,
    parentID: null,
    archived: false,
    project: 'prj 1/ä',
    search: 'fix the #42 login & more'
  };
  const expected = client(200, answer);
  const actual = window(200, answer);
  const read = await actual.api.session.list(input);
  assert.deepEqual(read, await expected.api.session.list(input));
  assert.deepEqual(actual.requests, expected.requests);

  const scoped = { archived: true, directory: '/work/repo', subpath: 'packages/app' };
  await expected.api.session.list(scoped);
  await actual.api.session.list(scoped);
  assert.deepEqual(actual.requests, expected.requests);
});

test("session.get and message.list send the client's requests and read their answers", async () => {
  const expected = client(200, { data: session });
  const actual = window(200, { data: session });
  assert.deepEqual(
    await actual.api.session.get({ sessionID: 'ses/1' }),
    await expected.api.session.get({ sessionID: 'ses/1' })
  );
  const page = { data: [], cursor: {} };
  const messages = client(200, page);
  const windowMessages = window(200, page);
  const input = { sessionID: 'ses_1', order: 'desc' as const, limit: 12, type: 'user' as const };
  assert.deepEqual(
    await windowMessages.api.message.list(input),
    await messages.api.message.list(input)
  );
  assert.deepEqual(actual.requests, expected.requests);
  assert.deepEqual(windowMessages.requests, messages.requests);
});

test("session.update sends the client's archive and restore", async () => {
  const expected = client(204, undefined);
  const actual = window(204, undefined);
  for (const archived of [true, false]) {
    await expected.api.session.update({ sessionID: 'ses_1', archived });
    await actual.api.session.update({ sessionID: 'ses_1', archived });
  }
  assert.deepEqual(actual.requests, expected.requests);
  assert.deepEqual(actual.requests[0]?.body, { archived: true });
});

test('a failed route rejects, as the client does', async () => {
  const actual = window(404, { message: 'not found' });
  await assert.rejects(actual.api.session.update({ sessionID: 'ses_1', archived: true }));
  await assert.rejects(
    client(404, { message: 'not found' }).api.session.update({
      sessionID: 'ses_1',
      archived: true
    })
  );
});
