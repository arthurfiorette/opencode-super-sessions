import { type MountedSession, type PluginIconName, usePlugin } from '@opencode/plugin/gui';
import {
  createEffect,
  createMemo,
  createSelector,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  untrack
} from 'solid-js';
import { machineTag } from '../../host/gui.js';
import { activityTime, isBusy, isUnread } from '../../host/session-info.js';
import { waitingFor } from '../browser/list.js';
import type { Machines } from '../browser/machines.js';
import type { Pins, ShownPin } from '../pins.js';
import { createProjectLooks, type ProjectLooks } from '../project-looks.js';
import { sameList } from './working.js';
import { type ShelfEntry, ShelfHeader, WorkingRow } from './working-section.js';

// The side tab's Pinned section, above Working: the window's pins in pin order, in the same shelf
// markup (WORKING_SHELF in src/host/gui.ts), each with the key that opens it and an unpin button.
// A session may list here and in Working, as the app's own Pinned rows and tabs may.

/** The published id of the command that opens the pin in `slot` (src/gui/index.tsx). */
export function pinCommand(plugin: string, slot: number): string {
  return `${plugin}.pin.open.${slot}`;
}

/** Props of {@link PinnedSection}. */
export interface PinnedSectionProps {
  readonly pins: Pins;
  readonly machines: Machines;
  /** The routed session, whose row is marked current. */
  readonly session: MountedSession;
  /** The tab is on screen; ages catch up when it shows again. */
  readonly shown: boolean;
  readonly collapsed: boolean;
  readonly setCollapsed: (collapsed: boolean) => void;
  readonly unpinIcon: PluginIconName;
  /** Opens a pinned session as the Working rows do. */
  readonly open: (pin: ShownPin) => void;
}

/** Whether two times fall in the same minute, the finest unit an age shows. */
function sameMinute(a: number, b: number): boolean {
  return Math.floor(a / 60_000) === Math.floor(b / 60_000);
}

/**
 * The "Pinned" header, collapsible, over the pins, or a muted line with how to pin when there is
 * none. It sizes to its rows and scrolls past the room the tab gives it (side.css).
 */
export function PinnedSection(props: PinnedSectionProps) {
  const ctx = usePlugin();
  const [now, setNow] = createSignal(Date.now(), { equals: sameMinute });
  const ticker = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(ticker));
  createEffect(() => {
    if (props.shown) untrack(() => setNow(Date.now()));
  });
  // Keyed by pin, so a pin's state change updates its row and a new order moves the rows.
  const keys = createMemo(() => props.pins.shown().map((pin) => pin.key), [], {
    equals: sameList
  });
  const byKey = createMemo(() => new Map(props.pins.shown().map((pin) => [pin.key, pin])));
  const routedKey = createMemo(() => `${props.session.server.id}\n${props.session.id}`);
  const isCurrent = createSelector(routedKey);
  const looks = createProjectLooks(() => {
    const project = props.session.project;
    return project === undefined
      ? undefined
      : { server: props.session.server.id, id: project.id, name: project.name, icon: project.icon };
  });
  const headerId = `ss-pinned-${createUniqueId()}`;

  return (
    <section class="ss-working ss-pinned" aria-labelledby={headerId}>
      <span class="ss-working-rule" aria-hidden="true" />
      <ShelfHeader
        id={headerId}
        label={ctx.t('side.pinned')}
        count={keys().length}
        collapsed={props.collapsed}
        setCollapsed={props.setCollapsed}
      />
      <Show when={!props.collapsed}>
        <Show
          when={keys().length > 0}
          fallback={
            <p class="ss-working-none">
              {ctx.t('side.pinned.none')}
              <span class="ss-pinned-tip">{ctx.t('side.pinned.tip')}</span>
            </p>
          }
        >
          <div class="ss-working-rows">
            <For each={keys()}>
              {(key) => {
                const pin = createMemo(() => byKey().get(key));
                return (
                  <Show when={pin()}>
                    {(item) => (
                      <PinnedRow
                        pin={item()}
                        machines={props.machines}
                        current={isCurrent(key)}
                        looks={looks}
                        now={now()}
                        unpinIcon={props.unpinIcon}
                        onOpen={() => props.open(item())}
                        onUnpin={() => props.pins.remove(item().server.id, item().session.id)}
                      />
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </section>
  );
}

/** Props of {@link PinnedRow}. */
interface PinnedRowProps {
  readonly pin: ShownPin;
  readonly machines: Machines;
  readonly current: boolean;
  readonly looks: ProjectLooks;
  readonly now: number;
  readonly unpinIcon: PluginIconName;
  readonly onOpen: () => void;
  readonly onUnpin: () => void;
}

/**
 * A pin as a Working row with the same markers, the key that opens it at the end of its title
 * line (its slot while unbound) and an unpin button over its end on hover. The button sits
 * beside the row's own button, since a button cannot hold another.
 */
function PinnedRow(props: PinnedRowProps) {
  const ctx = usePlugin();
  const entry = createMemo((): ShelfEntry => {
    const { server, session } = props.pin;
    const waiting = waitingFor(server.data.session, session.id);
    // Never makes a browser model: a server the browser never listed has none to ask.
    const running =
      isBusy(session) || (props.machines.made(server.id)?.isRunning(session.id) ?? false);
    return {
      server,
      session,
      attention:
        waiting !== undefined
          ? 'waiting'
          : running
            ? 'running'
            : isUnread(session)
              ? 'unread'
              : undefined,
      waiting,
      at: activityTime(session)
    };
  });
  const keys = () =>
    props.pin.slot <= 9 ? ctx.keybinds.keybind(pinCommand(ctx.id, props.pin.slot)) : [];
  return (
    <div class="ss-pinned-item">
      <WorkingRow
        entry={entry()}
        current={props.current}
        looks={props.looks}
        machine={machineTag(props.pin.server, props.machines.servers().length)}
        now={props.now}
        onOpen={props.onOpen}
        hint={
          <Show when={props.pin.slot <= 9}>
            <span class="ss-pinned-key">
              <Show when={keys().length > 0} fallback={props.pin.slot}>
                <ctx.ui.Keybind keys={keys()} />
              </Show>
            </span>
          </Show>
        }
      />
      <span class="ss-pinned-actions">
        <ctx.ui.Tooltip value={ctx.t('browser.unpin')}>
          <ctx.ui.IconButton
            icon={props.unpinIcon}
            size="small"
            label={ctx.t('browser.unpin')}
            onClick={(event) => {
              event.stopPropagation();
              props.onUnpin();
            }}
          />
        </ctx.ui.Tooltip>
      </span>
    </div>
  );
}
