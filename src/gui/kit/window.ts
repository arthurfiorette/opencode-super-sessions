import { type WindowClient, windowClient } from '../../host/gui.js';
import { createEvents, type WindowEvents } from './events.js';
import { type Translate, translator } from './i18n.js';
import { readOptions, type WindowOptions } from './options.js';
import { createRpc, type WindowRpc } from './rpc.js';

// What every part of the window works with, made once in setup: the app's context and services,
// the plugin's options and copy, and the window's ways to reach a server. All state stays inside
// setup, which the app runs once per window and again after each reload.

/** The window's shared tools; see {@link createWindow}. */
export interface Win {
  /** The app's context, to add contributions and make signals and editors with. */
  readonly ctx: WindowContext;
  /** The app's services, each made on first use. */
  readonly services: WindowServices;
  readonly options: WindowOptions;
  readonly t: Translate;
  /** The server plugin's RPC. */
  readonly rpc: WindowRpc;
  /** The session events of every connected server. */
  readonly events: WindowEvents;
  /** The HTTP routes of a server, by its key. */
  client(server: string): WindowClient;
}

/** Creates the {@link Win} of a window from the context its setup received. */
export function createWindow(ctx: WindowContext): Win {
  const services = ctx.services;
  const clients = new Map<string, WindowClient>();
  return {
    ctx,
    services,
    options: readOptions(ctx.options),
    t: translator(services.I18n),
    rpc: createRpc(services.Server),
    events: createEvents(services.Server),
    client(server) {
      let client = clients.get(server);
      if (client === undefined) {
        client = windowClient(services.Server, server);
        clients.set(server, client);
      }
      return client;
    }
  };
}
