import { readdirSync, readFileSync } from 'node:fs';

// Runs the BUILT Desktop plugin (`dist/gui/init.js`) the way an OpenCode Desktop window does: the
// bundle is evaluated as CommonJS with a `require` that hands out only the modules the app
// provides (`@opencode/plugin`, `@opencode/ui`) and a `task` global, then its window setup runs
// under a fake `WindowContext`. The `ui.*` builders return plain `{ type, value, props, children }`
// objects, so tests read the trees the window draws. The context records what the window asks of
// the app, and the `task` clock only moves when a test advances it.

const root = new URL('../../', import.meta.url);
const gui = new URL('dist/gui/', root);

/** The plugin id the app gives the window: the server plugin's. */
export const PLUGIN_ID = 'opencode-super-sessions';

/** The English catalog the bundle ships. */
export const catalog = JSON.parse(readFileSync(new URL('locales/en.json', gui), 'utf8'));

/** The `Store.Value` names the manifest declares under `[[stores]]`, which the host requires. */
const declaredStores = new Set(
  [
    ...readFileSync(new URL('plugin.toml', gui), 'utf8').matchAll(
      /\[\[stores\]\]\s*\nname\s*=\s*"([^"]+)"/g
    )
  ].map((match) => match[1])
);

/** The icon names the bundle ships as `icons/<name>.svg`. */
export function shippedIcons() {
  const icons = new Set();
  for (const name of readdirSync(new URL('icons/', gui))) {
    if (name.endsWith('.svg')) icons.add(name.slice(0, -4));
  }
  return icons;
}

/** The bundle's source. */
export function bundleSource() {
  return readFileSync(new URL('init.js', gui), 'utf8');
}

// Signals -----------------------------------------------------------------------------------------

/** A signal with the host's `Connect`, `Once`, `Wait`, and, for plugin signals, `Fire` and `Version`. */
function createSignal() {
  const listeners = new Set();
  let version = 0;
  const signal = {
    Connect(callback) {
      const entry = { callback, once: false };
      listeners.add(entry);
      return connection(entry);
    },
    Once(callback) {
      const entry = { callback, once: true };
      listeners.add(entry);
      return connection(entry);
    },
    Wait() {
      return new Promise((resolve) => {
        signal.Once((...args) => resolve(args.length <= 1 ? args[0] : args));
      });
    },
    Fire(...args) {
      version++;
      for (const entry of [...listeners]) {
        if (entry.once) listeners.delete(entry);
        entry.callback(...args);
      }
    },
    Version: () => version
  };
  const connection = (entry) => ({
    get Connected() {
      return listeners.has(entry);
    },
    Disconnect: () => listeners.delete(entry)
  });
  return signal;
}

// ui ----------------------------------------------------------------------------------------------

/**
 * The `@opencode/ui` builders as plain data. A leading string is the node's `value` (a text's
 * words, an icon's name), plain objects merge into `props` (the frozen-style form passes two), and
 * an array is the children.
 */
const ui = new Proxy(
  {
    hex: (color) => color,
    // A virtual list builds every row here, so tests read them as its children.
    virtualList: (props) => ({
      type: 'virtualList',
      value: undefined,
      props,
      children: Array.from({ length: props.count }, (_, index) => props.renderRow(index))
    })
  },
  {
    get(target, type) {
      if (type in target) return target[type];
      if (typeof type !== 'string') return undefined;
      return (...args) => {
        const node = { type, value: undefined, props: {}, children: [] };
        for (const arg of args) {
          if (typeof arg === 'string' && node.value === undefined) node.value = arg;
          else if (Array.isArray(arg)) node.children = arg.filter((child) => child != null);
          else if (arg !== null && typeof arg === 'object' && arg.type === undefined) {
            Object.assign(node.props, arg);
          } else if (arg !== null && typeof arg === 'object') node.children = [arg];
        }
        return node;
      };
    }
  }
);

/** Every node of a tree, depth first. */
export function* walk(node) {
  if (node === null || node === undefined) return;
  yield node;
  for (const child of node.children ?? []) yield* walk(child);
}

/** The words of a tree's text nodes, in order. */
export function texts(node) {
  return [...walk(node)].filter((n) => n.type === 'text').map((n) => n.value);
}

/** The first node `match` accepts. */
export function find(node, match) {
  for (const n of walk(node)) if (match(n)) return n;
  return undefined;
}

/** The node with a `key`. */
export function byKey(node, key) {
  return find(node, (n) => n.props?.key === key);
}

/** Every icon name a tree draws: `ui.icon` nodes and `icon` props of buttons. */
export function iconsOf(node) {
  const names = [];
  for (const n of walk(node)) {
    if (n.type === 'icon') names.push(n.value);
    if (typeof n.props?.icon === 'string') names.push(n.props.icon);
  }
  return names;
}

// Task clock --------------------------------------------------------------------------------------

/** The `task` global on a clock that moves only with `advance`. Task errors land in `errors`. */
function createTasks(errors) {
  let now = 0;
  let deferred = [];
  const timers = [];
  const guard = (callback, args) => {
    try {
      const result = callback(...args);
      if (result && typeof result.then === 'function')
        result.then(undefined, (e) => errors.push(e));
    } catch (error) {
      errors.push(error);
    }
  };
  const handle = () => ({
    cancelled: false,
    cancel() {
      this.cancelled = true;
    }
  });
  const task = {
    signal: new AbortController().signal,
    spawn(callback, ...args) {
      guard(callback, args);
      return handle();
    },
    defer(callback, ...args) {
      const h = handle();
      deferred.push({ h, run: () => guard(callback, args) });
      return h;
    },
    delay(seconds, callback, ...args) {
      const h = handle();
      timers.push({ h, at: now + seconds, run: () => guard(callback, args) });
      return h;
    },
    wait(seconds = 0) {
      return new Promise((resolve) => {
        timers.push({ h: handle(), at: now + seconds, run: () => resolve(seconds) });
      });
    },
    cancel(h) {
      h?.cancel();
    }
  };
  return {
    task,
    /** Runs the deferred tasks and lets every answer land. */
    async settle() {
      for (let round = 0; round < 50; round++) {
        const batch = deferred;
        deferred = [];
        for (const item of batch) if (!item.h.cancelled) item.run();
        await new Promise((resolve) => setImmediate(resolve));
        if (deferred.length === 0 && round > 3) break;
      }
    },
    /** Moves the clock by `seconds`, running what falls due in time order. */
    advanceBy(seconds) {
      const end = now + seconds;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (next === undefined || next.at > end) break;
        timers.shift();
        now = next.at;
        if (!next.h.cancelled) next.run();
      }
      now = end;
    }
  };
}

// RPC ---------------------------------------------------------------------------------------------

/** Thrown by an RPC handler: the server answers with this error body. */
export class RpcError extends Error {
  constructor(type, data, status = 400) {
    super(type);
    this.type = type;
    this.data = data;
    this.status = status;
  }
}

/** What the host answers when no plugin registered the RPC on the Location. */
export const unavailable = () => new RpcError('rpc.unavailable', undefined, 404);

// Window ------------------------------------------------------------------------------------------

/** A session as `Sessions` lists it. */
export function session(id, fields = {}) {
  return {
    id,
    serverId: 'local',
    directory: '/work/repo',
    title: `Session ${id}`,
    busy: false,
    status: 'idle',
    version: 1,
    messagesVersion: 1,
    cost: 0,
    updated: 0,
    ...fields
  };
}

/** A session as the HTTP routes answer it (`SessionInfo`). */
export function sessionInfo(id, fields = {}) {
  const { time, ...rest } = fields;
  return {
    id,
    projectID: 'prj_app',
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    title: `Session ${id}`,
    location: { directory: '/work/repo' },
    ...rest,
    time: { created: 1_799_990_000_000, updated: 1_799_990_000_000, ...time }
  };
}

/**
 * The session routes of a server (src/host/server-http.ts) over `infos` by server key, which
 * archiving changes: `GET /api/session` with `archived`, `parentID=null`, `project` and `search`,
 * `GET` and `PATCH /api/session/<id>`, and `GET /api/session/<id>/message` from `messages`.
 */
export function sessionServer(infos, messages = {}, now = 1_800_000_000_000) {
  return async (method, path, body, place) => {
    const server = place?.server ?? 'local';
    const list = infos[server] ?? [];
    const url = new URL(path, 'http://host');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const query = url.searchParams;
    if (method === 'GET' && url.pathname === '/api/session') {
      const archived = query.get('archived') === 'true';
      const data = list.filter(
        (info) =>
          (info.time.archived !== undefined) === archived &&
          (query.get('parentID') !== 'null' || info.parentID === undefined) &&
          (!query.has('project') || info.projectID === query.get('project')) &&
          (!query.has('search') ||
            (info.title ?? '').toLowerCase().includes(query.get('search').toLowerCase()))
      );
      return { status: 200, json: { data, cursor: {} } };
    }
    const info = list.find((item) => item.id === parts[2]);
    if (parts.length === 3 && method === 'GET') {
      return info === undefined ? { status: 404, json: {} } : { status: 200, json: { data: info } };
    }
    if (parts.length === 3 && method === 'PATCH' && info !== undefined) {
      if (body.archived === true) info.time.archived = now;
      if (body.archived === false) delete info.time.archived;
      return { status: 204, json: undefined };
    }
    if (parts[3] === 'message' && method === 'GET') {
      return { status: 200, json: { data: messages[parts[2]] ?? [], cursor: {} } };
    }
    return undefined;
  };
}

/**
 * Loads the bundle and runs its window setup.
 *
 * - `rpc`: handlers by method, `(input, place) => output`; throw an {@link RpcError} to fail. A
 *   method without a handler answers `rpc.method_not_found`, as the host does.
 * - `sessions`, `routed` (a session id), `servers`, `tabs`: what the app knows.
 * - `prompt`, `confirm`: the answers of `Dialog.PromptAsync` and `Dialog.ConfirmAsync`.
 * - `http`: `(method, path, body, place) => { status, json }` for `Server.RequestAsync`, such as
 *   {@link sessionServer}'s; undefined for a request it does not know, which throws.
 */
export async function startWindow(options = {}) {
  const errors = [];
  const clock = createTasks(errors);
  const calls = [];
  const requests = [];
  const drafts = [];
  const closedTabs = [];
  const dialogs = new Map();
  let openDialog;
  const toasts = [];
  const external = [];
  const copied = [];
  // Context menus the window opened; a test picks an item with `menuPick`.
  const menus = [];
  let menuPick = null;
  const opened = [];
  const toggled = [];
  const panels = new Map();
  const slots = new Map();
  const pills = new Map();
  const commands = new Map();
  const panelStates = new Map();
  const rpc = { ...options.rpc };
  const hostSignal = createSignal;

  let sessions = [...(options.sessions ?? [])];
  let routed = options.routed;
  let tabs = [...(options.tabs ?? [])];
  const servers = options.servers ?? [
    { key: 'local', name: 'Local', state: 'ready', isLocal: true, current: true }
  ];
  const current = options.current ?? 'local';

  const sessionsChanged = hostSignal();
  const routedChanged = hostSignal();
  const tabsChanged = hostSignal();
  const serversChanged = hostSignal();
  const disposing = hostSignal();
  // Every `Server.OnEvent` signal, with the prefix and server it listens to.
  const listeners = [];

  const stores = new Map();
  const memory = new Map();
  const storeValue = (map, name, initial) => {
    let entry = map.get(name);
    if (entry === undefined) {
      const changed = hostSignal();
      entry = { value: initial, version: 0, changed };
      map.set(name, entry);
    }
    return {
      Get: () => entry.value,
      Set(value) {
        if (JSON.stringify(value) === JSON.stringify(entry.value)) return;
        entry.value = structuredClone(value);
        entry.version++;
        entry.changed.Fire(entry.value);
      },
      Version: () => entry.version,
      Changed: entry.changed
    };
  };

  const answer = (status, json) => ({
    ok: status >= 200 && status < 300,
    status,
    json,
    text: JSON.stringify(json)
  });

  const services = {
    Server: {
      async RequestAsync(method, path, body, place) {
        if (method === 'GET' && path === '/api/plugin') {
          return answer(200, { data: [{ id: 'some-other-plugin' }] });
        }
        requests.push({ method, path, body, place });
        const routed = await options.http?.(method, path, body, place);
        if (routed !== undefined) return answer(routed.status, routed.json);
        throw new Error(`Unexpected request ${method} ${path} ${JSON.stringify(place)}`);
      },
      async RpcAsync(rpcId, method, input, place) {
        calls.push({ rpcId, method, input, place });
        if (rpcId !== PLUGIN_ID) return answer(404, { type: 'rpc.unavailable' });
        const handler = rpc[method];
        if (handler === undefined) {
          return answer(404, { type: 'rpc.method_not_found', data: undefined });
        }
        try {
          return answer(200, { output: await handler(input, place) });
        } catch (error) {
          if (error instanceof RpcError) {
            return answer(error.status, { type: error.type, data: error.data });
          }
          throw error;
        }
      },
      OnEvent(prefix, filter = {}) {
        const signal = hostSignal();
        listeners.push({ prefix, server: filter.server, signal });
        return signal;
      }
    },
    Servers: {
      List: () => servers,
      Current: () => current,
      Changed: serversChanged
    },
    Sessions: {
      Get: (id, server = current) =>
        sessions.find((s) => s.id === id && s.serverId === server) ?? null,
      List: (filter = {}) =>
        sessions.filter((s) => filter.server === '*' || s.serverId === (filter.server ?? current)),
      Routed: () => sessions.find((s) => s.id === routed) ?? null,
      Open: () => [],
      Changed: sessionsChanged,
      RoutedChanged: routedChanged
    },
    I18n: {
      T: (key, args = {}) => translate(key, args),
      Has: (key) => Object.hasOwn(catalog, key),
      Locale: () => ({ id: 'en', tag: 'en-US' }),
      Date: (ms) => new Date(ms).toISOString().slice(0, 10),
      Number: (value, format = {}) =>
        format.style === 'currency' ? `$${value.toFixed(2)}` : String(value),
      List: (items) =>
        items.length < 3
          ? items.join(' and ')
          : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`
    },
    Layout: {
      TogglePanel(id) {
        toggled.push(id);
        const key = `${id}\n${routed ?? ''}`;
        panelStates.set(key, panelStates.get(key) === 'visible' ? 'closed' : 'visible');
      },
      PanelState: (id, sessionId = routed) =>
        panelStates.get(`${id}\n${sessionId ?? ''}`) ?? 'closed',
      OpenDraft: (spec) => drafts.push(spec)
    },
    Store: {
      Value(name, initial) {
        if (!declaredStores.has(name)) throw new Error(`Store ${name} is not in plugin.toml`);
        return storeValue(stores, name, initial);
      },
      Memory: (name, initial) => storeValue(memory, name, initial)
    },
    Tabs: {
      List: () => tabs,
      Open(spec) {
        opened.push(spec);
        return 'tab';
      },
      Close(id) {
        closedTabs.push(id);
        tabs = tabs.filter((tab) => tab.id !== id);
        tabsChanged.Fire();
      },
      Changed: tabsChanged
    },
    System: {
      Now: () => options.now ?? 1_800_000_000_000,
      RandomId: () => 'r4nd0m',
      OpenExternal: (url) => external.push(url),
      CopyText: (text) => copied.push(text)
    },
    Menu: {
      OpenAsync(spec) {
        menus.push(spec);
        return Promise.resolve(menuPick);
      }
    },
    Theme: {
      Current: () => ({ id: 'opencode', name: 'OpenCode' }),
      IsDark: () => true
    },
    Dialog: {
      Open(id, data) {
        if (!dialogs.has(id)) throw new Error(`No dialog ${id}`);
        openDialog = { id, data };
      },
      Close() {
        openDialog = undefined;
      },
      IsOpen: (id) => openDialog?.id === id,
      AnyOpen: () => openDialog !== undefined,
      ConfirmAsync: async () => options.confirm ?? true,
      PromptAsync: async () => options.prompt ?? null
    },
    Toast: {
      Success: (text) => toasts.push({ kind: 'success', text }),
      Info: (text) => toasts.push({ kind: 'info', text }),
      Error: (text) => toasts.push({ kind: 'error', text })
    }
  };

  const editors = [];
  const createEditor = (initial) => {
    let text = initial;
    let version = 0;
    const editor = {
      Text: () => text,
      SetText(next) {
        text = next;
        version++;
        editor.Changed.Fire(text);
      },
      Version: () => version,
      Focus: () => undefined,
      Blur: () => undefined,
      SelectAll: () => undefined,
      Focused: () => true,
      Changed: hostSignal(),
      Submitted: hostSignal(),
      FocusChanged: hostSignal(),
      KeyPressed: hostSignal(),
      /** Types `next` as the user would: the text changes, then `Changed` fires. */
      type(next) {
        editor.SetText(next);
      },
      /** Presses a key the field hands over (`ArrowUp`, `ArrowDown`, `Escape`). */
      press(key) {
        editor.KeyPressed.Fire(key);
      }
    };
    editors.push(editor);
    return editor;
  };

  const contribution = (onRefresh = () => undefined) => ({
    Withdraw: () => undefined,
    Refresh: onRefresh
  });

  const ctx = {
    id: PLUGIN_ID,
    half: 'window',
    contract: '1.21',
    options: options.options ?? {},
    CreateSignal: () => createSignal(),
    CreateEditor: (initial = '') => createEditor(initial),
    AddDialog(spec) {
      dialogs.set(spec.id, { spec, view: createView() });
      return contribution();
    },
    GetService(name) {
      const service = services[name];
      if (service === undefined) throw new Error(`The window asked for the ${name} service`);
      return service;
    },
    AddPanel(spec) {
      panels.set(spec.id, { spec, view: createView() });
      return contribution();
    },
    AddSlot(spec) {
      slots.set(spec.id, { spec, view: createView() });
      return contribution();
    },
    AddComposerPill(spec) {
      const pill = { spec, refreshes: 0 };
      pills.set(spec.id, pill);
      return contribution(() => {
        pill.refreshes++;
      });
    },
    AddCommand(spec) {
      commands.set(spec.id, spec);
      return contribution();
    },
    Disposing: disposing
  };

  const plugin = { contract: '1.21', defineWindow: (setup) => ({ setup }) };
  const modules = new Map([
    ['@opencode/plugin', plugin],
    ['@opencode/ui', ui]
  ]);
  const require = (name) => {
    const found = modules.get(name);
    if (found !== undefined) return found;
    throw new Error(`The window bundle requires ${name}, which the app does not provide`);
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'task', bundleSource())(
    require,
    module,
    module.exports,
    clock.task
  );
  module.exports.setup(ctx);
  await clock.settle();

  const panelProps = (props = {}) => {
    const shown = sessions.find((s) => s.id === routed);
    return {
      sessionId: shown?.id ?? '',
      directory: shown?.directory ?? '',
      active: true,
      placement: 'side',
      width: 360,
      height: 800,
      ...props
    };
  };

  return {
    ctx,
    errors,
    calls,
    requests,
    drafts,
    closedTabs,
    dialogs,
    toasts,
    external,
    copied,
    menus,
    /** The item id the next context menu answers with, or null to dismiss it. */
    pickMenu(id) {
      menuPick = id;
    },
    opened,
    toggled,
    panels,
    slots,
    pills,
    commands,
    stores,
    settle: () => clock.settle(),
    /** Moves the task clock by `seconds` and lets what ran settle. */
    async advance(seconds) {
      clock.advanceBy(seconds);
      await clock.settle();
    },
    /** Calls of one RPC method. */
    callsOf: (method) => calls.filter((call) => call.method === method),
    /** Renders a panel as the side region does, for the routed session unless `props` say else. */
    renderPanel(id = 'sessions', props = {}) {
      const panel = panels.get(id);
      return panel.spec.render(panel.view, panelProps(props));
    },
    /** Renders the `session.header` slot for the routed session. */
    renderHeader(props = {}) {
      const slot = slots.get('header');
      const shown = sessions.find((s) => s.id === routed);
      return slot.spec.render(slot.view, {
        sessionId: shown?.id,
        directory: shown?.directory,
        active: true,
        compact: false,
        ...props
      });
    },
    /** What the composer pill shows above the routed session's composer. */
    showPill(id = 'pull', props = {}) {
      const shown = sessions.find((s) => s.id === routed);
      return pills.get(id).spec.show({
        sessionId: shown?.id ?? '',
        directory: shown?.directory ?? '',
        ...props
      });
    },
    /**
     * Runs a command as its keybind or the palette does, returning what `run` returned. A
     * disabled command does not run, as the app turns its keybind off; that returns `disabled`.
     */
    runCommand(id) {
      const command = commands.get(id);
      if (command === undefined) throw new Error(`No command ${id}`);
      const enabled = typeof command.enabled === 'function' ? command.enabled() : command.enabled;
      if (enabled === false) return 'disabled';
      return command.run();
    },
    /** The open dialog's id, if any. */
    openDialog: () => openDialog?.id,
    /** Renders the open dialog, or the one named. */
    renderDialog(id = openDialog?.id) {
      const dialog = dialogs.get(id);
      if (dialog === undefined) throw new Error(`No dialog ${id}`);
      return dialog.spec.render(dialog.view, { data: openDialog?.data });
    },
    /** Closes the open dialog as esc or a click outside does. */
    dismissDialog() {
      const dialog = dialogs.get(openDialog?.id);
      openDialog = undefined;
      dialog?.spec.onDismiss?.();
    },
    /** The editors the window created, in order. */
    editors,
    setSessions(next) {
      sessions = [...next];
      for (const s of sessions) sessionsChanged.Fire(s);
    },
    route(id) {
      routed = id;
      routedChanged.Fire(sessions.find((s) => s.id === id));
    },
    setTabs(next) {
      tabs = [...next];
      tabsChanged.Fire();
    },
    /** Sends a server event to the `Server.OnEvent` signals that listen to it. */
    emit(event) {
      const full = { serverId: 'local', ...event };
      for (const listener of listeners) {
        if (!full.type.startsWith(listener.prefix)) continue;
        const server = listener.server ?? current;
        if (server !== '*' && server !== full.serverId) continue;
        listener.signal.Fire(full);
      }
    },
    dispose() {
      disposing.Fire('unload');
    }
  };
}

/** A view whose `Memo` caches by key and version, as the host does. */
function createView() {
  const memos = new Map();
  return {
    dark: true,
    reducedMotion: false,
    Memo(key, version, build) {
      const cached = memos.get(key);
      if (cached !== undefined && cached.version === String(version)) return cached.node;
      const node = build() ?? null;
      memos.set(key, { version: String(version), node });
      return node;
    },
    Handler: (callback) => callback
  };
}

/** `I18n.T` as the host reads the catalog: plural forms by `count`, `{{name}}` placeholders. */
function translate(key, args) {
  let message = catalog[key];
  if (typeof args.count === 'number') {
    const category = args.count === 1 ? 'one' : 'other';
    message = catalog[`${key}.${category}`] ?? catalog[`${key}.other`] ?? message;
  }
  if (message === undefined) return key;
  return message.replace(/\{\{(\w+)\}\}/g, (_, name) =>
    args[name] === undefined || args[name] === null ? '' : String(args[name])
  );
}
