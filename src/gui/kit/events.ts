import type { OpenCodeEvent } from '@opencode/client';
import { reachableEvents } from '../../host/gui.js';
import { JOB_EVENT } from '../../host/jobs.js';

// The servers' session events for the window. The app keeps every signal `Server.OnEvent` hands
// out for the life of the plugin half (packages/desktop/apps/desktop/src/plugin_host/services/
// session.rs:643-657 at v2.6.4), so the window asks for one per kind of event it reads, of every
// server this copy reaches, and hands the events on to whoever listens for their type.

/** A server event of one type, as the TypeScript client types it. */
type EventOf<Type extends OpenCodeEvent['type']> = Extract<OpenCodeEvent, { type: Type }>;

/** An event with the key of the server that sent it. */
interface ServerEventOf<Type extends OpenCodeEvent['type']> {
  readonly type: Type;
  readonly data: EventOf<Type>['data'];
  /** The key of the server it came from, `local` for the app's own. */
  readonly server: string;
}

/** The session events of every connected server; see {@link createEvents}. */
export interface WindowEvents {
  /** Calls `handler` for every event of `type`, until the returned function runs. */
  on<Type extends OpenCodeEvent['type'] & (`session.${string}` | typeof JOB_EVENT)>(
    type: Type,
    handler: (event: ServerEventOf<Type>) => void
  ): () => void;
}

/** Creates the window's event feed over the app's `Server` service. Call it once per window. */
export function createEvents(server: Pick<ServerService, 'OnEvent'>): WindowEvents {
  const handlers = new Map<string, Set<(event: ServerEventOf<never>) => void>>();
  for (const prefix of ['session.', JOB_EVENT]) {
    reachableEvents(server, prefix).Connect((event) => {
      const listening = handlers.get(event.type);
      if (listening === undefined) return;
      const shaped = { type: event.type, data: event.data, server: event.serverId };
      // A copy: a handler may stop listening while it runs.
      for (const handler of [...listening]) handler(shaped as ServerEventOf<never>);
    });
  }
  return {
    on(type, handler) {
      let listening = handlers.get(type);
      if (listening === undefined) {
        listening = new Set();
        handlers.set(type, listening);
      }
      const entry = handler as unknown as (event: ServerEventOf<never>) => void;
      listening.add(entry);
      return () => listening.delete(entry);
    }
  };
}
