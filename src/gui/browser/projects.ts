import type { SessionInfo } from '@opencode/client';
import { type ProjectIconInfo, type ProjectLook, projectLook } from '../../host/gui.js';
import { activityTime, isUnread } from '../../host/session-info.js';
import type { Win } from '../kit/window.js';
import type { Machine, MachinePick, Machines, Origin } from './machines.js';
import type { BrowserModel } from './model.js';

// The projects of every machine the browser lists, in one list: what the project picker and the
// Projects view show. They come from each machine's loaded lists (every project's active
// sessions, which a model holds while All shows and otherwise asks for once per open, and the
// archived sessions it listed), named and drawn from each server's project list.

/** What a session shows at its end: waiting on the user, running, unread, or nothing. */
export type SessionStatus = 'waiting' | 'running' | 'unread' | undefined;

/** A session the Projects view lists under its project, with what it is doing. */
export interface ProjectSession {
  readonly session: SessionInfo;
  readonly status: SessionStatus;
}

/** One project of one machine. */
export interface ProjectEntry {
  /** The server's key, a newline and the project's key on it ({@link projectKey}). */
  readonly key: string;
  /** The server's key. */
  readonly server: string;
  /**
   * The machine's name for a project of a server other than this machine's, once the app lists
   * more than one, as a session row names its machine.
   */
  readonly machine: string | undefined;
  /** What picking it lists. */
  readonly pick: MachinePick;
  readonly look: ProjectLook;
  /** The folder the project's root sits in. */
  readonly place: string;
  /** Active sessions. */
  readonly active: number;
  readonly running: number;
  /** Whether a session is unread or waits on the user. */
  readonly unread: boolean;
  /** Its running and waiting sessions, waiting first, then newest. */
  readonly busy: readonly ProjectSession[];
  /** Its sessions, active and archived, newest first. */
  readonly recent: readonly SessionInfo[];
  readonly latest: number;
}

/** The All pick's key. */
export const ALL_KEY = 'all';

/** Sessions the Projects view lists under a project. */
const BUSY_LINES = 3;
/** Sessions the Projects view's preview lists for a project. */
const RECENT_LINES = 8;
/** A server's project list is read again after this long, as the browser's lists are. */
const CATALOG_FRESH_FOR = 30_000;

/**
 * The project a session belongs to on its server: its project, or its directory for a session
 * outside one, which the server stores under the `global` project.
 */
export function projectKey(session: Pick<SessionInfo, 'projectID' | 'location'>): string {
  return session.projectID === 'global'
    ? `directory:${session.location.directory}`
    : `project:${session.projectID}`;
}

/** A project's key across machines. */
export function machineKey(server: string, project: string): string {
  return `${server}\n${project}`;
}

/** The key of a pick, given the routed session's project's. */
export function pickKey(pick: MachinePick, routed: string | undefined): string | undefined {
  if (pick.type === 'all') return ALL_KEY;
  if (pick.type === 'routed') return routed;
  return machineKey(
    pick.server,
    pick.type === 'project' ? `project:${pick.project}` : `directory:${pick.directory}`
  );
}

/** The folder a project's root sits in. */
export function parentFolder(root: string): string {
  const trimmed = root.replace(/[/\\]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  // A root at the top of its drive, such as `/work`, keeps its separator.
  const parent = cut <= 0 ? trimmed.slice(0, cut + 1) || trimmed : trimmed.slice(0, cut);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

/** A project as a server's project list names it. */
interface CatalogProject {
  readonly id: string;
  readonly canonical: string;
  readonly name?: string | undefined;
  readonly icon?: ProjectIconInfo | undefined;
}

/** Each server's project list, read for the window; see {@link createProjectCatalogs}. */
export interface ProjectCatalogs {
  /** A server's projects by id, once its list answered. */
  get(server: string): ReadonlyMap<string, CatalogProject> | undefined;
  /** Reads a server's list unless a fresh one is in or a read runs. */
  want(server: string): void;
  /** Moves whenever a list came in. */
  version(): number;
}

/**
 * The project lists of the servers, which name the projects and give their icons. Call it once
 * in setup: a reopen draws the names at once and reads the lists again in the background.
 */
export function createProjectCatalogs(win: Win): ProjectCatalogs {
  const changed = win.ctx.CreateSignal<[]>();
  const lists = new Map<string, { at: number; projects: ReadonlyMap<string, CatalogProject> }>();
  const asking = new Set<string>();
  return {
    get: (server) => lists.get(server)?.projects,
    want(server) {
      const known = lists.get(server);
      if (
        asking.has(server) ||
        (known !== undefined && Date.now() - known.at <= CATALOG_FRESH_FOR)
      ) {
        return;
      }
      asking.add(server);
      win
        .client(server)
        .project.list()
        .then((projects) => {
          lists.set(server, {
            at: Date.now(),
            projects: new Map(projects.map((project) => [project.id, project]))
          });
          changed.Fire();
        })
        .catch(() => {
          // The projects keep the names of their folders until the next open asks again.
        })
        .finally(() => asking.delete(server));
    },
    version: () => changed.Version()
  };
}

/** The projects of one showing of the browser; see {@link createProjects}. */
export interface Projects {
  /** Moves whenever {@link entries}, {@link offline} or {@link routedKey} may have changed. */
  version(): string;
  /** Every machine's projects in one list, newest activity first. */
  entries(): readonly ProjectEntry[];
  /** The machines the app lists that are not connected, whose projects are missing. */
  offline(): readonly Machine[];
  /** The routed session's project's key, once its server's lists know the session. */
  routedKey(): string | undefined;
  /** The picked project's key, {@link ALL_KEY} for All. */
  pickedKey(): string | undefined;
  /** The picked project's entry; undefined for All or before the lists know it. */
  picked(): ProjectEntry | undefined;
  /**
   * Asks for what the projects are made from: every connected server's project list, and its
   * active sessions of every project while the browser does not list them all. Never from a
   * render.
   */
  want(): void;
}

/** A project's sessions as one entry counts them. */
interface Tally {
  sample: SessionInfo | undefined;
  latest: number;
  active: number;
  running: number;
  unread: boolean;
  busy: ProjectSession[];
  recent: SessionInfo[];
}

/** An empty tally. */
function tally(sample: SessionInfo | undefined): Tally {
  return { sample, latest: 0, active: 0, running: 0, unread: false, busy: [], recent: [] };
}

/** What a session shows at its end by its own server's live state. */
function statusOf(model: BrowserModel, session: SessionInfo): SessionStatus {
  if (model.waiting(session.id) !== undefined) return 'waiting';
  if (model.isRunning(session.id)) return 'running';
  return isUnread(session) ? 'unread' : undefined;
}

/**
 * The projects of one showing, over the window's machines and catalogs. `origin` is the routed
 * session the browser opened on, whose project is "the routed project".
 */
export function createProjects(
  win: Win,
  machines: Machines,
  catalogs: ProjectCatalogs,
  origin: Origin | undefined
): Projects {
  // Asked once per showing and machine: a model keeps every project's active sessions across
  // opens, and asks again only once they are old.
  const asked = new Set<string>();
  let derived: { key: string; entries: ProjectEntry[]; routed: string | undefined } | undefined;

  /** The machine's sessions the projects read: the model's lists once loaded. */
  const sessionsOf = (model: BrowserModel) => {
    const data = model.data();
    const ready = data.status === 'ready';
    return {
      every: model.everyActive() ?? [],
      active: ready ? data.active : [],
      archived: ready ? data.archived : []
    };
  };

  /** The routed session's project key, from its server's lists or the app's copy of it. */
  const routedOf = (): string | undefined => {
    if (origin === undefined) return undefined;
    const model = machines.made(origin.server);
    if (model !== undefined) {
      const { every, active, archived } = sessionsOf(model);
      const info = [...every, ...active, ...archived].find((item) => item.id === origin.id);
      if (info !== undefined) return machineKey(origin.server, projectKey(info));
    }
    const live = win.services.Sessions.Get(origin.id, origin.server);
    if (live === null) return undefined;
    const id = live.projectId;
    return machineKey(
      origin.server,
      id === undefined || id === 'global' ? `directory:${origin.directory}` : `project:${id}`
    );
  };

  const derive = () => {
    const key = `${machines.version()}:${catalogs.version()}`;
    if (derived?.key === key) return derived;
    const routed = routedOf();
    const servers = machines.servers();
    const entries = servers.flatMap((machine): ProjectEntry[] => {
      const model = machines.made(machine.key);
      const tag = servers.length < 2 || machine.builtin || machine.local ? undefined : machine.name;
      const tallies = new Map<string, Tally>();
      const seen = new Set<string>();
      const add = (session: SessionInfo, archived: boolean) => {
        if (model === undefined || seen.has(session.id)) return;
        seen.add(session.id);
        const project = projectKey(session);
        const entry = tallies.get(project) ?? tally(session);
        entry.latest = Math.max(entry.latest, activityTime(session));
        entry.recent.push(session);
        if (!archived) {
          entry.active += 1;
          const status = statusOf(model, session);
          if (status === 'running') entry.running += 1;
          if (status === 'waiting' || status === 'unread') entry.unread = true;
          if (status === 'running' || status === 'waiting') entry.busy.push({ session, status });
        }
        tallies.set(project, entry);
      };
      // A machine that is not connected lists nothing, so its projects would pick an empty list.
      if (machine.connected && model !== undefined) {
        const { every, active, archived } = sessionsOf(model);
        for (const session of every) add(session, false);
        for (const session of active) add(session, false);
        for (const session of archived) add(session, true);
      }
      const routedProject =
        routed !== undefined && origin?.server === machine.key
          ? routed.slice(machine.key.length + 1)
          : undefined;
      if (routedProject !== undefined && !tallies.has(routedProject)) {
        tallies.set(routedProject, tally(undefined));
      }
      const catalog = catalogs.get(machine.key);
      return [...tallies.entries()].map(([project, entry]): ProjectEntry => {
        const directory = project.startsWith('directory:')
          ? project.slice('directory:'.length)
          : undefined;
        const id = directory === undefined ? project.slice('project:'.length) : 'global';
        const pick: MachinePick =
          project === routedProject
            ? { type: 'routed' }
            : directory !== undefined
              ? { type: 'directory', directory, server: machine.key }
              : { type: 'project', project: id, subpath: '', server: machine.key };
        const stored = directory === undefined ? catalog?.get(id) : undefined;
        const look = projectLook({
          id,
          name: stored?.name,
          root:
            stored?.canonical ??
            directory ??
            entry.sample?.location.directory ??
            origin?.directory ??
            '',
          icon: stored?.icon
        });
        return {
          key: machineKey(machine.key, project),
          server: machine.key,
          machine: tag,
          pick,
          look,
          place: parentFolder(look.root),
          active: entry.active,
          running: entry.running,
          unread: entry.unread,
          busy: entry.busy
            .sort(
              (a, b) =>
                Number(b.status === 'waiting') - Number(a.status === 'waiting') ||
                activityTime(b.session) - activityTime(a.session)
            )
            .slice(0, BUSY_LINES),
          recent: entry.recent
            .sort((a, b) => activityTime(b) - activityTime(a))
            .slice(0, RECENT_LINES),
          latest: entry.latest
        };
      });
    });
    // A stable sort: equal activity keeps the machines' order, the app's own first.
    entries.sort((a, b) => b.latest - a.latest);
    derived = { key, entries, routed };
    return derived;
  };

  const pickedKey = () => pickKey(machines.pick(), derive().routed);

  return {
    version: () => derive().key,
    entries: () => derive().entries,
    offline: () => machines.servers().filter((machine) => !machine.connected),
    routedKey: () => derive().routed,
    pickedKey,
    picked() {
      const key = pickedKey();
      return key === undefined || key === ALL_KEY
        ? undefined
        : derive().entries.find((entry) => entry.key === key);
    },
    want() {
      const all = machines.pick().type === 'all';
      for (const machine of machines.servers()) {
        if (!machine.connected) continue;
        catalogs.want(machine.key);
        if (all || asked.has(machine.key)) continue;
        asked.add(machine.key);
        machines.model(machine.key)?.wantEveryActive();
      }
    }
  };
}
