import { ADD_PROJECT_CHORD } from '../../host/gui.js';
import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import { projectAvatar } from './avatar.js';
import { keyChips } from './look.js';
import type { Machine, Machines, Origin } from './machines.js';
import { browserPrefs } from './prefs.js';
import { searchProjects, splitRecent } from './project-search.js';
import { ALL_KEY, type ProjectEntry, type Projects } from './projects.js';
import { dot, runningMark } from './row.js';

// The project picker in the browser's header, and its "Search projects" card, which follows the
// app's own dialog (packages/desktop/features/switcher/src/project/view.rs at v2.6.4): a search
// field, All projects, the projects with the newest activity, "Other projects" for the rest, and
// "Add project", which runs the app's folder picker. The app shows one dialog of a plugin at a
// time (`Dialog.Open` closes the others), so the card is a popover under the picker, which the
// app stacks over the browser and closes first on escape.

/** The popover's id, which the browser adds once in setup. */
export const PICKER_POPOVER = 'project-picker';

/** The card's width: the app's large dialog, as the old picker's dialog was. */
export const PICKER_WIDTH = 680;

/** The tallest the card's list grows before it scrolls: the old dialog's 540 cap. */
const LIST_HEIGHT = 540;

/**
 * The key of the spot the card hangs from: the middle of the browser, as far down as the app's
 * dialogs open, since a popover takes no place of its own and no API tells the window's size.
 */
export const PICKER_SPOT = 'picker:spot';

/** Where a new session runs: a server's key and a directory on it. */
interface DraftTarget {
  readonly server: string;
  readonly directory: string;
}

/** What {@link createPicker} needs from the showing it belongs to. */
interface PickerDeps {
  readonly machines: Machines;
  /** The routed session the browser opened on; undefined on Home. */
  readonly origin: Origin | undefined;
  readonly projects: Projects;
  /** The card's search field, made once in setup. */
  readonly search: Editor;
  /** Runs after each new pick, for the browser to select the first row of the new list. */
  readonly picked: () => void;
  /** Closes the browser, as Add project does before the app's folder picker opens. */
  readonly close: () => void;
  /** The key of the element that takes the keys back once the card closes. */
  readonly returnKey: string;
  /** The browser's key that opens the card, which the trigger's tooltip shows. */
  readonly chord: string;
}

/** The picker of one showing of the browser; see {@link createPicker}. */
export interface Picker {
  /** Moves whenever what {@link render} or {@link card} draws changed beyond the projects. */
  version(): string;
  /** The picker's trigger in the browser's header. */
  render(view: View): UiNode | null;
  /** The card, while it is open. */
  card(view: View): UiNode | null;
  /** Opens the card, as a press on the trigger and the browser's project key do. */
  open(): void;
  /** Picks a project, or All for undefined, and keeps the choice for the next open. */
  pick(project: ProjectEntry | undefined): void;
  /**
   * Where a session started from the search runs. A picked project runs it in the project's root
   * on the project's machine, and a picked directory there. With All, it runs where the app's
   * own "New session" would over the routed session: that session's server and directory. The
   * routed project falls back to the same place until its server's lists know the session. On
   * Home with All the place is the app's to choose, so there is none here.
   */
  draftTarget(): DraftTarget | undefined;
  /** Closes the card. */
  dispose(): void;
}

/** One row of the card. */
type Row =
  | { readonly id: string; readonly type: 'all' }
  | { readonly id: string; readonly type: 'project'; readonly project: ProjectEntry }
  | { readonly id: string; readonly type: 'other'; readonly count: number }
  | { readonly id: string; readonly type: 'add' }
  | { readonly id: string; readonly type: 'server'; readonly machine: Machine };

/** The "Add project" row. */
const ADD_ROW: Row = { id: 'add', type: 'add' };

/** A project's row. */
function projectRow(project: ProjectEntry): Row {
  return { id: project.key, type: 'project', project };
}

/** The keys the card's field hands over: the list's moves, Add project, and back. */
const CARD_KEYS = ['ArrowUp', 'ArrowDown', ADD_PROJECT_CHORD];

/** Creates the picker of one showing of the browser. */
export function createPicker(win: Win, deps: PickerDeps): Picker {
  const { machines, origin, projects, search } = deps;
  const { Popover, Layout } = win.services;
  const changed = win.ctx.CreateSignal<[]>();
  const redraw = () => changed.Fire();
  let step: 'projects' | 'servers' = 'projects';
  let expanded = false;
  // The lit row: the picked one at first, then the first of every new list, as the app's search
  // starts each list on its first row.
  let active: string | undefined;
  let disposed = false;

  const routed = (): DraftTarget | undefined =>
    origin === undefined ? undefined : { server: origin.server, directory: origin.directory };

  /** The connected machines a project can be added on, the app's own first. */
  const addable = () => machines.servers().filter((machine) => machine.connected);

  /** The rows the card lists now. */
  const rowsOf = (): Row[] => {
    const query = search.Text().trim();
    if (step === 'servers') {
      const needle = query.toLowerCase();
      return addable()
        .filter((machine) => machine.name.toLowerCase().includes(needle))
        .map((machine): Row => ({ id: `server:${machine.key}`, type: 'server', machine }));
    }
    const adds = addable().length > 0 ? [ADD_ROW] : [];
    const entries = projects.entries();
    if (query !== '') return [...searchProjects(entries, query).map(projectRow), ...adds];
    const { recent, others } = splitRecent(entries);
    const rest: Row[] = expanded
      ? others.map(projectRow)
      : others.length > 0
        ? [{ id: 'other', type: 'other', count: others.length }]
        : [];
    return [{ id: ALL_KEY, type: 'all' }, ...recent.map(projectRow), ...rest, ...adds];
  };

  /** The lit row of a list: the chosen one while the list holds it, else the first. */
  const litOf = (rows: readonly Row[]) => rows.find((row) => row.id === active) ?? rows[0];

  /** Closes the card, and gives the keys back to the browser. */
  const closeCard = () => {
    if (Popover.IsOpen(PICKER_POPOVER)) Popover.Close();
  };

  /** Picks a project, or All for undefined, unless already picked; see {@link Picker.pick}. */
  const pick = (project: ProjectEntry | undefined) => {
    if ((project?.key ?? ALL_KEY) === projects.pickedKey()) return;
    machines.select(project === undefined ? { type: 'all' } : project.pick);
    // Only a pick writes, so the older `rail` and `allProjects` are dropped here.
    browserPrefs(win).Set({ pick: project === undefined ? 'all' : 'project' });
    deps.picked();
  };

  /**
   * Adds a project through the app's folder picker, which adds the folder as a project on the
   * machine and opens a new session there (`Layout.OpenProject`). That session is where the user
   * goes next, so the browser closes first.
   */
  const add = (machine: Machine) => {
    closeCard();
    deps.close();
    Layout.OpenProject(machine.key, win.t('browser.picker.openTitle'));
  };

  /** Runs a row: picks, adds, or steps in. */
  const choose = (row: Row | undefined) => {
    if (row === undefined) return;
    if (row.type === 'all' || row.type === 'project') {
      closeCard();
      pick(row.type === 'all' ? undefined : row.project);
      return;
    }
    if (row.type === 'server') return add(row.machine);
    if (row.type === 'other') {
      expanded = true;
      active = splitRecent(projects.entries()).others[0]?.key;
      return redraw();
    }
    // With more than one machine the app asks which one first.
    const [only, ...more] = addable();
    if (only === undefined) return;
    if (more.length === 0) return add(only);
    step = 'servers';
    active = undefined;
    search.SetText('');
    redraw();
  };

  /** Moves the lit row by `delta`, clamped to the list. */
  const move = (delta: number) => {
    const rows = rowsOf();
    const index = rows.findIndex((row) => row.id === litOf(rows)?.id);
    active = rows[Math.min(rows.length - 1, Math.max(0, index + delta))]?.id;
    redraw();
  };

  // The field is the window's, shared by every showing: these end with the showing.
  const connections = [
    search.Changed.Connect(() => {
      active = undefined;
      redraw();
    }),
    search.KeyPressed.Connect((name) => {
      const key = name.toLowerCase();
      if (key === 'arrowdown') move(1);
      else if (key === 'arrowup') move(-1);
      else if (key === ADD_PROJECT_CHORD) choose(ADD_ROW);
      else if (key === 'escape') {
        // Back from the machines to the projects, with Add project lit.
        step = 'projects';
        search.SetText('');
        active = ADD_ROW.id;
        redraw();
      }
    })
  ];

  /** Opens the card on the projects step, the current pick active, with an empty search. */
  const open = () => {
    if (disposed) return;
    projects.want();
    step = 'projects';
    search.SetText('');
    const picked = projects.pickedKey();
    // A pick among the rest opens with them listed, so its row and check show.
    expanded = splitRecent(projects.entries()).others.some((project) => project.key === picked);
    active = picked;
    redraw();
    Popover.Open({
      id: PICKER_POPOVER,
      anchorKey: PICKER_SPOT,
      triggerKey: deps.returnKey,
      side: 'bottom',
      align: 'center',
      gap: 0
    });
    search.Focus();
  };

  /** The name the trigger shows: the picked project's, else All. */
  const triggerName = (picked: ProjectEntry | undefined) => {
    if (picked !== undefined) return picked.look.name;
    const pick = machines.pick();
    if (pick.type === 'all') return win.t('browser.picker.all');
    // The routed project before its server's lists know the routed session.
    const directory =
      pick.type === 'directory' ? pick.directory : pick.type === 'routed' ? origin?.directory : '';
    const trimmed = (directory ?? '').replace(/[/\\]+$/, '');
    return (
      trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) ||
      win.t('browser.picker')
    );
  };

  /** One row as the app's "Search projects" draws it. */
  const rowNode = (row: Row, lit: boolean, picked: string | undefined): UiNode => {
    const label =
      row.type === 'project'
        ? row.project.look.name
        : row.type === 'server'
          ? row.machine.name
          : row.type === 'all'
            ? win.t('browser.picker.all')
            : row.type === 'other'
              ? win.t('browser.picker.other')
              : win.t('browser.picker.add');
    const glyph = (name: IconName) => ui.icon(name, { size: 16, color: 'icon-weak' });
    const title = (muted: boolean) =>
      ui.text(label, {
        key: 'title',
        size: 13,
        weight: 440,
        tracking: -0.04,
        color: muted ? 'text-muted' : 'text-chrome',
        truncate: true,
        noWrap: true,
        shrink: true
      });
    const children: UiNode[] = [];
    if (row.type === 'project') {
      const { project } = row;
      const name: UiNode[] = [title(false)];
      if (project.machine !== undefined) {
        // The app's server tag (`servers::tag`, servers.rs:230-245).
        name.push(
          ui.row(
            {
              key: 'machine',
              h: 16,
              maxW: 160,
              px: 4,
              gap: 3,
              radius: 2,
              align: 'center',
              fill: 'surface-3',
              help: project.machine
            },
            [
              ui.icon('globe', { size: 12, color: 'text-muted' }),
              ui.text(project.machine, {
                size: 11,
                weight: 530,
                color: 'text-muted',
                truncate: true,
                noWrap: true,
                shrink: true
              })
            ]
          )
        );
      }
      children.push(
        projectAvatar('avatar', project.look),
        ui.row({ key: 'text', grow: 1, shrink: true, minW: 0, gap: 6, align: 'center' }, [
          // The name keeps its width, up to the app's cap, and the path gives way first.
          ui.row({ key: 'name', maxW: 280, gap: 6, align: 'center', shrink: false }, name),
          ui.text(project.look.root, {
            key: 'path',
            size: 13,
            weight: 440,
            tracking: -0.04,
            color: 'text-faint',
            truncate: true,
            noWrap: true,
            shrink: true,
            grow: 1,
            dir: 'ltr'
          })
        ])
      );
      if (project.running > 0) {
        const running = win.t('browser.projects.running', { count: project.running });
        children.push(
          ui.row({ key: 'running', gap: 4, align: 'center', help: running, label: running }, [
            runningMark(win, 'spinner', 12),
            ui.text(String(project.running), {
              size: 11,
              tracking: 0.05,
              color: 'icon-weak',
              tabular: true
            })
          ])
        );
      }
      if (project.unread) children.push(dot('unread', win.t('browser.unread')));
    } else if (row.type === 'server') {
      const here = row.machine.builtin || row.machine.local;
      children.push(glyph(here ? 'monitor' : 'globe'), title(false));
    } else if (row.type === 'all') {
      children.push(glyph('workspace'), title(false));
    } else if (row.type === 'other') {
      children.push(
        glyph('menu'),
        title(true),
        ui.text(String(row.count), { key: 'count', size: 13, color: 'text-faint', tabular: true })
      );
    } else {
      children.push(
        glyph('plus'),
        title(true),
        ui.spacer({ key: 'gap' }),
        keyChips(ADD_PROJECT_CHORD, win.services.App.Platform)
      );
    }
    if (row.id === picked) children.push(glyph('check'));
    return ui.row(
      {
        key: `picker:${row.id}`,
        role: 'button',
        label,
        selected: lit,
        w: 'full',
        h: 32,
        pl: 8,
        pr: 6,
        gap: 8,
        align: 'center',
        radius: 6,
        // The old card's lit row: white at 10% in dark, the hover overlay in light.
        ...(lit ? { fill: 'surface-selected' as const } : {}),
        hoverTransition: 'instant',
        onHover: (event) => {
          if (event.entered !== true || active === row.id) return;
          active = row.id;
          redraw();
        },
        onPress: () => choose(row)
      },
      children
    );
  };

  /** The card's list: a heading over the expanded rest, a rule before Add project. */
  const list = (rows: readonly Row[]): UiNode[] => {
    if (rows.length === 0) {
      return [
        ui.col({ key: 'picker:empty', w: 'full', h: 120, center: true }, [
          ui.text(win.t('browser.picker.empty'), { size: 13, color: 'text-muted' })
        ])
      ];
    }
    const lit = litOf(rows)?.id;
    const picked = projects.pickedKey();
    const firstOther =
      expanded && step === 'projects' && search.Text().trim() === ''
        ? splitRecent(projects.entries()).others[0]?.key
        : undefined;
    const nodes: UiNode[] = [];
    rows.forEach((row, index) => {
      if (row.id === firstOther) {
        nodes.push(
          ui.row(
            { key: 'picker:other-title', w: 'full', h: 30, px: 8, pt: 10, pb: 2, align: 'center' },
            [ui.text(win.t('browser.picker.other'), { size: 12, color: 'text-faint' })]
          )
        );
      }
      if (row.type === 'add' && index > 0) {
        nodes.push(ui.box({ key: 'picker:rule', h: 0.5, mx: -6, my: 2, fill: 'border-base' }));
      }
      nodes.push(rowNode(row, row.id === lit, picked));
    });
    return nodes;
  };

  return {
    version: () => `${changed.Version()}:${search.Version()}:${projects.version()}`,
    render() {
      const picked = projects.picked();
      const name = triggerName(picked);
      const pick = machines.pick();
      return ui.tooltip({ key: 'picker:tip', side: 'bottom' }, [
        ui.row(
          {
            key: 'picker',
            role: 'button',
            label: `${win.t('browser.picker')}: ${name}`,
            h: 24,
            maxW: 240,
            px: 6,
            gap: 4,
            align: 'center',
            radius: 6,
            border: 'border-weak',
            borderWidth: 1,
            hover: 'surface-hover',
            cursor: 'pointer',
            onPress: () => {
              if (Popover.IsOpen(PICKER_POPOVER)) closeCard();
              else open();
            }
          },
          [
            picked !== undefined
              ? projectAvatar('picker:avatar', picked.look)
              : ui.icon(pick.type === 'all' ? 'workspace' : 'folder', {
                  size: 16,
                  color: 'icon-weak'
                }),
            ui.text(name, {
              size: 13,
              weight: 530,
              tracking: -0.04,
              color: 'text-chrome',
              truncate: true,
              noWrap: true,
              shrink: true
            }),
            ui.icon('chevron-down', { size: 16, color: 'icon-weak' })
          ]
        ),
        ui.row({ gap: 6, align: 'center' }, [
          ui.text(win.t('browser.picker.search'), { size: 12 }),
          ui.keybind({ keys: deps.chord })
        ])
      ]);
    },
    card() {
      if (disposed) return null;
      const rows = rowsOf();
      const placeholder = win.t(
        step === 'servers' ? 'browser.picker.servers' : 'browser.picker.search'
      );
      return ui.col(
        {
          key: 'picker:card',
          role: 'group',
          label: placeholder,
          // The app draws a plugin popover without a surface of its own: the card is the
          // app's large dialog, with its fill, hairline and shadow.
          w: PICKER_WIDTH,
          radius: 12,
          fill: 'bg-base',
          shadow: 'overlay',
          clip: true
        },
        [
          ui.row(
            { key: 'picker:search', w: 'full', h: 28, mt: 6, px: 12, gap: 8, align: 'center' },
            [
              ui.icon('magnifying-glass', { size: 16, color: 'icon-weak' }),
              ui.field({
                key: 'picker:field',
                editor: search,
                label: placeholder,
                placeholder,
                variant: 'bare',
                grow: 1,
                keys: step === 'servers' ? [...CARD_KEYS, 'Escape'] : CARD_KEYS,
                onSubmit: () => choose(litOf(rowsOf()))
              })
            ]
          ),
          ui.box({ key: 'picker:divider', w: 'full', h: 0.5, mt: 6, mb: 2, fill: 'border-base' }),
          ui.col(
            {
              key: 'picker:results',
              role: 'list',
              label: win.t('browser.picker'),
              w: 'full',
              maxH: LIST_HEIGHT,
              scrollY: true,
              px: 6,
              pt: 4,
              pb: 6,
              gap: 2
            },
            list(rows)
          )
        ]
      );
    },
    open,
    pick,
    draftTarget() {
      const pick = machines.pick();
      if (pick.type === 'all') return routed();
      const project = projects.picked();
      if (project !== undefined) return { server: project.server, directory: project.look.root };
      if (pick.type === 'directory') return { server: pick.server, directory: pick.directory };
      return pick.type === 'routed' ? routed() : undefined;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const connection of connections) connection.Disconnect();
      closeCard();
    }
  };
}
