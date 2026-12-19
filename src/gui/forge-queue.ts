// The window's calls that wait on a forge (`refresh`, `pull.details`) outside the browser. A
// `pull.details` can take 15 s, and the Work lists, headers and the pill of every open tab ask at
// once, so together they would keep a server busy while the browser's own reads wait. They run
// one at a time per server here instead. Servers do not share a line.

/**
 * How long one call may hold its server's line, in seconds. The server's `gh` and `glab` calls
 * time out at 20 s, so a call past this is hung, and the calls behind it must not wait for it.
 * It is also the timeout the task passes to its request: the app cannot abort one under way.
 */
export const CALL_TIMEOUT = 30;

/** Runs forge-bound calls one at a time per server, in call order. */
export interface ForgeQueue {
  /**
   * Runs `task` once the calls before it on `server` (a server's key) finished. Once
   * {@link CALL_TIMEOUT} passed, the next call starts whether or not the task settled.
   */
  run<T>(server: string, task: () => Promise<T>): Promise<T>;
}

/** One server's line: whether a call holds it, and the calls waiting, oldest first. */
interface Line {
  busy: boolean;
  waiting: Array<() => void>;
}

/** Creates an empty {@link ForgeQueue}. Call it once per window. */
export function createForgeQueue(): ForgeQueue {
  const lines = new Map<string, Line>();

  /** Starts the oldest waiting call of `line` when nothing holds it. */
  const advance = (line: Line) => {
    if (line.busy) return;
    const next = line.waiting.shift();
    if (next === undefined) return;
    line.busy = true;
    next();
  };

  return {
    run(server, task) {
      let line = lines.get(server);
      if (line === undefined) {
        line = { busy: false, waiting: [] };
        lines.set(server, line);
      }
      const own = line;
      return new Promise((resolve, reject) => {
        /** Runs the task while it holds the line. */
        const start = () => {
          let held = true;
          /** Hands the line on, once. */
          const release = () => {
            if (!held) return;
            held = false;
            clearTimeout(timer);
            own.busy = false;
            advance(own);
          };
          const timer = setTimeout(release, CALL_TIMEOUT * 1000);
          task().then(resolve, reject).finally(release);
        };
        own.waiting.push(start);
        advance(own);
      });
    }
  };
}
