import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

// Runs the BUILT window half (`dist/gui`) the way OpenCode Desktop does: `init.js` evaluated as
// CommonJS with a `require` that hands out the two modules the app provides, without the globals
// the app's engine lacks, then its setup under a window context. The context, its services and
// the node builders are fakes that record what the window asks of the app and keep the app's
// rules a mistake would trip over: a memo with an unchanged version is not built again, a store
// or a capability the manifest does not declare is refused, and a message comes from the built
// English catalog. Nothing here draws: a render returns the node tree, which the helpers at the
// end read and press.

const folder = new URL('../../dist/gui/', import.meta.url);

/** A file of the built plugin folder, as text. */
function built(name) {
  return readFileSync(new URL(name, folder), 'utf8');
}

/** The built manifest's fields the fakes enforce. */
function readManifest() {
  const toml = built('plugin.toml');
  const field = (name) => toml.match(new RegExp(`^${name} = "([^"]*)"`, 'm'))?.[1];
  const capabilities = toml.match(/^capabilities = \[([^\]]*)\]/m)?.[1] ?? '';
  return {
    id: field('id'),
    contract: field('contract'),
    entry: field('entry'),
    capabilities: [...capabilities.matchAll(/"([^"]+)"/g)].map((match) => match[1]),
    stores: [...toml.matchAll(/\[\[stores\]\]\s+name = "([^"]+)"\s+scope = "([^"]+)"/g)].map(
      (match) => ({ name: match[1], scope: match[2] })
    )
  };
}

/** The plugin id the app gives the window: the manifest's, which is the server plugin's. */
export const PLUGIN_ID = 'opencode-super-sessions';

/** The key of the app's own server. */
export const LOCAL = 'local';

// Globals of Node.js that the app's engine does not have (read in OpenCode Desktop 2.6.4). The
// bundle is evaluated with each of them undefined, so window code that reaches for one fails
// here as it would in the app.
const MISSING = [
  'Proxy',
  'Reflect',
  'Intl',
  'globalThis',
  'global',
  'self',
  'window',
  'document',
  'navigator',
  'process',
  'fetch',
  'queueMicrotask',
  'setImmediate',
  'performance',
  'localStorage',
  'sessionStorage',
  'requestAnimationFrame',
  'WeakRef'
];

/**
 * The engine's `Symbol`: only the well-known symbols the language itself reads. Making one, or
 * asking the registry for one, throws.
 */
function engineSymbol() {
  const refuse = () => {
    throw new TypeError("The app's engine cannot make a Symbol");
  };
  return Object.assign(refuse, {
    iterator: Symbol.iterator,
    asyncIterator: Symbol.asyncIterator,
    toPrimitive: Symbol.toPrimitive,
    toStringTag: Symbol.toStringTag
  });
}

const GLOBALS = [
  'require',
  'module',
  'exports',
  'task',
  'console',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'Symbol',
  ...MISSING
];
let compiled;

/** The entry script as a function of the globals the app gives it, compiled once. */
function entry() {
  compiled ??= new Function(...GLOBALS, built(readManifest().entry));
  return compiled;
}

/** Polls `read` until it returns something truthy, failing after 5 seconds. */
export async function until(read, what = 'condition') {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await sleep(5);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Lets the promises and zero-delay timers under way settle. */
export async function settle(rounds = 5) {
  for (let round = 0; round < rounds; round++) await sleep(0);
}

/**
 * The failure a handler throws to answer a request with an error body, as the server answers an
 * RPC error: `{ type, message, data }` with an error status.
 */
export function failure(type, message = type, data = undefined, status = 400) {
  return Object.assign(new Error(message), { failure: { type, message, data }, status });
}

/** What the host answers for an RPC on a server that runs no server half of the plugin. */
export function rpcUnavailable() {
  return failure('rpc.unavailable', 'RPC is unavailable', undefined, 404);
}

/** A signal as the app's: `Fire` calls the connected callbacks in order and moves `Version`. */
function createSignal(onFire) {
  const connected = new Set();
  let version = 0;
  const signal = {
    Connect(callback) {
      const entry = { callback };
      connected.add(entry);
      return {
        get Connected() {
          return connected.has(entry);
        },
        Disconnect: () => void connected.delete(entry)
      };
    },
    Once(callback) {
      const connection = signal.Connect((...args) => {
        connection.Disconnect();
        callback(...args);
      });
      return connection;
    },
    Wait: () =>
      new Promise((resolve) => {
        signal.Once((...args) => resolve(args.length > 1 ? args : args[0]));
      }),
    Fire(...args) {
      version++;
      // A copy: a callback may disconnect itself or another one.
      for (const entry of [...connected]) if (connected.has(entry)) entry.callback(...args);
      onFire?.();
    },
    Version: () => version,
    /** How many callbacks are connected, for tests of what a surface leaves behind. */
    connections: () => connected.size
  };
  return signal;
}

/** One node a builder of `@opencode/ui` returned. */
export class Node {
  /**
   * @param kind The builder's name, such as `row` or `text`.
   * @param props The props of every props object the builder took, merged.
   * @param children The child nodes.
   * @param value The builder's leading value: a text's content, an icon's name, a rich text's
   *   items.
   */
  constructor(kind, props, children, value) {
    this.kind = kind;
    this.props = props;
    this.children = children;
    this.value = value;
  }
}

/**
 * The fake `@opencode/ui`. Every builder returns a {@link Node} from its arguments: plain
 * objects merge into the props, an array holds the children, a node is a child (a fallback), and
 * a leading string or number is the value. `lists` keeps each virtual list's rows by its key, so
 * rows are built again only when the list's `version` or a row's own version changed, as the app
 * does.
 */
function createUi(lists) {
  /** A child as a node: text for a string or a number, nothing for an empty value. */
  const child = (item) =>
    item instanceof Node
      ? [item]
      : typeof item === 'string' || typeof item === 'number'
        ? [new Node('text', {}, [], item)]
        : [];
  // How deep in virtual list rows the builders run. The app builds a list's rows outside the
  // plugin's render, where the nodes that act for their plugin refuse to draw
  // (packages/desktop/apps/desktop/src/plugin_host/services/images.rs:398, services/video.rs:308,
  // ui/shader.rs:43 and ui/surface.rs:211 at v2.6.4).
  let inRow = 0;
  const RENDER_ONLY = new Set(['image', 'video', 'shader', 'surface']);
  /** The node of a builder call. */
  const build = (kind, args) => {
    if (inRow > 0 && RENDER_ONLY.has(kind)) {
      throw new Error(`ui.${kind}: ui.${kind} draws only while a plugin renders`);
    }
    const props = {};
    const children = [];
    let value;
    args.forEach((arg, index) => {
      if (Array.isArray(arg)) {
        if (kind === 'rich' && index === 0) value = arg;
        else children.push(...arg.flatMap(child));
      } else if (arg instanceof Node) children.push(arg);
      else if (typeof arg === 'object' && arg !== null) Object.assign(props, arg);
      else if (index === 0 && (typeof arg === 'string' || typeof arg === 'number')) value = arg;
    });
    if (kind === 'virtualList') children.push(...rows(props));
    return new Node(kind, props, children, value);
  };
  /** A virtual list's rows, from the last render when their versions still hold. */
  const rows = (props) => {
    const key = props.key ?? '';
    const known = lists.get(key);
    const fresh = known !== undefined && known.version === props.version;
    const built = [];
    for (let index = 0; index < props.count; index++) {
      const version = props.rowVersions?.[index];
      const rowKey = props.rowKey?.(index) ?? String(index);
      const kept = fresh ? known.rows.get(rowKey) : undefined;
      let row = kept !== undefined && kept.version === version ? kept : undefined;
      if (row === undefined) {
        inRow++;
        try {
          row = { version, node: props.renderRow(index) };
        } finally {
          inRow--;
        }
      }
      built.push([rowKey, row]);
    }
    lists.set(key, { version: props.version, rows: new Map(built) });
    return built.flatMap(([, row]) => child(row.node));
  };
  const each = new Map();
  const special = {
    hex: (color) => {
      if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) {
        throw new Error(`ui.hex takes #rrggbb or #rrggbbaa, not ${color}`);
      }
      return color.toLowerCase();
    },
    each: (items, key, version, build) =>
      items.map((item, index) => {
        const id = typeof key === 'function' ? key(item, index) : item[key];
        const at = typeof version === 'function' ? version(item, index) : item[version];
        const known = each.get(id);
        if (known !== undefined && known.version === at) return known.node;
        const node = build(item, index);
        each.set(id, { version: at, node });
        return node;
      })
  };
  return new Proxy(special, {
    get: (target, name) =>
      name in target || typeof name !== 'string'
        ? target[name]
        : (...args) => {
            // The app takes the prop without a word and never runs it (OpenCode Desktop 2.6.7).
            if (name === 'frame' && args[0]?.onDrag !== undefined) {
              throw new Error('ui.frame never runs onDrag; put it on a ui.box');
            }
            return build(name, args);
          }
  });
}

/** The routes a test did not answer that every window call needs, so no test repeats them. */
const DEFAULT_HTTP = {
  // A listed plugin: the window's RPC does not wait for a cold Location.
  'GET /api/plugin': () => ({ data: [{ id: PLUGIN_ID, features: { server: true, rpc: true } }] }),
  // Every directory resolves.
  'GET /api/location': (request) => ({ directory: request.directory ?? '/' }),
  // No project has a name or an icon of its own.
  'GET /api/project': () => [],
  // No background job runs.
  'GET /api/experimental/job': () => ({ data: [] }),
  // No session has messages.
  'GET /api/session/:id/message': () => ({ data: [] })
};

/** Whether a route pattern such as `GET /api/session/:id` takes a request; its `:name` parts. */
function matchRoute(pattern, method, path) {
  const [verb, route] = pattern.split(' ');
  if (verb !== method) return undefined;
  const wanted = route.split('/');
  const given = path.split('/');
  if (wanted.length !== given.length) return undefined;
  const params = {};
  for (let index = 0; index < wanted.length; index++) {
    if (wanted[index].startsWith(':')) {
      params[wanted[index].slice(1)] = decodeURIComponent(given[index]);
    } else if (wanted[index] !== given[index]) return undefined;
  }
  return params;
}

/**
 * A fake OpenCode Desktop window for the built window half.
 *
 * `options`:
 * - `options`: the plugin's options from `opencode.json`, which the window gets as `ctx.options`.
 * - `servers`: the listed servers (`{ key, name, state, isLocal }`); the app's own by default.
 * - `origin`: the key of the server the app fetched this copy of the window half from. The app
 *   confines such a copy to that server, and so does the fake one, as OpenCode Desktop 2.6.7
 *   does (`reachableEvents` in src/host/gui.ts has the source lines): only that server is
 *   listed, another server's sessions read as none, a request to another server resolves not
 *   `ok` with status 0, and asking for every server's events or opening a tab on another server
 *   throws. Without it the copy is the one on this machine's disk, which reaches every server.
 * - `sessions`: the sessions the app knows (`Session` of the app's API; `serverId` defaults to
 *   the app's own server, `busy` to false).
 * - `routed`: the id of the session the window shows, which gets a tab.
 * - `current`: the key of the server the app works with (`Servers.Current`). Defaults to the
 *   routed session's. While it differs from the routed session's, a composer pill gets an empty
 *   `directory`, as the app passes one.
 * - `tabs`: the ids of the other sessions with a tab.
 * - `http`: answers to `Server.RequestAsync` by route, such as `'GET /api/session/:id'`. A
 *   handler gets `{ method, path, query, params, body, server, directory, timeout }` and returns
 *   the JSON body (undefined answers 204), or throws {@link failure}.
 * - `running`: the ids of the sessions a server runs, by its key, where they differ from the
 *   `busy` of the app's copies.
 * - `rpc`: answers to the server plugin's RPC by method; a handler gets `(input, request)`.
 *   `false` answers every method as a server without the server half does.
 * - `stores`: the stored values of the plugin's stores, by name.
 * - `dark`: the color scheme renders see. Defaults to true.
 * - `links`: decides what `Links.Open` answers, as a pane that takes the link would.
 * - `replies`: answers to the `Dialog.*Async` questions, in order; an unanswered one resolves
 *   as dismissed.
 * - `platform`: what `App.Platform` answers. Defaults to `linux`.
 * - `sideWidth`: what `Layout.SideWidth` answers before a resize. Defaults to 816.
 * - `contextLimit`: the context window `Models.Get` answers for every model; none by default.
 * - `fakeTimers`: timers the window starts with a delay, and every interval, wait for
 *   `app.advance(ms)` instead of real time, so a test of a debounce or a heartbeat never sleeps.
 *   Zero-delay ones (`task.defer`, `task.spawn`) still run on their own, and `Date.now` is real.
 *
 * `servers` entries may carry `health` (`ServerHealth`, or null for no check yet), which
 * `Servers.Health` answers. `app.setServers(list)` replaces the list and fires `Servers.Changed`.
 *
 * A request or an RPC without a handler answers an error and is listed in `unhandled`. Everything
 * the window does is recorded: `requests` (HTTP and RPC, in order), `opened` (`Tabs.Open`
 * specs), `closed` (tab ids), `external` (URLs the system browser got), `linked` (`Links.Open`
 * links), `copied`, `toasts`, `asked` (the `Dialog.*Async` questions), `layout` (panel calls), `resized` (`Layout.ResizeSide` widths) and
 * `redraws` (how often a signal of the window asked for one).
 */
export function createApp(options = {}) {
  const manifest = readManifest();
  const catalog = JSON.parse(built('locales/en.json'));
  let servers = options.servers ?? [
    { key: LOCAL, name: 'This machine', state: 'ready', isLocal: true }
  ];
  const sessions = new Map();
  const tabs = [];
  const panels = new Map();
  const sideWidths = new Map();
  const stores = new Map();
  const memory = new Map();
  const contributions = [];
  const memos = new Map();
  const lists = new Map();
  const timers = new Set();
  const events = [];
  const abort = new AbortController();
  let routed;
  let dialog;
  let disposed = false;
  const origin = options.origin;
  /** Whether this copy of the window half may reach a server. */
  const reaches = (server) => origin === undefined || server === origin;
  /** The server a call that names none goes to. */
  const defaultServer = () => origin ?? LOCAL;

  const app = {
    manifest,
    requests: [],
    unhandled: [],
    opened: [],
    closed: [],
    external: [],
    linked: [],
    copied: [],
    toasts: [],
    asked: [],
    layout: [],
    resized: [],
    replies: options.replies ?? [],
    redraws: 0,
    dark: options.dark ?? true,
    http: { ...options.http },
    rpc: options.rpc === false ? false : { ...options.rpc }
  };

  /** The key sessions and panel states are kept under: sessions are unique per server only. */
  const sessionKey = (server, id) => `${server}\n${id}`;
  /** A session by id, on a server when one is named. */
  const findSession = (id, server) => {
    if (server !== undefined) return sessions.get(sessionKey(server, id));
    for (const session of sessions.values()) if (session.id === id) return session;
    return undefined;
  };
  /** The tab of a session, if it has one. */
  const tabOf = (id) => tabs.find((tab) => tab.sessionId === id);
  /** Adds a tab for a session the app knows. */
  const addTab = (session) => {
    const tab = {
      id: `tab-${session.serverId}-${session.id}`,
      kind: 'session',
      title: session.title,
      server: session.serverId,
      directory: session.directory,
      sessionId: session.id,
      active: false
    };
    tabs.push(tab);
    return tab;
  };

  // Timers with a delay under fake timers: each waits in `due` until `advance` reaches it.
  const due = new Map();
  let clock = 0;
  let dueIds = 0;
  /** A delayed timer under fake timers; `every` repeats it. */
  const fake =
    (every) =>
    (callback, ms = 0, ...args) => {
      const handle = { id: ++dueIds };
      due.set(handle, {
        at: clock + Math.max(0, ms),
        every: every ? Math.max(1, ms) : undefined,
        callback,
        args
      });
      return handle;
    };

  // Timers the window starts end with it, and never keep the test process alive.
  const track = (start, stop) => ({
    start: (callback, ms, ...args) => {
      // Zero-delay timeouts (task.defer, task.spawn) still run on their own.
      if (options.fakeTimers && (start === setInterval || (ms ?? 0) > 0)) {
        return fake(start === setInterval)(callback, ms, ...args);
      }
      const handle = start(
        (...given) => {
          if (start === setTimeout) timers.delete(handle);
          if (!disposed) callback(...given);
        },
        ms,
        ...args
      );
      handle.unref();
      timers.add(handle);
      return handle;
    },
    stop: (handle) => {
      if (due.delete(handle)) return;
      timers.delete(handle);
      stop(handle);
    }
  });
  const timeout = track(setTimeout, clearTimeout);
  const interval = track(setInterval, clearInterval);

  const task = {
    signal: abort.signal,
    spawn: (callback, ...args) => timeout.start(() => callback(...args), 0),
    defer: (callback, ...args) => timeout.start(() => callback(...args), 0),
    delay: (seconds, callback, ...args) => timeout.start(() => callback(...args), seconds * 1000),
    wait: (seconds = 0) => sleep(seconds * 1000).then(() => seconds),
    cancel: (handle) => timeout.stop(handle)
  };

  /** A signal of the app's, which redraws nothing by itself. */
  const appSignal = () => createSignal();
  /** A signal the window made, whose `Fire` asks for a redraw. */
  const windowSignal = () =>
    createSignal(() => {
      app.redraws++;
    });

  const Sessions = {
    // Without a server the app reads its active one only (plugin_host/services/session.rs:51-60
    // at v2.6.4).
    Get: (id, server) => {
      const from = server || (origin ?? routed?.serverId ?? LOCAL);
      return reaches(from) ? (findSession(id, from) ?? null) : null;
    },
    List: (filter = {}) =>
      [...sessions.values()].filter(
        (session) =>
          (origin === undefined
            ? filter.server === '*' || session.serverId === (filter.server ?? LOCAL)
            : session.serverId === origin && (filter.server ?? origin) === origin) &&
          (filter.directory === undefined || session.directory === filter.directory)
      ),
    Routed: () => (routed !== undefined && reaches(routed.serverId) ? routed : null),
    Open: () => tabs.flatMap((tab) => findSession(tab.sessionId, tab.server) ?? []),
    SetOwner: () => {},
    Changed: appSignal(),
    RoutedChanged: appSignal()
  };

  const Tabs = {
    List: () => tabs.map((tab) => ({ ...tab })),
    Open(spec = {}) {
      if (spec.server !== undefined && !reaches(spec.server)) {
        throw new Error('Remote plugin cannot target another server');
      }
      app.opened.push({ ...spec });
      const session =
        spec.sessionId === undefined ? undefined : findSession(spec.sessionId, spec.server);
      if (session === undefined) return null;
      const tab = tabOf(session.id) ?? addTab(session);
      Tabs.Changed.Fire();
      if (spec.focus !== false) app.route(session.id, session.serverId);
      return tab.id;
    },
    Focus(id) {
      const tab = tabs.find((item) => item.id === id);
      if (tab?.sessionId !== undefined) app.route(tab.sessionId, tab.server);
    },
    Close(id) {
      const index = tabs.findIndex((tab) => tab.id === id);
      if (index === -1) return;
      app.closed.push(id);
      const [tab] = tabs.splice(index, 1);
      Tabs.Changed.Fire();
      if (routed?.id === tab.sessionId) app.route(undefined);
    },
    Move: () => {},
    Changed: appSignal()
  };

  /** A panel's state in a session; a panel no test opened is listed, as a pinned tab is. */
  const panelState = (panelId, sessionId = routed?.id) =>
    panels.get(`${panelId}\n${sessionId}`) ?? 'listed';
  /** Records a panel call and sets the panel's state in its session. */
  const setPanel = (call, panelId, given = {}, state) => {
    const sessionId = given.sessionId ?? routed?.id;
    app.layout.push({ call, panelId, ...given });
    panels.set(`${panelId}\n${sessionId}`, state);
  };
  const Layout = {
    // A `select` open shows the tab's pane even in the background (`show_side_tab`).
    OpenPanel: (panelId, given) =>
      setPanel(
        'open',
        panelId,
        given,
        given?.background === true && given.mode !== 'select' ? 'listed' : 'visible'
      ),
    TogglePanel: (panelId, given) =>
      setPanel(
        'toggle',
        panelId,
        given,
        panelState(panelId, given?.sessionId) === 'visible' ? 'closed' : 'visible'
      ),
    ClosePanel: (panelId, given) => setPanel('close', panelId, given, 'closed'),
    // The region hides; the tab stays the selected one of its strip.
    HidePanel: (panelId, given) => setPanel('hide', panelId, given, 'selected'),
    PanelState: panelState,
    // The app's default split leaves the side region what a 600-point chat leaves of a
    // 1440-point window; a resize keeps the routed session's width, as a drag does.
    SideWidth: () => sideWidths.get(routed?.id) ?? options.sideWidth ?? 816,
    ResizeSide(width) {
      app.resized.push(width);
      sideWidths.set(routed?.id, width);
    },
    Narrow: () => false,
    RegionOpen: (sessionId) =>
      [...panels].some(([key, state]) => key.endsWith(`\n${sessionId}`) && state === 'visible'),
    OpenSettings: (pageId) => void app.layout.push({ call: 'settings', pageId }),
    OpenProject: (serverKey, title) => void app.layout.push({ call: 'project', serverKey, title }),
    NewDraft: (directory, prompt) => void app.layout.push({ call: 'draft', directory, prompt }),
    OpenDraft: (spec) => void app.layout.push({ call: 'draft', ...spec })
  };

  /** Answers a `Dialog.*Async` question from `replies`, or as dismissed. */
  const ask = (kind, spec, dismissed) => {
    app.asked.push({ kind, ...spec });
    return Promise.resolve(app.replies.length > 0 ? app.replies.shift() : dismissed);
  };
  const Dialog = {
    Open(id, data) {
      const spec = live('dialog').find((item) => item.spec.id === id);
      if (spec === undefined) throw new Error(`Dialog.Open: the window added no dialog ${id}`);
      // A dialog opens as a new surface: nothing of its last one is kept.
      memos.delete(spec);
      dialog = { id, data, contribution: spec };
    },
    Close() {
      const open = dialog;
      dialog = undefined;
      open?.contribution.spec.onDismiss?.();
    },
    IsOpen: (id) => dialog?.id === id,
    AnyOpen: () => dialog !== undefined,
    ConfirmAsync: (spec) => ask('confirm', spec, false),
    AlertAsync: (spec) => ask('alert', spec, undefined),
    PromptAsync: (spec) => ask('prompt', spec, null),
    SelectAsync: (spec) => ask('select', spec, null)
  };
  // One popover at a time, as the app shows them, over the open dialog.
  let popover;
  const Popover = {
    Open(spec) {
      const item = live('popover').find((entry) => entry.spec.id === spec.id);
      if (item === undefined)
        throw new Error(`Popover.Open: the window added no popover ${spec.id}`);
      memos.delete(item);
      popover = { spec, contribution: item };
    },
    Close() {
      popover = undefined;
    },
    IsOpen: (id) => popover !== undefined && (id === undefined || popover.spec.id === id)
  };

  /** Whether the manifest lets the window send a request that changes something. */
  const mayWrite = (...capabilities) =>
    capabilities.some((capability) => manifest.capabilities.includes(capability));
  /** The app's answer for a handler's outcome. */
  const respond = async (run) => {
    try {
      const body = await run();
      return body === undefined
        ? { ok: true, status: 204, text: '' }
        : { ok: true, status: 200, json: structuredClone(body), text: JSON.stringify(body) };
    } catch (error) {
      // The app's requests never reject: a handler that broke answers as a failing server
      // does, and the test sees it in `unhandled`.
      if (error?.failure === undefined) {
        app.unhandled.push(`handler threw: ${error?.message ?? error}`);
        return { ok: false, status: 500, text: '', error: String(error?.message ?? error) };
      }
      return {
        ok: false,
        status: error.status,
        json: structuredClone(error.failure),
        text: JSON.stringify(error.failure),
        error: error.message
      };
    }
  };
  /** The answer when no handler takes a request, which the test lists in `unhandled`. */
  const unhandled = (what) => {
    app.unhandled.push(what);
    return {
      ok: false,
      status: 501,
      json: { type: 'harness.unhandled', message: `The fake app has no answer for ${what}` },
      text: '',
      error: `The fake app has no answer for ${what}`
    };
  };
  /** The answer when the manifest lacks the capability a request needs. */
  const refused = (what) => ({
    ok: false,
    status: 0,
    text: '',
    error: `${what} needs a capability the manifest does not declare`
  });

  /** The answer to a request a copy fetched from one server sends to another. */
  const outOfReach = (server) => ({
    ok: false,
    status: 0,
    text: '',
    error: `Remote plugin cannot target server "${server}"`
  });

  const Server = {
    async RequestAsync(method, url, body, given = {}) {
      const [path, search = ''] = url.split('?');
      const query = Object.fromEntries(
        search
          .split('&')
          .filter(Boolean)
          .map((pair) => pair.split('=').map((part) => decodeURIComponent(part)))
      );
      const request = {
        kind: 'http',
        method,
        path,
        query,
        body: body === undefined ? undefined : structuredClone(body),
        server: given.server ?? defaultServer(),
        directory: given.directory,
        timeout: given.timeout
      };
      app.requests.push(request);
      await sleep(0);
      if (!reaches(request.server)) return outOfReach(request.server);
      if (method !== 'GET' && method !== 'HEAD' && !mayWrite('server-write')) {
        return refused(`${method} ${path}`);
      }
      // Before the tests' own `/api/session/:id`, which it would match as an id. The server runs
      // what the app's copies say, unless `running` says otherwise.
      if (method === 'GET' && path === '/api/session/active') {
        const ids =
          options.running?.(request.server) ??
          [...sessions.values()]
            .filter((session) => session.serverId === request.server && session.busy)
            .map((session) => session.id);
        return respond(() => ({ data: Object.fromEntries(ids.map((id) => [id, {}])) }));
      }
      for (const routes of [app.http, DEFAULT_HTTP]) {
        for (const [pattern, handler] of Object.entries(routes)) {
          const params = matchRoute(pattern, method, path);
          if (params !== undefined) return respond(() => handler({ ...request, params }));
        }
      }
      return unhandled(`${method} ${path}`);
    },
    async RpcAsync(rpcId, method, input, given = {}) {
      const request = {
        kind: 'rpc',
        rpcId,
        method,
        input: input === undefined ? undefined : structuredClone(input),
        server: given.server ?? defaultServer(),
        directory: given.directory,
        timeout: given.timeout
      };
      app.requests.push(request);
      await sleep(0);
      if (!reaches(request.server)) return outOfReach(request.server);
      if (!mayWrite('server-write', 'server-rpc')) return refused(`rpc ${method}`);
      if (app.rpc === false || rpcId !== PLUGIN_ID) {
        return respond(() => {
          throw rpcUnavailable();
        });
      }
      const handler = app.rpc[method];
      if (handler === undefined) return unhandled(`rpc ${method}`);
      return respond(async () => {
        const output = await handler(request.input, request);
        // The server answers `{}` for a method that returns nothing.
        return output === undefined ? {} : { output };
      });
    },
    OnEvent(prefix, given = {}) {
      if (origin !== undefined && given.allServers === true) {
        throw new Error('Remote plugin cannot subscribe to events from another server');
      }
      const signal = appSignal();
      events.push({ prefix, allServers: given.allServers === true, signal });
      return signal;
    },
    EncodeUri: (text) => encodeURIComponent(text),
    Version: () => '2.6.4',
    IsLocal: () => true,
    IsLive: () => true,
    CanWrite: () => true,
    Invalidate: () => {},
    Connected: appSignal()
  };

  /** The server the app works with: `options.current`, else the routed session's. */
  const currentServer = () => options.current ?? routed?.serverId ?? LOCAL;

  const Servers = {
    List: () =>
      servers
        .filter((server) => reaches(server.key))
        .map(({ health: _health, ...server }) => ({
          name: server.key,
          state: 'ready',
          isLocal: server.key === LOCAL,
          current: server.key === currentServer(),
          ...server
        })),
    Current: () => (reaches(currentServer()) ? currentServer() : null),
    Health: (key) => {
      if (!reaches(key)) return null;
      const health = servers.find((server) => server.key === key)?.health;
      return health === undefined || health === null ? null : { ...health };
    },
    // Refused without the `servers` capability
    // (packages/desktop/apps/desktop/src/plugin_host/services/session_peer.rs:415 at v2.6.4).
    Connect: () => {
      if (!manifest.capabilities.includes('servers')) {
        throw new Error(
          `Servers.Connect: plugin "${manifest.id}" does not declare required capability "servers" in plugin.toml`
        );
      }
    },
    Endpoint: () => null,
    Changed: appSignal()
  };

  /** A message of the built English catalog, as `I18n.T` reads one. */
  const translate = (key, args = {}) => {
    const plural =
      typeof args.count === 'number' ? `${key}.${args.count === 1 ? 'one' : 'other'}` : undefined;
    const message =
      (plural === undefined ? undefined : catalog[plural]) ??
      (plural === undefined ? undefined : catalog[`${key}.other`]) ??
      catalog[key];
    if (message === undefined) throw new Error(`The built catalog has no message ${key}`);
    return message.replace(/\{\{(\w+)\}\}/g, (_, name) => String(args[name] ?? ''));
  };
  const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
  const DATE_STYLES = {
    time: { hour: 'numeric', minute: '2-digit' },
    monthDay: { month: 'short', day: 'numeric' },
    monthDayYear: { month: 'short', day: 'numeric', year: 'numeric' },
    dateTime: { dateStyle: 'medium', timeStyle: 'short' },
    monthDayTime: { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
    monthDayYearTime: {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }
  };
  const I18n = {
    T: translate,
    Has: (key) => key in catalog,
    Locale: () => ({ id: 'en', tag: 'en-US', name: 'English', direction: 'ltr' }),
    Direction: () => 'ltr',
    Plural: (count) => (count === 1 ? 'one' : 'other'),
    Number: (value, format = {}) =>
      new Intl.NumberFormat('en-US', {
        style: format.style ?? 'decimal',
        notation: format.notation ?? 'standard',
        ...(format.style === 'currency' ? { currency: format.currency ?? 'USD' } : {}),
        maximumFractionDigits:
          format.maxFraction ??
          (format.notation === 'compact' || format.style === 'percent'
            ? 0
            : format.style === 'currency'
              ? 2
              : 3)
      }).format(value),
    Date: (ms, style) => {
      const format = DATE_STYLES[style];
      if (format === undefined) throw new Error(`The fake I18n.Date has no style ${style}`);
      return new Intl.DateTimeFormat('en-US', format).format(ms);
    },
    RelativeTime: (value, unit) => relative.format(value, unit),
    RelativeDay: (days) => ({ 0: 'today', '-1': 'yesterday', 1: 'tomorrow' })[days] ?? null,
    List: (items) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items),
    Changed: appSignal()
  };

  /** A stored value: a copy goes in and a copy comes out, as through the app's storage. */
  const storeValue = (values, name, fallback) => {
    let value = values.get(name);
    if (value === undefined) {
      value = { current: structuredClone(fallback), version: 0, Changed: appSignal() };
      values.set(name, value);
    }
    const held = value;
    return {
      Get: () => structuredClone(held.current),
      Set(next) {
        held.current = structuredClone(next);
        held.version++;
        held.Changed.Fire(structuredClone(next));
      },
      Version: () => held.version,
      Changed: held.Changed
    };
  };
  for (const [name, current] of Object.entries(options.stores ?? {})) {
    stores.set(name, { current: structuredClone(current), version: 0, Changed: appSignal() });
  }
  const Store = {
    Value(name, fallback) {
      if (!manifest.stores.some((store) => store.name === name && store.scope === 'global')) {
        throw new Error(`Store.Value: the manifest declares no global store ${name}`);
      }
      return storeValue(stores, name, fallback);
    },
    Memory: (name, initial) => storeValue(memory, name, initial)
  };

  /**
   * The app's published commands: the window's own under `<plugin>.<id>`, each bound to its
   * `bind` unless `options.keybinds` names another binding (null for none) for its published id.
   */
  const Commands = {
    Run(id, input) {
      const spec = live('command').find((item) => `${manifest.id}.${item.spec.id}` === id)?.spec;
      if (spec === undefined) return false;
      spec.run(input);
      return true;
    },
    Keybind(id) {
      if (options.keybinds !== undefined && id in options.keybinds) return options.keybinds[id];
      const spec = live('command').find((item) => `${manifest.id}.${item.spec.id}` === id)?.spec;
      return spec?.bind ?? null;
    }
  };

  let ids = 0;
  const services = {
    App: {
      Version: '2.6.4',
      Channel: 'prod',
      Platform: options.platform ?? 'linux',
      Route: () =>
        routed === undefined ? { kind: 'home' } : { kind: 'session', sessionId: routed.id }
    },
    Commands,
    Sessions,
    Tabs,
    Layout,
    Dialog,
    Popover,
    // Every model has the context window `options.contextLimit` gives, none by default.
    Models: {
      Get: () => (options.contextLimit === undefined ? {} : { contextLimit: options.contextLimit }),
      Changed: appSignal()
    },
    Server,
    Servers,
    I18n,
    Store,
    Links: {
      Open(link) {
        const handled = options.links?.(link) ?? false;
        app.linked.push({ ...link, handled });
        return handled;
      },
      Exists: () => false
    },
    System: {
      CopyText: (text) => void app.copied.push(text),
      OpenExternal: (url) => void app.external.push(url),
      Now: () => Date.now(),
      RandomId: () => `id-${++ids}`,
      UtcOffset: () => 0
    },
    Toast: {
      Show: (spec) => void app.toasts.push({ ...spec }),
      Info: (title, description) => void app.toasts.push({ variant: 'info', title, description }),
      Success: (title, description) =>
        void app.toasts.push({ variant: 'success', title, description }),
      Error: (title, description) => void app.toasts.push({ variant: 'error', title, description })
    }
  };
  // The services the app hands an installed plugin only when its manifest declares a capability
  // (`required_capability`, packages/desktop/crates/opencode-plugin-spec/src/generated/
  // services.rs:901-915 at v2.6.4). A `--plugin-dir` run of the real app grants every capability
  // (`from_manifest`, crates/opencode-plugin-runtime/src/capabilities.rs:53-60), so only these
  // fakes refuse one as a user's app does. Add a fake for such a service only with its capability
  // in `plugin.toml`.
  const SERVICE_CAPABILITY = {
    Http: 'network',
    WebSocket: 'network',
    Process: 'process',
    Askpass: 'process',
    Terminal: 'terminal',
    Browser: 'embeds',
    Embeds: 'embeds',
    Power: 'power',
    Windows: 'windows',
    Secrets: 'secrets'
  };
  /** Fails with the name of what a fake lacks, instead of an undefined call somewhere later. */
  const strict = (what, target) =>
    new Proxy(target, {
      get(object, name) {
        const capability = what === 'services' ? SERVICE_CAPABILITY[name] : undefined;
        if (capability !== undefined && !manifest.capabilities.includes(capability)) {
          // The app's own words (`denied_error`, capabilities.rs:176-181).
          throw new Error(
            `${name}: plugin "${manifest.id}" does not declare required capability "${capability}" in plugin.toml`
          );
        }
        if (name in object || typeof name !== 'string' || name === 'then') return object[name];
        throw new Error(`The fake app has no ${what}.${name}; add it to test/gui/harness.mjs`);
      }
    });
  for (const name of Object.keys(services)) services[name] = strict(name, services[name]);

  /** Records a contribution of the window, whose id must be its kind's only one. */
  const add = (kind) => (spec) => {
    if (live(kind).some((item) => item.spec.id === spec.id)) {
      throw new Error(`The window added the ${kind} ${spec.id} twice`);
    }
    const contribution = { kind, spec, withdrawn: false };
    contributions.push(contribution);
    return {
      Withdraw: () => {
        contribution.withdrawn = true;
      },
      Refresh: () => {}
    };
  };
  /** The contributions of a kind the window has not withdrawn. */
  const live = (kind) => contributions.filter((item) => item.kind === kind && !item.withdrawn);
  /** One contribution by kind and id. */
  const one = (kind, id) => {
    const found = live(kind).find((item) => item.spec.id === id);
    if (found === undefined) throw new Error(`The window added no ${kind} ${id}`);
    return found;
  };

  const editors = [];
  const ctx = strict('ctx', {
    id: manifest.id,
    half: 'window',
    contract: manifest.contract,
    options: structuredClone(options.options ?? {}),
    services: strict('services', services),
    GetService: (name) => strict('services', services)[name],
    CreateSignal: windowSignal,
    CreateEditor(initial = '') {
      let text = initial;
      let version = 0;
      let focused = false;
      const editor = {
        Text: () => text,
        SetText(next) {
          if (next === text) return;
          text = next;
          version++;
          editor.Changed.Fire(text);
        },
        Version: () => version,
        Focus() {
          focused = true;
          editor.FocusChanged.Fire(true);
        },
        Blur() {
          focused = false;
          editor.FocusChanged.Fire(false);
        },
        Focused: () => focused,
        SelectAll: () => {},
        Changed: windowSignal(),
        Submitted: windowSignal(),
        FocusChanged: windowSignal(),
        KeyPressed: windowSignal()
      };
      editors.push(editor);
      return editor;
    },
    BindHotState: () => {},
    AddCommand: add('command'),
    AddPanel: add('panel'),
    AddMenuItem: add('menuItem'),
    AddComposerPill: add('pill'),
    AddSlot: add('slot'),
    AddDialog: add('dialog'),
    AddPopover: add('popover'),
    AddSetting: add('setting'),
    // The app drops a theme value that is not a hex color without a word (`resolve_theme_variant`
    // in packages/desktop/crates/opencode-plugin-runtime/src/theme.rs:95 at v2.6.4), so the token
    // keeps the color under it. Refused here, where it would otherwise show nowhere.
    AddTheme(spec) {
      for (const scheme of ['light', 'dark']) {
        for (const group of ['seeds', 'palette', 'overrides', 'v2Overrides']) {
          for (const [token, value] of Object.entries(spec[scheme]?.[group] ?? {})) {
            if (!/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
              throw new Error(
                `The theme ${spec.id} gives ${scheme} ${token} the value ${value}, which the app drops`
              );
            }
          }
        }
      }
      return add('theme')(spec);
    },
    Disposing: appSignal()
  });

  /**
   * Renders one contribution: its memos keep what they built while their version holds, and a
   * memo key used twice in one render fails, as the app tells them apart by key only.
   */
  const render = (contribution, run) => {
    let cache = memos.get(contribution);
    if (cache === undefined) {
      cache = new Map();
      memos.set(contribution, cache);
    }
    const seen = new Set();
    const view = {
      dark: app.dark,
      reducedMotion: false,
      Memo(key, version, build) {
        if (seen.has(key)) throw new Error(`view.Memo: the key ${key} is used twice in a render`);
        seen.add(key);
        const known = cache.get(key);
        if (known !== undefined && known.version === version) return known.node;
        const node = build() ?? null;
        cache.set(key, { version, node });
        return node;
      },
      Handler: (callback) => callback
    };
    return run(view) ?? null;
  };

  Object.assign(app, {
    ctx,
    services,
    /** Runs the window's setup. Call it once, after the first sessions are in. */
    start() {
      const module = { exports: {} };
      const provided = {
        '@opencode/ui': createUi(lists),
        '@opencode/plugin': {
          contract: manifest.contract,
          defineWindow: (setup) => ({ half: 'window', setup }),
          defineApp: (setup) => ({ half: 'app', setup })
        }
      };
      const require = (name) => {
        if (name in provided) return provided[name];
        throw new Error(`The window requires ${name}, which the app does not provide`);
      };
      const given = {
        require,
        module,
        exports: module.exports,
        task,
        console,
        setTimeout: timeout.start,
        clearTimeout: timeout.stop,
        setInterval: interval.start,
        clearInterval: interval.stop,
        Symbol: engineSymbol()
      };
      entry()(...GLOBALS.map((name) => given[name]));
      const half = module.exports;
      if (half?.half !== 'window') throw new Error('init.js must export plugin.defineWindow(...)');
      half.setup(ctx);
      return app;
    },
    /** Ends the window as a reload or a close does: `Disposing` fires and its timers stop. */
    dispose() {
      if (disposed) return;
      ctx.Disposing.Fire('unload');
      disposed = true;
      abort.abort();
      for (const handle of timers) {
        clearTimeout(handle);
        clearInterval(handle);
      }
      timers.clear();
      due.clear();
    },
    /** How many timers the window has under way. */
    timers: () => timers.size + due.size,
    /**
     * Under `fakeTimers`, moves the window's clock by `ms` and runs every delayed timer that
     * falls due on the way, in time order, including ones those timers start. `Date.now` does
     * not move.
     */
    advance(ms) {
      if (!options.fakeTimers) throw new Error('advance needs createApp({ fakeTimers: true })');
      const until = clock + ms;
      for (;;) {
        let next;
        for (const [handle, timer] of due) {
          if (timer.at <= until && (next === undefined || timer.at < next[1].at)) {
            next = [handle, timer];
          }
        }
        if (next === undefined || disposed) break;
        const [handle, timer] = next;
        clock = timer.at;
        if (timer.every === undefined) due.delete(handle);
        else timer.at += timer.every;
        timer.callback(...timer.args);
      }
      clock = until;
    },
    /** Adds a session or replaces the app's copy of one, and tells the window. */
    setSession(session) {
      const next = { serverId: LOCAL, busy: false, version: 0, messagesVersion: 0, cost: 0 };
      const known = findSession(session.id, session.serverId ?? LOCAL);
      Object.assign(next, known, session);
      next.version = (known?.version ?? 0) + 1;
      sessions.set(sessionKey(next.serverId, next.id), next);
      if (routed?.id === next.id && routed.serverId === next.serverId) routed = next;
      // The app fires for the server the window works with only (the sweep reads `app.session` in
      // packages/desktop/apps/desktop/src/plugin_host/services/watch/dispatch.rs:105-155 at
      // v2.6.7), and not with the whole record its type names: it leaves out `serverId` and
      // `parentId` among others (`session_data`, services/watch.rs:785-799).
      if (next.serverId !== currentServer()) return next;
      const { id, directory, title, busy, status, version, cost } = next;
      Sessions.Changed.Fire({ id, directory, title, busy, status, version, cost });
      return next;
    },
    /** Replaces the listed servers, as a connection or a health check changing them does. */
    setServers(list) {
      servers = list;
      Servers.Changed.Fire();
    },
    /** Forgets a session, as the app does once its server deleted it. */
    removeSession(id, server = LOCAL) {
      sessions.delete(sessionKey(server, id));
    },
    /** Shows a session in the window, in a tab of its own, or none (Home). */
    route(id, server) {
      const session = id === undefined ? undefined : findSession(id, server);
      if (id !== undefined && session === undefined) {
        throw new Error(`route: the app knows no session ${id}`);
      }
      if (session !== undefined && tabOf(session.id) === undefined) {
        addTab(session);
        Tabs.Changed.Fire();
      }
      for (const tab of tabs) tab.active = tab.sessionId === session?.id;
      routed = session;
      // Nothing routed fires null (`routed_changed_payload`, plugin_host/services/watch.rs:257-260
      // at v2.6.4).
      Sessions.RoutedChanged.Fire(session ?? null);
    },
    /** Opens a tab for a session without showing it. */
    openTab(id, server) {
      const session = findSession(id, server);
      if (session === undefined) throw new Error(`openTab: the app knows no session ${id}`);
      if (tabOf(id) === undefined) addTab(session);
      Tabs.Changed.Fire();
    },
    /** Closes a session's tab, as the user does. */
    closeTab(id) {
      const tab = tabOf(id);
      if (tab !== undefined) Tabs.Close(tab.id);
    },
    /** Sets a panel's state in a session, as the user's own clicks would. */
    setPanelState(panelId, sessionId, state) {
      panels.set(`${panelId}\n${sessionId}`, state);
    },
    /** Delivers a server event to the window's feeds that listen for it. */
    emit(type, data, server = LOCAL) {
      const current = routed?.serverId ?? LOCAL;
      for (const feed of events) {
        if (!type.startsWith(feed.prefix)) continue;
        if (!feed.allServers && server !== (origin ?? current)) continue;
        feed.signal.Fire({ type, data: structuredClone(data), serverId: server });
      }
    },
    /** The stored value of one of the plugin's stores, as the app holds it. */
    stored: (name) => structuredClone(stores.get(name)?.current),
    /** Every contribution of a kind: `command`, `panel`, `slot`, `dialog`, `pill`, `menuItem`. */
    added: (kind) => live(kind).map((item) => item.spec),
    /** The nodes the window draws in a slot, under one `slot` node. */
    slot(at, props = {}) {
      const nodes = live('slot')
        .filter((item) => item.spec.at === at)
        .sort((a, b) => (a.spec.order ?? 0) - (b.spec.order ?? 0))
        .flatMap((item) => render(item, (view) => item.spec.render(view, props)) ?? []);
      return new Node('slot', { at }, nodes);
    },
    /** A panel's content for a session, the routed one by default. */
    panel(id, props = {}) {
      const item = one('panel', id);
      const session = findSession(props.sessionId ?? routed?.id);
      const given = {
        sessionId: session?.id ?? '',
        directory: session?.directory ?? '',
        active: true,
        placement: 'side',
        width: item.spec.width ?? 360,
        height: 800,
        ...props
      };
      return render(item, (view) => item.spec.render(view, given));
    },
    /** The tabs a panel lists in a session's strip. */
    panelTabs(id, sessionId = routed?.id ?? '') {
      return one('panel', id).spec.list?.(sessionId, []) ?? [];
    },
    /** The open dialog: its id, its data and what it draws. Undefined when none is open. */
    dialog() {
      if (dialog === undefined) return undefined;
      const { contribution, id, data } = dialog;
      return {
        id,
        data,
        spec: contribution.spec,
        node: render(contribution, (view) => contribution.spec.render(view, { data }))
      };
    },
    /** The open popover: its spec as opened and what it draws. Undefined when none is open. */
    popover() {
      if (popover === undefined) return undefined;
      const { spec, contribution } = popover;
      return {
        id: spec.id,
        spec,
        node: render(contribution, (view) => contribution.spec.render(view, {}))
      };
    },
    /** A composer pill for a session: what `show` answers, and its menu's nodes. */
    pill(id, props = {}) {
      const item = one('pill', id);
      const session = findSession(props.sessionId ?? routed?.id);
      // The app passes no directory while the routed session is on another server than its
      // current one (packages/desktop/apps/desktop/src/plugin_host/ui/slots/pills.rs:336-371).
      const elsewhere = routed !== undefined && routed.serverId !== currentServer();
      const given = {
        sessionId: session?.id ?? '',
        directory: elsewhere ? '' : (session?.directory ?? ''),
        ...props
      };
      return {
        view: item.spec.show(given) ?? null,
        menu: () =>
          item.spec.renderMenu === undefined
            ? null
            : render(item, (view) => item.spec.renderMenu(view, given)),
        run: () => item.spec.run?.(given)
      };
    },
    /** Runs a command as its key or the palette does, unless it is disabled. */
    run(id, input) {
      const { spec } = one('command', id);
      const enabled = typeof spec.enabled === 'function' ? spec.enabled() : spec.enabled;
      if (enabled === false) return false;
      return spec.run(input);
    },
    /** The editors the window made, in order. */
    editors: () => editors
  });

  for (const session of options.sessions ?? []) app.setSession(session);
  for (const id of options.tabs ?? []) addTab(findSession(id));
  if (options.routed !== undefined) app.route(options.routed);
  return app;
}

/** Every node under `root`, itself included, parents first. */
export function nodes(root) {
  if (root === null || root === undefined) return [];
  const found = [];
  const walk = (node) => {
    found.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return found;
}

/** The text of a rich text's items. */
function richText(items) {
  return items
    .map((item) =>
      typeof item === 'string' || typeof item === 'number' ? String(item) : (item?.text ?? '')
    )
    .join('');
}

/** What a node shows as text itself, without its children: a text's content, a button's text. */
export function ownText(node) {
  if (node.kind === 'rich') return richText(node.value ?? []);
  if (node.kind === 'text' || node.kind === 'shimmer') return String(node.value ?? '');
  return typeof node.props.text === 'string' ? node.props.text : undefined;
}

/** Every text drawn under `root`, in order. */
export function texts(root) {
  return nodes(root).flatMap((node) => ownText(node) ?? []);
}

/** The texts drawn under `root`, joined by spaces, for a line that reads as one. */
export function line(root) {
  return texts(root).join(' ');
}

/** The names of the icons drawn under `root`, in order. */
export function icons(root) {
  return nodes(root).flatMap((node) =>
    node.kind === 'icon'
      ? [node.value]
      : typeof node.props.icon === 'string'
        ? [node.props.icon]
        : []
  );
}

/** Every node under `root` that `matches`: a predicate, or props a node must have. */
export function all(root, matches) {
  const test =
    typeof matches === 'function'
      ? matches
      : (node) => Object.entries(matches).every(([name, value]) => node.props[name] === value);
  return nodes(root).filter(test);
}

/** The one node under `root` that `matches`; fails when there is none or more than one. */
export function find(root, matches) {
  const found = all(root, matches);
  if (found.length !== 1) {
    throw new Error(
      `Expected one node for ${typeof matches === 'function' ? 'the predicate' : JSON.stringify(matches)}, found ${found.length} in:\n${describe(root)}`
    );
  }
  return found[0];
}

/** The node the user reads as `label`: its accessible name. */
export function byLabel(root, label) {
  return find(root, (node) => node.props.label === label);
}

/** The node with a key. */
export function byKey(root, key) {
  return find(root, { key });
}

/**
 * Sends a node the event of one of its handlers, as the app does: `press(node)` for a click,
 * `fire(node, 'onChange', { value })` for the others.
 */
export function fire(node, handler, event = {}) {
  const callback = node.props[handler];
  if (typeof callback !== 'function') {
    throw new Error(`The ${node.kind} node has no ${handler}:\n${describe(node)}`);
  }
  const kind = handler.slice(2).toLowerCase();
  return callback({
    kind,
    ...(node.props.key === undefined ? {} : { key: node.props.key }),
    ...event
  });
}

/** Clicks a node, with the modifier keys in `event` held. */
export function press(node, event = {}) {
  return fire(node, 'onPress', event);
}

/** A node tree as indented text, for a failure message or a look while writing a test. */
export function describe(root, depth = 0) {
  if (root === null || root === undefined) return '(nothing)';
  const pad = '  '.repeat(depth);
  const props = ['key', 'role', 'label', 'help', 'color', 'selected', 'disabled']
    .filter((name) => root.props[name] !== undefined)
    .map((name) => `${name}=${JSON.stringify(root.props[name])}`);
  const handlers = Object.keys(root.props).filter(
    (name) => name.startsWith('on') && typeof root.props[name] === 'function'
  );
  const text = ownText(root);
  const head = [
    root.kind,
    ...(root.kind === 'icon' ? [String(root.value)] : []),
    ...(text === undefined ? [] : [JSON.stringify(text)]),
    ...props,
    ...handlers
  ].join(' ');
  return [`${pad}${head}`, ...root.children.map((child) => describe(child, depth + 1))].join('\n');
}
