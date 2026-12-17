// The window's calls that wait on a forge (`refresh`, `pull.details`). A `pull.details` can take
// 15 s, and the header, the side tab and the composer pill of every open tab ask together, so
// they run one at a time per server here and leave the server's other request slots to
// everything else. Each call has its own timeout (src/gui/rpc.ts), so a hung one never holds the
// line for long.

/** Runs forge-bound calls one at a time per server, in call order. */
export interface ForgeLine {
  /** Runs `job` once the calls before it on `server` settled. */
  run<T>(server: string, job: () => Promise<T>): Promise<T>;
}

/** Creates an empty {@link ForgeLine}. Call it once per window. */
export function createForgeLine(): ForgeLine {
  const tails = new Map<string, Promise<unknown>>();
  return {
    run(server, job) {
      const before = tails.get(server) ?? Promise.resolve();
      const result = before.then(job, job);
      const tail = result.then(
        () => undefined,
        () => undefined
      );
      tails.set(server, tail);
      void tail.then(() => {
        if (tails.get(server) === tail) tails.delete(server);
      });
      return result;
    }
  };
}
