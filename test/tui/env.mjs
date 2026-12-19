const NAMES = ['DISPLAY', 'WAYLAND_DISPLAY', 'BROWSER'];

/**
 * Runs `run` with the display and `BROWSER` variables set to `env`, the ones it omits cleared.
 * It changes `process.env`, so tests that use it must not run concurrently.
 */
export async function withBrowserEnv(env, run) {
  const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
  for (const name of NAMES) {
    if (env[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  try {
    await run();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
