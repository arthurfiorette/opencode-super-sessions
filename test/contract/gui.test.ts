import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OpenCode, type OpenCodeClient } from '@opencode/client';
import {
  callRpc,
  type HostRequestOptions,
  type HostResponse,
  type HostServer,
  LOCAL_SERVER,
  sessionNotFound,
  windowClient
} from '../../src/host/gui.js';
import { rpcError } from '../../src/host/rpc-error.js';
import { SuperSessions } from '../../src/rpc.js';
import { directory, OPENCODE_BIN, until } from './harness.js';

// What the Desktop window assumes about a server's HTTP API (src/host/gui.ts), read from a real
// `opencode serve` the way the app's `Server` service reaches one. The window has no TypeScript
// client: it builds each route, query and body itself, so every answer here is compared with
// the one the TypeScript client gives for the same call.

// The repository root resolves to the plugin's entries through package.json `exports`.
const PACKAGE = fileURLToPath(new URL('../../', import.meta.url));
const PASSWORD = 'contract-password';

let child: ChildProcess;
let client: OpenCodeClient;
let host: HostServer;

/**
 * The app's `Server` service over `fetch`: it sends the directory as the `location[directory]`
 * query and the `x-opencode-directory` header
 * (packages/desktop/crates/opencode-kit/src/integration.rs:373-380 at v2.6.4), an RPC as
 * `POST /api/rpc/<id>/<method>` with `{ input }`
 * (packages/desktop/apps/desktop/src/plugin_host/services/net/mod.rs:252-290), and never rejects
 * for an HTTP error.
 */
function hostServer(baseUrl: string, authorization: string): HostServer {
  const request = async <T>(
    method: string,
    path: string,
    body: unknown,
    options: HostRequestOptions = {}
  ): Promise<HostResponse<T>> => {
    const url = new URL(path, baseUrl);
    if (options.directory !== undefined) {
      url.searchParams.set('location[directory]', options.directory);
    }
    const response = await fetch(url, {
      method,
      headers: {
        authorization,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.directory === undefined
          ? {}
          : { 'x-opencode-directory': encodeURIComponent(options.directory) })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await response.text();
    let json: T | undefined;
    try {
      json = text === '' ? undefined : (JSON.parse(text) as T);
    } catch {
      json = undefined;
    }
    return {
      ok: response.ok,
      status: response.status,
      text,
      ...(json === undefined ? {} : { json }),
      ...(response.ok ? {} : { error: response.statusText })
    };
  };
  return {
    RequestAsync: (method, path, body, options) => request(method, path, body, options),
    RpcAsync: (rpcId, method, input, options) =>
      request('POST', `/api/rpc/${rpcId}/${method}`, { input }, options),
    EncodeUri: (text) => encodeURIComponent(text)
  };
}

before(async () => {
  child = spawn(OPENCODE_BIN, ['serve', '--stdio', '--port', '0'], {
    cwd: directory('gui-serve'),
    env: {
      ...process.env,
      OPENCODE_PASSWORD: PASSWORD,
      OPENCODE_DISABLE_MODELS_FETCH: '1',
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        plugins: [
          {
            package: PACKAGE,
            // Names on no PATH, so nothing reaches a forge with the machine's login, and no
            // index file that Windows could not delete under the test root.
            options: {
              ghPath: 'gh-contract-missing',
              glabPath: 'glab-contract-missing',
              search: { body: false }
            }
          }
        ]
      })
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += chunk;
  });
  assert.ok(child.stdout);
  const lines = createInterface({ input: child.stdout });
  // The server prints its address as one JSON line once it listens.
  const baseUrl = await new Promise<string>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) =>
      reject(new Error(`opencode serve exited with ${code}:\n${stderr}`))
    );
    lines.once('line', (line) => resolve((JSON.parse(line) as { url: string }).url));
  });
  const authorization = `Basic ${Buffer.from(`opencode:${PASSWORD}`).toString('base64')}`;
  client = OpenCode.make({ baseUrl, headers: { authorization } });
  host = hostServer(baseUrl, authorization);
});

after(() => {
  // Windows has no SIGTERM, and `kill()` would leave the server's children with files open.
  if (process.platform === 'win32' && child.pid !== undefined) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    child.kill();
  }
});

test('the window reads sessions, messages, plugins, projects and Locations as the client does', async () => {
  const location = { directory: directory('gui-read') };
  const session = await client.session.create({ location });
  const window = windowClient(host, LOCAL_SERVER);

  const filters = { limit: 200, order: 'desc', parentID: null, archived: false } as const;
  const listed = await window.session.list(filters);
  assert.ok(listed.data.some((item) => item.id === session.id));
  assert.deepEqual(listed, await client.session.list(filters));
  // `directory` narrows the list to one Location, and a search to matching titles.
  assert.deepEqual(
    await window.session.list({ ...filters, directory: location.directory }),
    await client.session.list({ ...filters, directory: location.directory })
  );
  assert.deepEqual(
    await window.session.list({ ...filters, search: 'no such title' }),
    await client.session.list({ ...filters, search: 'no such title' })
  );

  assert.deepEqual(
    await window.session.get({ sessionID: session.id }),
    await client.session.get({ sessionID: session.id })
  );
  assert.deepEqual(await window.session.active(), Object.keys(await client.session.active()));
  assert.deepEqual(
    await window.job.running(),
    await client.experimental.job.list({ status: 'running' })
  );
  const messages = { sessionID: session.id, order: 'desc', limit: 1, type: 'user' } as const;
  assert.deepEqual(await window.message.list(messages), await client.message.list(messages));
  assert.deepEqual(await window.project.list(), await client.project.list());
  assert.deepEqual(
    await window.location.get({ directory: location.directory }),
    await client.location.get({ location })
  );

  // The plugins of the session's own Location, which the window waits for before an RPC.
  const plugins = await until(
    () => window.plugin.list({ directory: location.directory }),
    (result) => result.data.length > 0
  );
  assert.deepEqual(plugins, await client.plugin.list({ location }));
  assert.ok(plugins.data.some((plugin) => plugin.id === SuperSessions.id));
});

test('the window archives, restores and renames a session without moving its other fields', async () => {
  const location = { directory: directory('gui-write') };
  const session = await client.session.create({ location });
  const window = windowClient(host, LOCAL_SERVER);

  await window.session.update({ sessionID: session.id, archived: true });
  const archived = await client.session.get({ sessionID: session.id });
  assert.equal(typeof archived.time.archived, 'number');
  const list = await window.session.list({
    limit: 200,
    order: 'desc',
    parentID: null,
    archived: true
  });
  assert.ok(list.data.some((item) => item.id === session.id));

  await window.session.update({ sessionID: session.id, archived: false });
  await window.session.update({ sessionID: session.id, title: 'Renamed in the window' });
  const restored = await client.session.get({ sessionID: session.id });
  assert.equal(restored.time.archived, undefined);
  assert.equal(restored.title, 'Renamed in the window');
  // Past the title and the times the writes move, the session is as it was created.
  const { title: _title, time: after, ...rest } = restored;
  const { title: _before, time: before, ...created } = session;
  assert.deepEqual(rest, created);
  assert.equal(after.created, before.created);
});

test("the window's RPC answers as the client's, and its failures carry the server's error type", async () => {
  const location = { directory: directory('gui-rpc') };
  const session = await client.session.create({ location });
  const target = { server: LOCAL_SERVER, directory: location.directory };
  await until(
    () => client.plugin.list({ location }),
    (result) => result.data.length > 0
  );

  const input = { sessionIDs: [session.id] };
  assert.deepEqual(
    await callRpc(host, target, 'refs', input),
    await client.rpc(SuperSessions).refs(input, { location })
  );
  const presence = { clientID: 'contract', pinned: [], open: [session.id] };
  assert.deepEqual(
    await callRpc(host, target, 'presence', presence),
    await client.rpc(SuperSessions).presence(presence, { location })
  );

  const missing = await callRpc(host, target, 'nope' as 'refs', input).then(
    () => undefined,
    (cause: unknown) => cause
  );
  assert.equal(rpcError(missing).type, 'rpc.method_not_found');
  // A session that does not exist fails with the route's own status, which drops a pin.
  const gone = await windowClient(host, LOCAL_SERVER)
    .session.get({ sessionID: 'ses_missing' })
    .then(
      () => undefined,
      (cause: unknown) => cause
    );
  assert.equal(sessionNotFound(gone), true);
});
