import { ui } from '../kit/host.js';
import type { Win } from '../kit/window.js';
import type { MachinePick, Machines, Origin } from './machines.js';

// The project picker in the browser's header: every machine's projects, and All. For now it
// names the pick the browser lists; `alt+p` and a press do nothing yet.

/** Where a new session runs: a server's key and a directory on it. */
export interface DraftTarget {
  readonly server: string;
  readonly directory: string;
}

/** What {@link createPicker} needs from the showing it belongs to. */
export interface PickerDeps {
  readonly machines: Machines;
  /** The routed session the browser opened on; undefined on Home. */
  readonly origin: Origin | undefined;
  /** Runs after each new pick, for the browser to select the first row of the new list. */
  readonly picked: () => void;
  /** Closes the browser, as Add project does before the app's folder picker opens. */
  readonly close: () => void;
}

/** The picker of one showing of the browser; see {@link createPicker}. */
export interface Picker {
  /** Moves whenever what {@link render} draws changed beyond the machines. */
  version(): string;
  /** The picker's trigger in the browser's header. */
  render(view: View): UiNode | null;
  /** Opens the picker, as `alt+p` does. */
  open(): void;
  /**
   * Where a session started from the search runs. A picked directory runs it there on its
   * machine. With All, it runs where the app's own "New session" would over the routed session:
   * that session's server and directory. The routed project runs it there too. On Home with All
   * the place is the app's to choose, so there is none here.
   */
  draftTarget(): DraftTarget | undefined;
}

/** The last segment of a path, which names a project or a directory. */
function baseName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || path;
}

/** Creates the picker for one showing of the browser. */
export function createPicker(win: Win, deps: PickerDeps): Picker {
  const { machines, origin } = deps;
  const routed = (): DraftTarget | undefined =>
    origin === undefined ? undefined : { server: origin.server, directory: origin.directory };
  /** What the trigger names: All, or the picked project's or directory's name. */
  const name = (pick: MachinePick): string => {
    if (pick.type === 'all') return win.t('browser.picker.all');
    if (pick.type === 'directory') return baseName(pick.directory);
    if (pick.type === 'routed' && origin !== undefined) return baseName(origin.directory);
    return win.t('browser.picker');
  };
  return {
    version: () => '',
    render() {
      const label = name(machines.pick());
      return ui.row({ key: 'picker', h: 28, px: 6, gap: 6, align: 'center', maxW: 240 }, [
        ui.icon('folder', { size: 16, color: 'icon-weak' }),
        ui.text(label, { size: 13, color: 'text-base', truncate: true, noWrap: true })
      ]);
    },
    open() {},
    draftTarget() {
      const pick = machines.pick();
      if (pick.type === 'directory') return { server: pick.server, directory: pick.directory };
      if (pick.type === 'project') return undefined;
      return routed();
    }
  };
}
