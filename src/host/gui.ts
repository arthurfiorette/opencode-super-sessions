import type { OpenCodeClient, PluginGuiBundle, PluginInfo, RpcClient } from '@opencode/client';
import type { SuperSessions } from '../rpc.js';

// How the Desktop window (OpenCode 2.6 and later, a native app whose plugins run in its own
// script engine) reaches a server. The window has no HTTP client and no `fetch`: everything goes
// through the app's `Server` service, which sends a request to one of the servers the app lists
// and answers with the raw HTTP response. The routes, envelopes and error shapes below are the
// server's, read here once so the rest of the window works with the same client slices and RPC
// errors the TUI does. Nothing here names a type of the app's script API, so the contract tests
// run it against a real server from Node.js (test/contract/gui.test.ts). Line numbers refer to
// the OpenCode repository at v2.6.4.

/**
 * The package export the app loads as the plugin's window half. It must resolve to a file named
 * `plugin.toml` inside the package (`guiEntrypoint` in packages/plugin/src/host.ts), and the
 * server then lists the plugin with `features.gui` (packages/core/src/plugin/module.ts:176). An
 * export that resolves to a `.cjs` file, the format before 2.6, is ignored with a warning
 * (module.ts:196-201).
 */
export const GUI_EXPORT = './gui-experimental';

/** Whether the server lists a plugin with a window half the app loads (see {@link GUI_EXPORT}). */
export function shipsGui(plugin: Pick<PluginInfo, 'features'>): boolean {
  return plugin.features.gui === true;
}

/**
 * The plugin folder the server hands the app for a plugin's window half: the directory of the
 * manifest, by its real path (module.ts:203-212). The app reads the manifest, the scripts, the
 * catalogs and the icons from it.
 */
export function guiFolder(bundle: Pick<PluginGuiBundle, 'directory'>): string {
  return bundle.directory;
}

/**
 * The options the window half gets as `ctx.options`: the ones the user gave the plugin in
 * `opencode.json`, as written, before any default of the server half's schema
 * (module.ts:228-239).
 */
export function guiOptions(bundle: Pick<PluginGuiBundle, 'options'>): Record<string, unknown> {
  return bundle.options;
}

/**
 * The id the server plugin's RPC is registered under, `SuperSessions.id` (src/rpc.ts). Repeated
 * here because that module builds zod schemas, which the window's engine cannot load.
 */
export const RPC_ID = 'opencode-super-sessions';

/**
 * The key of the app's own server, the one it starts on this machine
 * (`ServerInfo.key` in packages/desktop/plugins/opencode.d.ts:8417). The app loads a plugin's
 * window half from that server only, so the server half always answers there.
 */
export const LOCAL_SERVER = 'local';

/** The part of the app's `ServerInfo` {@link serverReachable} reads. */
interface ServerFacts {
  readonly state: string;
}

/**
 * Whether the app can reach a listed server now. `ServerInfo.state` is a server source's own
 * state for a server a plugin contributes, and `ready` for every other one, reachable or not
 * (`ServersHost::list` in packages/desktop/apps/desktop/src/plugin_host/services/
 * session_peer.rs:370-373), so the latest health check decides: healthy once it answered, not
 * while it is unreachable, unauthorized, incompatible or still starting (`health_record`,
 * session_peer.rs:198-210). No check yet (`null`) counts as reachable. `Servers.Changed` fires
 * as either changes (`servers_version`, packages/desktop/apps/desktop/src/plugin_host/services/
 * mod.rs:680-695).
 */
export function serverReachable(
  info: ServerFacts,
  health: { readonly healthy: boolean } | null | undefined
): boolean {
  return info.state === 'ready' && (health === null || health === undefined || health.healthy);
}

/**
 * Whether a request failed because the server has no such session: `session.get` answers
 * `SessionNotFoundError` with status 404 (packages/protocol/src/groups/session.ts:279-282,
 * packages/protocol/src/errors.ts:156-163). Any other failure, an unreachable server's status 0
 * included, says nothing about the session.
 */
export function sessionNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 404;
}

/**
 * The default keys of the window's session browser command. The app binds the same keys to its
 * own "Hide until reply" (`session.archive`, packages/desktop/crates/opencode-ui/src/keymap/
 * mod.rs:272), but runs that one after plugin commands: `App::shortcut_inner` asks the
 * built-in commands with a default keybind, then plugin commands, then the window-wide
 * shortcuts (packages/desktop/apps/desktop/src/app.rs:583-601); `session.archive` is linked to
 * its keymap row (`bind_id`, packages/desktop/apps/desktop/src/session/menu.rs:468), which the
 * first step skips (packages/desktop/crates/opencode-kernel/src/commands.rs:367-386), and runs
 * in the last (`Phase::AfterPlugins`, packages/desktop/apps/desktop/src/shell/input/
 * shortcuts.rs:134). So the plugin's command takes the keys while it is enabled.
 */
export const BROWSE_CHORD = 'mod+shift+s';

/**
 * The default keys of pin slot `slot` (1 to 9), `alt` and the digit. They match on macOS too,
 * where ⌥1 types `¡`: a chord on a character also compares the character the key types without
 * modifiers under the current layout (`Chord::matches_tx` in crates/rune-el/src/input/chord.rs:
 * 150-158 and :216-219 of github.com/anomalyco/rune at 0762f07, the revision
 * packages/desktop/Cargo.toml:117 pins). The app binds the same keys to its built-in "Switch to
 * favorite N" (`model.preset.N`, packages/desktop/apps/desktop/src/session/composer/
 * attachments.rs:216-224), which it asks before plugin commands (app.rs:588-589). That command is
 * enabled only while the composer shows and N model favorites are saved (attachments.rs:211-215);
 * then it takes the key, otherwise it declines and the pin slot gets it
 * (commands.rs:367-386).
 */
export function pinSlotChord(slot: number): string {
  return `alt+${slot}`;
}

/**
 * The id the app publishes a window command under, which `Commands.Keybind` and `ui.keybind`
 * take: `<plugin>.<id>` (`CommandSpec` in packages/desktop/crates/opencode-plugin-spec/docs/
 * api.md:4533 at v2.6.4; `Commands.Keybind` matches it against each command's key, then reads
 * its `bind`, packages/desktop/apps/desktop/src/plugin_host/services/ui_bindings.rs:531-560).
 */
export function publishedCommand(plugin: string, id: string): string {
  return `${plugin}.${id}`;
}

/**
 * A server's answer as `Server.RequestAsync` and `Server.RpcAsync` resolve with it
 * (`ServerResponse` in packages/desktop/plugins/opencode.d.ts:8202). They never reject for an
 * HTTP error: `ok` is false, and `status` is 0 when nothing answered.
 */
export interface HostResponse<T = unknown> {
  readonly ok: boolean;
  readonly status: number;
  /** The body, when it is JSON. */
  readonly json?: T;
  readonly text: string;
  /** Why it failed, in the app's words. */
  readonly error?: string;
}

/** The options of a request the window uses (`ServerRequestOptions`, opencode.d.ts:10686). */
export interface HostRequestOptions {
  /** The server's key among the app's servers; without it, the window's current server. */
  server?: string;
  /**
   * The directory whose Location answers. The app sends it as the `location[directory]` query
   * and the `x-opencode-directory` header
   * (packages/desktop/crates/opencode-kit/src/integration.rs:373-380).
   */
  directory?: string;
  /** Seconds before the app gives up, which it clamps to 1..300. */
  timeout?: number;
}

/** The part of the app's `Server` service the window sends requests with. */
export interface HostServer {
  /**
   * Sends a request with a JSON body. A method other than GET or HEAD needs the `server-write`
   * capability (packages/desktop/apps/desktop/src/plugin_host/services/net/mod.rs:176).
   */
  RequestAsync<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    options?: HostRequestOptions
  ): Promise<HostResponse<T>>;
  /**
   * `POST /api/rpc/<rpcId>/<method>` with `{ input }` as the body (net/mod.rs:252-290), which
   * `server-write` or `server-rpc` allows.
   */
  RpcAsync<T = unknown>(
    rpcId: string,
    method: string,
    input?: unknown,
    options?: HostRequestOptions
  ): Promise<HostResponse<T>>;
  /** Percent-encodes text for a path or a query. */
  EncodeUri(text: string): string;
}

/**
 * A request that did not answer 2xx. `type` and `data` are the server's own error fields when its
 * body carried them, as an RPC handler's `invocation.error` and the host's `rpc.unavailable` and
 * `rpc.method_not_found` do (`RpcError` in packages/protocol/src/errors.ts:21), so `rpcError` in
 * src/host/rpc-error.ts reads this error like the one the TUI's client rejects with.
 */
export interface RequestFailure extends Error {
  /** The HTTP status, 0 when nothing answered. */
  readonly status: number;
  readonly type?: unknown;
  readonly data?: unknown;
}

/** The {@link RequestFailure} of a response that is not `ok`. */
function failure(response: HostResponse, what: string): RequestFailure {
  const body: unknown = response.json;
  const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const reason =
    typeof fields.message === 'string' ? fields.message : (response.error ?? response.text);
  return Object.assign(new Error(`${what}: ${response.status} ${reason}`.trim()), {
    status: response.status,
    ...('type' in fields ? { type: fields.type } : {}),
    ...('data' in fields ? { data: fields.data } : {})
  });
}

/** A query value as the server's routes take them: scalars, and `null` as the word `null`. */
type QueryValue = string | number | boolean | null | undefined;

/**
 * A path with its query, encoded as the TypeScript client encodes one
 * (`appendQuery` in packages/client/src/promise/generated/client.ts): undefined leaves the key
 * out and null is the word `null`, which is how `parentID: null` asks for root sessions.
 */
function withQuery(host: HostServer, path: string, query: Record<string, QueryValue>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    pairs.push(`${host.EncodeUri(key)}=${host.EncodeUri(String(value))}`);
  }
  return pairs.length === 0 ? path : `${path}?${pairs.join('&')}`;
}

/** Where a request goes: a server by its key, and optionally a directory's Location on it. */
export interface RequestTarget {
  readonly server: string;
  readonly directory?: string | undefined;
  /** Seconds before the app gives up. */
  readonly timeout?: number | undefined;
}

/** The app's options for a {@link RequestTarget}. */
function optionsOf(target: RequestTarget): HostRequestOptions {
  return {
    server: target.server,
    ...(target.directory === undefined ? {} : { directory: target.directory }),
    ...(target.timeout === undefined ? {} : { timeout: target.timeout })
  };
}

/** Sends a request and gives its JSON body, or rejects with a {@link RequestFailure}. */
async function send<T>(
  host: HostServer,
  target: RequestTarget,
  method: 'GET' | 'PATCH',
  path: string,
  body?: unknown
): Promise<T> {
  const response = await host.RequestAsync<T>(method, path, body, optionsOf(target));
  if (!response.ok) throw failure(response, `${method} ${path}`);
  return response.json as T;
}

/**
 * The parts of the TypeScript client the window uses, with the client's own inputs and answers,
 * so the code the window shares with the TUI (src/page/state.ts, src/archive.ts) takes either.
 * No call takes request options: the app has no way to abort a request.
 */
export interface WindowClient {
  readonly session: {
    list(
      input: Parameters<OpenCodeClient['session']['list']>[0]
    ): ReturnType<OpenCodeClient['session']['list']>;
    get(input: { sessionID: string }): ReturnType<OpenCodeClient['session']['get']>;
    update(input: { sessionID: string; title?: string; archived?: boolean }): Promise<void>;
  };
  readonly message: {
    list(
      input: Parameters<OpenCodeClient['message']['list']>[0]
    ): ReturnType<OpenCodeClient['message']['list']>;
  };
  readonly location: {
    get(input: { directory: string }): ReturnType<OpenCodeClient['location']['get']>;
  };
  readonly plugin: {
    list(input?: { directory?: string }): ReturnType<OpenCodeClient['plugin']['list']>;
  };
  readonly project: {
    list(): ReturnType<OpenCodeClient['project']['list']>;
  };
}

/**
 * The {@link WindowClient} of one server. The routes are the ones the TypeScript client calls
 * (packages/protocol/src/groups/session.ts:147, :279 and :348, message.ts:102, location.ts:39,
 * plugin.ts:10, project.ts:6). `session.get` answers `{ data }`, which the client unwraps, and
 * `session.update` answers 204 with no body.
 */
export function windowClient(host: HostServer, server: string): WindowClient {
  const at = (directory?: string): RequestTarget =>
    directory === undefined ? { server } : { server, directory };
  const session = (id: string) => `/api/session/${host.EncodeUri(id)}`;
  return {
    session: {
      list: (input) =>
        send(
          host,
          at(),
          'GET',
          withQuery(host, '/api/session', {
            limit: input?.limit,
            order: input?.order,
            search: input?.search,
            parentID: input?.parentID,
            archived: input?.archived,
            directory: input?.directory,
            project: input?.project,
            subpath: input?.subpath,
            cursor: input?.cursor
          })
        ),
      get: async (input) => {
        const answer = await send<{
          data: Awaited<ReturnType<OpenCodeClient['session']['get']>>;
        }>(host, at(), 'GET', session(input.sessionID));
        return answer.data;
      },
      update: async (input) => {
        await send(host, at(), 'PATCH', session(input.sessionID), {
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.archived === undefined ? {} : { archived: input.archived })
        });
      }
    },
    message: {
      list: (input) =>
        send(
          host,
          at(),
          'GET',
          withQuery(host, `${session(input.sessionID)}/message`, {
            limit: input.limit,
            order: input.order,
            cursor: input.cursor,
            type: input.type
          })
        )
    },
    location: {
      get: (input) => send(host, at(input.directory), 'GET', '/api/location')
    },
    plugin: {
      list: (input) => send(host, at(input?.directory), 'GET', '/api/plugin')
    },
    project: {
      list: () => send(host, at(), 'GET', '/api/project')
    }
  };
}

/** The server plugin's RPC as the TUI's client types it. */
type Client = RpcClient<typeof SuperSessions>;

/** A method of the server plugin's RPC. */
export type RpcMethod = Exclude<keyof Client, 'events'> & string;

/** What a method takes. */
export type RpcInput<M extends RpcMethod> = Parameters<Client[M]>[0];

/** What a method answers. */
export type RpcOutput<M extends RpcMethod> = Awaited<ReturnType<Client[M]>>;

/**
 * Calls a method of the server plugin's RPC on a server. The server answers `{ output }`, or
 * `{}` for a method that returns nothing (packages/server/src/handlers/rpc.ts:12), and an error
 * as `{ type, message, data? }` with an error status, which rejects as a {@link RequestFailure}.
 * A Location that has not loaded its plugins yet answers `rpc.unavailable` like a server without
 * the plugin does (packages/core/src/rpc.ts:110-112), so callers wait for the plugins first
 * (src/gui/kit/rpc.ts).
 */
export async function callRpc<M extends RpcMethod>(
  host: HostServer,
  target: RequestTarget,
  method: M,
  input: RpcInput<M>
): Promise<RpcOutput<M>> {
  const response = await host.RpcAsync<{ output?: RpcOutput<M> }>(
    RPC_ID,
    method,
    input,
    optionsOf(target)
  );
  if (!response.ok) throw failure(response, `rpc ${method}`);
  return response.json?.output as RpcOutput<M>;
}
