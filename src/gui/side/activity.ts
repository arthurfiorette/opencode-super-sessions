import type { Project, SessionInfo } from '@opencode/client';
import { type ProjectLook, projectLook, sessionNotFound } from '../../host/gui.js';
import type { Machines } from '../browser/machines.js';
import type { BrowserModel } from '../browser/model.js';
import type { Win } from '../kit/window.js';
import type { Pins, ShownPin } from '../pins.js';
import {
  attentionOf,
  type LiveFacts,
  machineEntries,
  type ShelfEntry,
  shelfFacts,
  type WorkingEntry
} from './working.js';

// What the side tab's Pinned and Working sections know of every machine's sessions. The app's
// live copy of a session says whether it runs or waits, but not when its last run ended or when
// the user last looked at it, so "unread" comes from the server's copies: every project's active
// list, asked once per machine the first time the tab shows, and a session read again after a
// run of it ends or something else changes it. A `session.viewed` event says how far the user
// looked, which the server's copy takes the same way. Nothing is asked of a server while the tab
// is not on screen: what changed meanwhile is read once it shows again.

/** What the side tab knows of every machine's sessions; see {@link createActivity}. */
export interface Activity {
  /** Every connected machine's sessions that need the user, per machine in the machines' order. */
  machines(): readonly (readonly WorkingEntry[])[];
  /** A pin as its row draws it, with its state. */
  pinned(pin: ShownPin): ShelfEntry;
  /** A project of a machine, once its projects were read. */
  project(server: string, projectID: string | undefined): ProjectLook | undefined;
  /**
   * Asks the servers, after the render, for what the tab lacks: each connected machine's list and
   * projects once, and the sessions to read again. Call it from the tab's render.
   */
  wake(): void;
  /** Moves whenever anything a read answers changed, after which the window redraws. */
  version(): number;
}

/** Session events after which a tracked session's server copy is read again. */
const READ_AGAIN = [
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.moved',
  'session.unarchived'
] as const;

/** One machine's state. */
interface MachineState {
  /** Root sessions seen running or waiting since the window opened; only grows. */
  readonly seen: Set<string>;
  /** Server copies newer than the list's, by id. */
  readonly copies: Map<string, SessionInfo>;
  /** Sessions to read from the server once the tab shows. */
  readonly stale: Set<string>;
  /** Sessions whose read failed, read again at the next minute while the tab shows. */
  readonly failed: Set<string>;
  /** Asked for every project's active sessions once. */
  warmed: boolean;
  /** The machine's projects by id, once read. */
  projects: Map<string, ProjectLook> | undefined;
  projectsAsked: boolean;
  /** The entries as last built, and what they were built from. */
  built: { at: string; entries: WorkingEntry[] } | undefined;
}

/**
 * A project as a row draws it: its name, its own or else its folder's, and its avatar. Its root
 * is the main checkout; a session in another directory runs in a worktree.
 */
function lookOf(project: Project): ProjectLook {
  return projectLook({
    id: project.id,
    name: project.name,
    root: project.canonical,
    icon: project.icon
  });
}

/**
 * What the side tab knows of every machine's sessions. Call it once in setup. `shown` says
 * whether the tab is on screen in the routed session.
 */
export function createActivity(
  win: Win,
  deps: { readonly machines: Machines; readonly pins: Pins; readonly shown: () => boolean }
): Activity {
  const { Sessions } = win.services;
  const { machines, pins, shown } = deps;
  const changed = win.ctx.CreateSignal<[]>();

  const states = new Map<string, MachineState>();
  /** A machine's state, made on first use. */
  const stateOf = (server: string): MachineState => {
    let state = states.get(server);
    if (state === undefined) {
      state = {
        seen: new Set(),
        copies: new Map(),
        stale: new Set(),
        failed: new Set(),
        warmed: false,
        projects: undefined,
        projectsAsked: false,
        built: undefined
      };
      states.set(server, state);
    }
    return state;
  };

  /** The server's latest copy of a session the tab tracks: read again, the list's, or a pin's. */
  const copyOf = (server: string, id: string): SessionInfo | undefined =>
    states.get(server)?.copies.get(id) ??
    machines
      .made(server)
      ?.everyActive()
      ?.find((session) => session.id === id) ??
    pins.shown().find((pin) => pin.server === server && pin.session.id === id)?.session;

  /** The connected machines' keys, in order. */
  const connected = () =>
    machines
      .servers()
      .filter((machine) => machine.connected)
      .map((machine) => machine.key);

  const tokens = new Map<string, number>();
  /** Reads one session from its server; the last read of a session wins. */
  const read = (server: string, id: string) => {
    const state = stateOf(server);
    state.stale.delete(id);
    state.failed.delete(id);
    const key = `${server}\n${id}`;
    const token = (tokens.get(key) ?? 0) + 1;
    tokens.set(key, token);
    win
      .client(server)
      .session.get({ sessionID: id })
      .then(
        (info) => {
          if (tokens.get(key) !== token) return;
          state.copies.set(id, info);
          changed.Fire();
        },
        (error: unknown) => {
          if (tokens.get(key) !== token) return;
          // Retried by the minute ticker, never by a render: a render after a failure would ask
          // again at once, as often as the tab redraws.
          if (!sessionNotFound(error)) return void state.failed.add(id);
          state.seen.delete(id);
          state.copies.delete(id);
          changed.Fire();
        }
      );
  };

  /** Asks each connected machine for what the tab lacks, while the tab shows. */
  const pump = () => {
    if (!shown()) return;
    for (const server of connected()) {
      const state = stateOf(server);
      if (!state.warmed) {
        state.warmed = true;
        const model = machines.model(server);
        if (model !== undefined && model.everyActive() === undefined) model.wantEveryActive();
        model?.runs.keep(shown);
        // The end of a run is what makes a session unread, so its copy is as old as the event.
        model?.runs.onMissed((ids) => {
          for (const id of ids) if (tracked(server, id)) state.stale.add(id);
          wake();
        });
      }
      machines.model(server)?.runs.check();
      if (!state.projectsAsked) {
        state.projectsAsked = true;
        win
          .client(server)
          .project.list()
          .then(
            (projects) => {
              state.projects = new Map(projects.map((project) => [project.id, lookOf(project)]));
              changed.Fire();
            },
            () => {
              // The rows name the folder instead; the next show asks again.
              state.projectsAsked = false;
            }
          );
      }
      for (const id of [...state.stale]) read(server, id);
    }
  };

  let queued = false;
  /** Runs {@link pump} after the current render or event, once. */
  const wake = () => {
    if (queued) return;
    queued = true;
    task.defer(() => {
      queued = false;
      pump();
    });
  };
  /** Whether a machine waits on something {@link pump} asks for. */
  const lacking = (server: string) => {
    const state = stateOf(server);
    return !state.warmed || !state.projectsAsked || state.stale.size > 0;
  };

  /** Whether the tab follows a session of a machine. */
  const tracked = (server: string, id: string) =>
    states.get(server)?.seen.has(id) === true || copyOf(server, id) !== undefined;
  /** Replaces a tracked session's copy with `edit` of it, and redraws. */
  const patch = (server: string, id: string, edit: (copy: SessionInfo) => SessionInfo) => {
    const copy = copyOf(server, id);
    if (copy === undefined) return;
    stateOf(server).copies.set(id, edit(copy));
    changed.Fire();
  };

  for (const type of READ_AGAIN) {
    win.events.on(type, (event) => {
      const id = event.data.sessionID;
      if (!tracked(event.server, id)) return;
      stateOf(event.server).stale.add(id);
      if (shown()) wake();
    });
  }
  // The server keeps the newest idle mark a viewer saw (packages/core/src/session/projector.ts:
  // 1082-1089 at v2.6.4).
  win.events.on('session.viewed', (event) => {
    const { sessionID, idle } = event.data;
    patch(event.server, sessionID, (copy) => ({
      ...copy,
      time: { ...copy.time, viewed: Math.max(idle, copy.time.viewed ?? idle) }
    }));
  });
  win.events.on('session.renamed', (event) => {
    const { sessionID, title } = event.data;
    patch(event.server, sessionID, (copy) => ({ ...copy, title }));
  });
  win.events.on('session.archived', (event) => {
    patch(event.server, event.data.sessionID, (copy) => ({
      ...copy,
      time: { ...copy.time, archived: Date.now() }
    }));
  });
  win.events.on('session.deleted', (event) => {
    const state = states.get(event.server);
    if (state === undefined) return;
    state.seen.delete(event.data.sessionID);
    state.copies.delete(event.data.sessionID);
    state.stale.delete(event.data.sessionID);
    state.failed.delete(event.data.sessionID);
    changed.Fire();
  });

  // A server that comes back may have changed its sessions meanwhile, and the events that would
  // have said so were lost: its copies give way to its list, and are read again.
  let reachable = new Set(connected());
  /** Marks the copies of every server that came back since the last look as stale. */
  const followServers = () => {
    const now = connected();
    for (const server of now) {
      const state = states.get(server);
      if (reachable.has(server) || state === undefined) continue;
      for (const id of state.copies.keys()) state.stale.add(id);
      state.copies.clear();
      state.built = undefined;
    }
    reachable = new Set(now);
    changed.Fire();
  };
  // After the machines, whose own listener may run after this one, took the change in.
  win.services.Servers.Changed.Connect(() => task.defer(followServers));

  // Ages and the 24-hour cut move by the minute; only a tab on screen redraws for them, and
  // reads that failed are tried again with them.
  const ticker = setInterval(() => {
    if (!shown()) return;
    for (const state of states.values()) {
      for (const id of state.failed) state.stale.add(id);
      state.failed.clear();
    }
    changed.Fire();
  }, 60_000);
  win.ctx.Disposing.Connect(() => clearInterval(ticker));

  /**
   * Adds every session that runs, itself or through a subagent, or waits on a machine to the
   * sessions it follows, to be read once if no copy of it is known.
   */
  const follow = (server: string, model: BrowserModel, state: MachineState) => {
    const waiting = Sessions.List({ server })
      .map((session) => session.id)
      .filter((id) => model.waiting(id) !== undefined);
    for (const id of [...model.runs.roots(), ...waiting]) {
      if (state.seen.has(id)) continue;
      state.seen.add(id);
      if (copyOf(server, id) === undefined) state.stale.add(id);
    }
  };

  /** A machine's entries, built again only when its model, a read or the minute moved. */
  const entriesOf = (server: string, minute: number): WorkingEntry[] => {
    const model = machines.model(server);
    if (model === undefined) return [];
    const state = stateOf(server);
    const at = `${model.version()} ${changed.Version()} ${pins.version()} ${minute}`;
    if (state.built?.at === at) return state.built.entries;
    follow(server, model, state);
    const entries = machineEntries({
      server,
      listed: model.everyActive(),
      copies: state.copies,
      seen: state.seen,
      live: (id): LiveFacts | undefined => Sessions.Get(id, server) ?? undefined,
      running: (id) => model.isRunning(id),
      waiting: (id) => model.waiting(id),
      now: Date.now()
    });
    state.built = { at, entries };
    return entries;
  };

  return {
    machines() {
      const minute = Math.floor(Date.now() / 60_000);
      return connected().map((server) => entriesOf(server, minute));
    },
    pinned(pin) {
      const { server } = pin;
      const id = pin.session.id;
      const copy = states.get(server)?.copies.get(id) ?? pin.session;
      // Never makes a browser model: a server nothing listed has none to ask.
      const model = machines.made(server);
      const waiting = model?.waiting(id);
      const live = Sessions.Get(id, server) ?? undefined;
      return {
        ...shelfFacts(server, id, copy, live, Date.now()),
        attention: attentionOf(waiting, model?.isRunning(id) ?? false, copy),
        waiting
      };
    },
    project: (server, projectID) =>
      projectID === undefined ? undefined : states.get(server)?.projects?.get(projectID),
    wake() {
      const servers = connected();
      if (servers.some(lacking)) wake();
      // The tab may have been hidden for long; a check that is recent asks nothing.
      if (shown()) for (const server of servers) machines.made(server)?.runs.check();
    },
    version: () => changed.Version()
  };
}
