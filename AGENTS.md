# OpenCode Super Sessions

Standalone OpenCode V2 plugin. User docs live in `README.md`. Contribution guidelines, architecture and rationale live in `CONTRIBUTING.md`. Where the docs and the code disagree, the code wins.

## Boundaries

- Do not modify OpenCode or import its private Core/Server modules. Use public V2 APIs only, and check the installed types before relying on one.
- Do not publish npm releases or change user configuration without explicit authorization.
- Never commit credentials or local OpenCode state.
- Keep all `@opencode/*` dependencies pinned to the same exact version, and `effect` to the exact version that `@opencode/plugin` depends on.
- `./rpc` must stay importable by clients without loading OpenTUI.
- New host assumptions (command ids, priorities, event fields, payload shapes, API semantics, host file paths) go in `src/host/*` with a link to the host source line, and get a contract test in `test/contract` that reads the host through that accessor. See the Compatibility section of `CONTRIBUTING.md`.

## Invariants

Changes must preserve these. `CONTRIBUTING.md` explains the reasoning.

- Never write OpenCode's database, `cli.json` or the host's `session.json`. The plugin writes only its own key in session metadata (`super-sessions`), its plugin storage and its data directory.
- Every session metadata write goes through the write queue in `src/server/queue.ts`. `session.update({ metadata })` replaces the whole object, and other metadata keys must survive. A stored `super-sessions` value that does not parse is never overwritten.
- State shared across Locations lives on `globalThis[Symbol.for('opencode-super-sessions')]`. Exactly one process-wide event subscriber and one sweeper run.
- Only the server plugin runs `gh`, `glab` and `git`, through `src/process.ts`: no shell, the environment from `src/environment.ts`, a timeout, an output cap, and the home directory as working directory. The TUI only starts the OS URL opener in `src/browser.ts`, for http(s) URLs.
- A forge is asked only about hosts in `src/server/hosts.ts`: its `defaultHost`, `gitlab.hosts` and hosts of recognized git remotes. GitHub Enterprise tokens reach `gh` only for a host other than github.com.
- Detection never tracks refs from assistant text; those are mentions only. A bare `#N` is accepted only from user prompts, against the session's repository, after the forge confirms it.
- A dismissed ref is never added back automatically. Only explicit `agent` and `manual` links lift a dismissal.
- The plugin never makes a model request on its own. Notices to the agent are posted only from the `prompt` hook, before a steer prompt to an idle session, with `resume: false`.
- Snapshot refreshes never write session metadata; only link changes do.
- A keymap `run` that may fall through stays synchronous and returns a literal `false`.
- Archiving happens only through the TUI's or the Desktop window's HTTP client (`setArchived`), on a user action, the user's title suffix, or auto-archive the user turned on. Auto-archive never takes pinned, running or waiting sessions, or sessions the user restored from it.
- Cleanup only removes worktrees `context.worktree.list` reports, never the main checkout, always with `force: false`, and never before the user confirmed once. Unknown facts keep a worktree, keep reasons beat every rule, local changes and commits only the worktree reaches always keep, and the decision runs again on freshly read sessions and git state right before each removal.
- On a host older than `MINIMUM` in `src/host/compat.ts` (OpenCode 2.6), the server and TUI plugins install nothing and say to upgrade OpenCode. Do not add code paths for an older host.
- On a host newer than `TESTED_UP_TO` by minor or major, the plugin keeps working and warns once per version. A browser crash falls back to the built-in list; a crash in the sidebar's Work rows hides those rows.
- The TUI degrades without the server plugin, `gh` or `glab`: titles and archiving still work.

## Verification

- Run `pnpm check` before committing.
- TUI changes need a native render test that mounts the page through OpenTUI under Bun, including cold lazy-loading. Never insert raw text nodes into box renderables.
- Desktop GUI changes need a test against the built plugin folder (`dist/gui`) through `test/gui/harness.mjs`.
- Window code (`src/gui` and every module it imports) loads no package at runtime but `@opencode/plugin` and `@opencode/ui`, through `require` in `src/gui/kit/host.ts`: no `node:*`, zod, effect or other `@opencode/*`. Type imports are fine. The app's engine runs no Node.js and lacks many globals: `tsconfig.gui.json` and `src/gui/globals.d.ts` say which exist.
- Package tests must exercise the packed build.
- Cleanup changes need a decision test for every rule and keep reason they touch; removal has no undo.
- No skipped placeholder tests or tests that duplicate implementation logic.

## Documentation

- English and concise. Keep the sponsor block and sentence-case headings. Do not invent badges, assets, or releases. No em dashes, and no semicolons in the README.
- The root README is user-facing only and covers what a user needs to install, use and configure the plugin. Implementation detail, development and architecture belong in `CONTRIBUTING.md`. Mark planned functionality as planned.
- The README is also the npm page, so images use absolute `raw.githubusercontent.com` URLs.
- Keep the README's keys and options tables in step with `src/page/view.ts` and `src/config.ts`.
