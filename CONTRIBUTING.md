# Contributing

Bug reports and pull requests are welcome. User documentation is in the [README](README.md). [AGENTS.md](AGENTS.md) lists the boundaries and invariants every change must keep, for people and coding agents alike.

## Pull requests

- Open an issue first for larger changes, so the approach is agreed before the work.
- Run `pnpm check` before pushing. CI runs it on Linux, macOS and Windows.
- TUI changes need a native render test (see [Tests](#tests)). A new assumption about OpenCode goes in `src/host/*` with a contract test (see [Compatibility](#compatibility)).
- Update the README when a key, setting or option changes.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), such as `fix(tui): ...` or `feat: ...`.

A GitHub release tagged `v<package.json version>` publishes to npm through `publish.yml`.

## Development

Use Node.js 24.16+, pnpm 12 and Bun 1.3.14 for the native TUI tests. The contract tests start the real `opencode` binary, so it must be on `PATH` or named by `OPENCODE_BIN`, at the version of the pinned `@opencode/sdk`. To try a local build, run `pnpm build` and set the plugin entry's `package` to the absolute path of the repository.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm check
```

| Command                 | Purpose                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm build`            | Compile ESM and TypeScript declarations into `dist/`, then the Desktop plugin folder `dist/gui`         |
| `pnpm format`           | Apply the shared Biome configuration                                                                    |
| `pnpm lint`             | Check formatting and lint rules                                                                         |
| `pnpm lint-fix`         | Apply Biome's fixes, unsafe ones included                                                               |
| `pnpm lint-ci`          | Check formatting and lint rules without writing files                                                   |
| `pnpm test-types`       | Typecheck source and tests                                                                              |
| `pnpm test`             | Build, then run the unit tests                                                                          |
| `pnpm test:integration` | Build, then load the plugin in an isolated `@opencode/sdk` host                                         |
| `pnpm test:contract`    | Build, then check host assumptions against a real host and the real TUI                                 |
| `pnpm test:tui`         | Build, then mount the compiled views through OpenTUI under Bun                                          |
| `pnpm test:gui`         | Build, then run the Desktop plugin's `init.js` in Node with a fake window context                       |
| `pnpm test:package`     | Pack, install and import the packed build                                                               |
| `pnpm check`            | Lint, build, typecheck, then the unit, integration, contract, native TUI, Desktop GUI and package tests |

SDK native parser addons may require Python and a C/C++ build toolchain. Their build scripts are approved in `pnpm-workspace.yaml`.

`pnpm demo` starts a real TUI on fake sessions and forge data for screenshots, isolated from your own OpenCode data; see [demo/README.md](demo/README.md).

The benchmarks in `scripts/` time the paths that block the daemon, against a build, and are not part of `pnpm check`. Build first; each takes `--plugin` to compare another checkout, and its header comment gives the full usage.

| Script                          | Times                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `node scripts/bench-refs.mjs`   | `refs`, `refresh` and `done.facts` on an in-process host with a few hundred sessions |
| `node scripts/bench-repo.mjs`   | The repository resolver over `--dirs`, cold, warm and past the branch cache          |
| `node scripts/bench-search.mjs` | Message search over `--db`, a copy of a `search.db`                                  |

## Tests

| Layer       | Files                       | Runner        | Covers                                                                                                                                                                                                                                                                                                                                    |
| ----------- | --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `test/unit`                 | `tsx --test`  | Detection, push detection, which branch pull requests count for a session, ref parsing, work link recognition, Done, caches, `gh` and `glab` output from captured fixtures (`test/fixtures/github`, `test/fixtures/gitlab`), the forge host list, the write queue, cleanup decisions, the URL opener's scheme filter, the version guard   |
| Integration | `test/integration`          | `tsx --test`  | The built plugin in an `@opencode/sdk` host run from `test/fixtures` in a child process with a throwaway home: RPC per Location, links, detection against `test/fixtures/fake-gh.mjs`, a `git push` to a local bare repository, the history scan of an imported session, and cleanup on a real temporary git repository                   |
| Contract    | `test/contract`             | `tsx --test`  | The host assumptions listed under [Compatibility](#compatibility), against a real host and, in `tui.test.ts`, the real TUI                                                                                                                                                                                                                |
| Native TUI  | `test/tui`                  | `bun test`    | The compiled browser, settings dialog and sidebar mounted with OpenTUI's `testRender`, including the cold lazy load                                                                                                                                                                                                                       |
| Desktop GUI | `test/gui`                  | `node --test` | The built `dist/gui/init.js` evaluated as CommonJS with only `@opencode/plugin` and `@opencode/ui`, a fake `task` clock and a fake `WindowContext` (`test/gui/harness.mjs`), reading the `ui.*` trees the window draws; also that every icon it names ships in `icons/` or is the app's, and that every store it uses is in `plugin.toml` |
| Package     | `scripts/check-package.mjs` | Node          | `npm pack`, an install into a temporary directory, the `.`, `./tui`, `./rpc` and `./gui-experimental` exports, `Host.resolve` finding all four with a Psychoscript Desktop half, the packed `plugin.toml` with its version filled in, and `init.js` requiring only `@opencode/plugin` and `@opencode/ui` and exporting the window's setup |

The contract tests in `test/contract/server.test.ts` run against an in-process host from `@opencode/sdk` with a scripted OpenAI-compatible model on loopback (`test/contract/harness.ts`), so the real agent loop, tool registry and title agent run without a model provider or network. The harness replaces the environment before the SDK loads, so nothing touches the developer's OpenCode config, credentials or sessions.

`test/contract/tui.test.ts` is the smoke test. It starts `opencode --standalone` (`OPENCODE_BIN`, else the `opencode` on `PATH`) headless through OpenCode's Drive harness (`OPENCODE_DRIVE` with `OPENCODE_DRIVE_RENDERER=headless`) and drives one launch through `<leader>l`, a peek with `space`, `down`, `up` and `esc`, a rename with `ctrl+r`, the palette with `ctrl+p`, and a new session from the search with `ctrl+n`. Drive is the host's own test harness, not a plugin API; when only the smoke test fails on a new release, check whether Drive changed first.

CI (`.github/workflows/ci.yml`) runs `pnpm check` on Linux, Windows and macOS. It installs `@opencode/cli` at the version of the pinned `@opencode/sdk` under the runner's temp directory and exports `OPENCODE_BIN`. The publish workflow (`.github/workflows/publish.yml`) installs it the same way before its own `pnpm check`.

Every `node:test` test has a 60 second default timeout unless it sets a longer one, and the integration and contract runs pass `--test-force-exit`, so a hung test fails with its name instead of holding the job open. Tests that start servers or child processes close them in `t.after`, which also runs on failure and timeout. The CI and publish jobs stop after 20 minutes.

## Architecture

### Server runtime

`src/index.ts` is the server plugin. The daemon calls its `setup` once per Location (project directory), and module state is not shared between Locations, so everything shared hangs off `globalThis[Symbol.for('opencode-super-sessions')]` (`getRuntime` in `src/server/runtime.ts`). The runtime holds the forge providers, the snapshot and branch caches, the repository resolver, the write queue, the event hub, the message index, the backfill job and the settings store. The first Location's options win; a Location with different options logs a warning once, and the change applies after a daemon restart.

The runtime belongs to one build of the code, identified by the runtime module's file URL and modification time. The host loads new code into a running daemon: a local plugin reloads when its files change, and `plugin.update` installs into a new directory that the next activation imports. Cache entries may change shape between builds, so the first Location on a new build disposes the old runtime (event subscriber, sweeper timers, message index handle) and creates its own. Locations still on the old module keep answering from their disposed runtime until the host reloads them. A build that lost the runtime never takes it back: the host sets the old module up again when the new one fails in a Location, and that setup gets a disposed runtime of its own, so the two builds never trade the subscriber and sweeper. A runtime from before this check has no `dispose` and stops only as its Locations detach.

Each Location registers its own tools, shell hook, `context` hook for the agent instruction and RPC handlers, all backed by the runtime. Invalid options register inert handlers instead, so the TUI degrades to titles only.

### Metadata and the write queue

Links live in session metadata under `super-sessions` (`src/refs/ref.ts`), as `{ v: 1, links, urls?, dismissed, done?, doneAt?, scanned?, pushed?, activeAt?, noticed? }`. `urls` holds [work links](#work-links). `done` is the user's Done mark from `done.set`, and `doneAt` is when it was set to `true`, which auto-archive counts days from. `scanned` is `{ scannedAt, lastMessageID?, pushes? }`, written once when the [history scan](#history-scan) finished the session. `pushed` lists the branches the session pushed (at most 50), which [branch pull requests](#branch-pull-requests) read; recording one is a link change, not a snapshot refresh, so it goes through the queue like any link. The server plugin's `session.update({ metadata })` replaces the whole object, so every write goes through `src/server/queue.ts`: a per-session promise chain that reads the session, applies a pure mutation from `src/refs/store.ts` and writes only when it changed. Tools, the shell hook, events and RPC all share it, across Locations. A stored value that does not parse, such as one a newer plugin version wrote, is never replaced: the write rejects and the daemon log names the session.

Every metadata write moves the session's `time.updated` (`SessionEvent.MetadataUpdated` in the host's projector), so the plugin never reads `time.updated` as activity. `activityTime` in `src/host/session-info.ts` is `max(time.created, time.busy, time.idle)`: the start and end of the latest run, which the host sets without touching `time.updated`, and which every TUI prompt and compaction moves. Every view's order, day groups and ages (Active, Done, Archived and search alike), the tie order of search and the cleanup inactive rule read it, so archiving, restoring or marking a session Done never moves or redates its row. A session without run times (it last ran on a host older than 2.2.0, or it never ran) has only `time.updated`, so the first write the queue makes to such a session also stores the `time.updated` it is about to overwrite as `activeAt`, and `activityTime` reads that instead. Archiving, restoring and renaming over HTTP move `time.updated` too, and the server plugin cannot do them, so before each the client calls `activity.keep`, which queues a stamp-only write (`stampActivity` in `src/server/queue.ts`) for each session that needs one and answers once they are stored. Every archive and restore goes through `archiveKeepingDate` or, for a batch, one `keepActivity` call in `src/archive.ts`; the browser's rename and title regeneration call it too. Without the server plugin, or on a plugin from before the method, the action goes ahead unstamped. A rename made outside the browser, such as the one that adds the archive suffix, moves `time.updated` before the plugin hears of it. A `!` command without a run moves only `time.updated`, so it counts with the next run.

`mergeLinks` dedupes by `refKey`, keeps the earliest `linkedAt`, and only moves a link up the source ladder (`agent`, `created` and `manual` above `prompt`, above `closes`, above `mention`). Only `agent` and `manual` links lift a dismissal. `dismissLink` also drops the `closes` links derived from a dismissed pull request. The rows and the preview list an issue a pull request closes only while a link stores it: the pull request's snapshot keeps listing an issue the user unlinked, and a waited `buildViews` (`refresh`, the sweep, the tools) stores a `closes` link for every other one before it answers. `refs` is a read and never writes: it shows the same links (`withCloses` in `src/server/links.ts`) without storing them, since every write moves the session's `time.updated`.

### Work links

A work link is a URL outside the forges: `{ url, source, linkedAt, title? }` in `urls`, with `source` one of `agent`, `manual` and `prompt`. `recognizeLink` in `src/refs/work-link.ts` reads a URL with no network call: a recognizer per tracker (Linear, Jira, Azure Boards, Sentry, Notion, Slack, Trello, ClickUp, Shortcut, Asana) returns the provider, an id unique within it, and when the URL carries them, a short id for the rows and a title from the slug. Any other http(s) URL is a generic `url` link keyed by host, port, path and query. The URL is stored without credentials or fragment, and one longer than 2000 characters once encoded is refused, so the stored value always parses. Keys start with `link:`, so they share `dismissed` with forge refs without colliding. The provider, key and title are derived on every read, so a recognizer added later applies to stored links; a key it changes must stay stable from then on, and `dismissalKeys` also checks the plain-link key a URL had before its recognizer, so a link the user unlinked stays out.

`mergeWorkLinks` follows `mergeLinks`: dedupe by key, earliest `linkedAt`, source only moves up, and only `agent` and `manual` lift a dismissal. A given title replaces the stored one, and only the newest 50 links are kept. Prompts link tracker URLs only (`trackerLinks`); generic URLs come from `link_work` and the `link` RPC, and assistant text never adds a work link. A URL of a forge that is turned off is refused instead of stored as a plain link, which would duplicate the ref once the forge is on. Work links have no state, so they never decide Done, and the Pull requests view ignores them. Older plugin versions read a value with `urls` as unparseable and so never overwrite it.

When the agent should call `link_work` is said once, in the `context` hook text (`instructionText` in `src/server/tools.ts`), which names what is linked automatically for the enabled forges and the `detect.prompts` setting. That text never lists the session's links, so it stays the same on every request and the prompt cache holds. The tool descriptions only say what the tools take.

`src/server/linked.ts` formats what the agent reads about the session's links:

- Every `link_work` and `unlink_work` result names what it linked, unlinked or could not, then lists everything the session tracks with its state and where it came from, then what was unlinked, so an agent that lost the turn to a compaction does not link a dropped ref again. `link_work` without `refs` only lists.
- Links the agent did not make (sources `prompt`, `manual` and `closes`) are posted as a notice by `src/server/notices.ts`: a synthetic message the user sees as a `◈` row and the model reads as a user message. Links from the user's messages are included: the agent read the message, but not that the ref became tracked work, which is how an issue the user only asked about stayed linked.

A notice is posted only from the `prompt` hook, before a steer prompt to an idle session, with `resume: false` (`sendsNow` in `src/host/session-api.ts`). The prompt's own wake then delivers both together. At any other time a notice would make a model request of its own: a pending steer keeps a finishing turn going one more step, possibly before the user's prompt is admitted, and a queued item starts a turn. Subagent sessions get no notice, since their prompts come from the parent agent.

`noticed` in the metadata holds the keys a notice named, so each link is told once even when its source changes and it keeps its first `linkedAt`. A session without `noticed`, such as one from before notices, is told only links made from about a minute before its previous run, and the older ones are marked told. Like `urls`, a value with `noticed` does not parse in older plugin versions, which then never write that session.

### Events and detection

`event.subscribe` is not Location-scoped, and every Location gets a copy of every event. `src/server/events.ts` keeps one process-wide subscription on the oldest live Location, dedupes by event id (the last 1024), hands the subscription to the next Location when its owner detaches, and resubscribes after 1 second when a stream ends on its own.

`src/server/detection.ts` reads:

- `session.inbox.enqueued` user items: refs in prompts, bare numbers resolved against the session's repository, and tracker URLs (`trackerLinks`);
- `session.text.ended`: mentions in assistant text;
- `session.shell.ended`: `!` commands, which never reach the tool hook;
- `execute.after` of the `shell` tool, registered per Location: commands the agent ran.

Both shell sources go through `onShell`, which runs create detection and push detection.

Create detection (`src/refs/detect.ts`) is ported from t3code's `PullRequestSyncReactor`. It unwraps `sh -c` scripts, ignores heredoc bodies, quoted strings and comments, counts only create commands at a command start, skips scripts that also list refs, skips URLs whose number the rest of the script names, takes only URLs alone on an output line, and takes none when there are more URLs than create commands. Every candidate goes through the forge before it is linked. A bare number from a prompt is linked only when the forge found it; a URL or typed reference of known kind is also linked while the forge cannot answer. A merge or close command forces a refresh of the session's refs.

Push detection (`src/refs/push.ts`) runs on the same shell commands and records the pushed branches in `pushed`. It reads every `git push` at a command start, past assignments, `sudo`, `env`, `timeout N` and git's global options such as `-C`, in scripts split the way create detection splits them. git's push report decides when the output holds one: a `To <remote>` line followed by status lines, where only fast-forward, forced and new-branch lines count and rejected, up-to-date, deleted and tag lines do not. Without a report (`-q`, `Everything up-to-date`, a failure before connecting, output cut off), the command line decides: the destination of each refspec (`src:dst`, `refs/heads/` dropped), nothing for `:dst`, `^ref`, tags, `--delete`, `--dry-run` or `--tags` alone, and the branch checked out in the session's directory for no refspec, `HEAD`, `@`, a pattern, `--all` or `--mirror`. Unread cases such as `git -C other push` also count for that branch: missing the session's own pull request is worse than keeping one it pushed elsewhere. The live hook reads the current branch past the 10 second cache, since the same script may have just switched branches.

A URL in a prompt, a reply or command output can name any host with a `github` or `gitlab` label, and the forge CLI would send the user's login there. So forges are asked only about the hosts in `runtime.hosts` (`src/server/hosts.ts`): each forge's `defaultHost`, the `gitlab.hosts` option, and the host of every remote the repository resolver recognized in a session's directory. A candidate on another host resolves without a call as unverified, with the reason `unknown-host`; its link is kept, and its state stays unknown.

`session.deleted` and `session.execution.succeeded`, `failed` and `interrupted` also go to the sweeper (see [Auto-archive and cleanup](#auto-archive-and-cleanup)).

Form and permission events track what waits on the user, in `runtime.forms` and `runtime.permissions` (`src/host/forms.ts`, `src/host/permissions.ts`). The server plugin's context has no form domain, and `context.permission.list` lists only its own Location's requests, while a client's per-session sync of either boots the session's Location when the host evicted it. An interrupted tool call drops its request without a reply event, so a run's end drops the requests asked during that run. The events carry no run id, so the tracker numbers the runs it sees start (`session.execution.started`) and records the running one on each request. A request asked outside a run, through the public `session.permission.create` route, stays until its reply. `session.deleted` drops a session's entries. `done.facts` (`src/server/done-facts.ts`) answers the Done rule's other facts from the trackers, confirmed by `context.permission.list` for sessions of the handler's own Location (`hasPending`, which the sweep shares), with the last user message read from `session.context` and cached on the runtime until the session runs again or gets a prompt. After a compaction without a user message, the start of the latest run (`time.busy`) bounds the last user message, since a user message starts a run. It reads the sessions 25 at a time. A client whose server answers `rpc.method_not_found`, a plugin version without `done.facts`, falls back to the per-session reads for that server: the synced permission and form lists, and `message.list` with `type: 'user'` (`doneFactsWithFallback` in `src/page/state.ts`).

### History scan

Live detection misses sessions from before the plugin and messages written while it was not running. The server plugin's only message read is `session.context`, which starts at the latest compaction, so the TUI reads the history with `client.message.list` and the server runs detection on it.

`src/history-scan.ts` holds one queue per TUI and scans one session at a time. Nothing is read on startup or on the first open of the browser. A session is queued when:

- the preview loads it (`onLoaded` in `src/page/preview.ts`, wired in `src/page/view.ts`), starting from the page the preview already holds;
- it is peeked (`show` in `src/page/page.ts`) or opened from the browser (`open` in `src/page/view.ts`);
- the route moves to it from anywhere, such as the quick switch keys or tabs (the route watcher in `src/page/page.ts`). The watcher is deferred, so the session the TUI starts on waits for a move;
- "Scan all sessions now" lists every root session in the browser's current scope, archived ones included (`scopeSessions` in `src/page/page.ts`), after a confirmation.

Opened and peeked sessions go first, then the previewed one, then "Scan all". A new preview replaces a previewed session that has not started, and closing the browser cancels previewed scans at their next page; opening or peeking closes the browser and asks for that session again right after, which keeps its scan. A session whose synced metadata has the marker, or that this TUI already scanned or failed to scan, is skipped without a request.

`scanSession` pages `message.list` newest first, 100 messages per page with 100 ms between pages and 250 ms between sessions, and turns each page into items with `storedHistory` (`src/host/events.ts`): user prompts and assistant text under the keys live indexing uses, and finished shell commands from agent shell calls and `!` messages. Shell output is cut to its lines holding `://`, since create detection takes only URLs alone on a line, and a command without such a line is dropped. A `git push` also keeps the lines of git's push report (`isPushReportLine`) and is sent without output too, since an SSH push reports no URL and push detection can fall back to the command line. Text fields are cut to 64 KiB. Items go to `history.scan` in chunks of at most 50 items and 256 KiB; the last chunk sets `done` with the newest message id.

`scanHistory` (`src/server/history.ts`) reads the session first and answers `skipped` when the marker is there with `pushes` and `links` (`historyScanned` in `src/refs/ref.ts`, which the TUI checks too), which stops the TUI. Otherwise it adds prompts and text to the message index, runs `detectInPrompt` (bare numbers against the session's repository, kept only when the forge finds them), `trackerLinks` on prompts, `detectInText` and `detectCreated` under `detect.prompts` and `detect.mentions`, resolves the whole chunk in one forge lookup, runs push detection with the branch checked out now as the fallback, and merges the links, the work links, the pushes and, on the last chunk, the marker in one queued write. A marker without `pushes` or `links` comes from a version without push detection or work links: that session gets one more pass, on the same select, peek or open triggers, that only records what that version missed and then completes the marker. It skips the index and forge link detection, so it costs `message.list` pages and no forge request. History links carry their message's time as `linkedAt`, except for refs already linked, which keep theirs so a scan of a session live detection covered writes nothing. Dismissed refs stay dismissed.

### Stacked pull requests

A GitHub pull request's snapshot carries its `stack` (`number`, `position`, `size`) from the GraphQL `stack` and `stackEntry` fields. Rows, Work rows and the Pull requests view show `<stack> position/size` after the number, and `pullRequests` in `src/refs/summary.ts` keeps one stack's pull requests of the same state rank together, by position, at the place of the first of them, so open layers stay above merged ones and the row cap never hides an open layer. A GitHub Enterprise Server without stacks rejects the whole snapshot document with an `undefinedField` error, which `parseGraphQLOutput` reports as `undefinedField`; only then is the document asked again without the fields, and that host is not asked for them again until the daemon restarts. A merged pull request's snapshot is never refetched, so its stack stays as it was when it merged.

### Caches

| Cache                      | File                          | Lifetime                                                                                    |
| -------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------- |
| Ref snapshots              | `src/cache.ts`                | Open and draft 2 min, closed 15 min, merged, completed and not planned forever, errors 30 s |
| Branch pull requests       | `src/server/branches.ts`      | 1 min while a found PR is open, 5 min otherwise, errors 30 s                                |
| Pull request details       | `src/server/pull-details.ts`  | Like the PR's snapshot, errors 30 s; the last 100 PRs                                       |
| Remotes and default branch | `src/repo.ts`                 | 15 min per directory, then served stale for 15 min more while git reads it again            |
| Current branch             | `src/repo.ts`                 | 10 s per directory, then served stale for 10 s more while git reads it again                |
| Missing directories        | `src/repo.ts`                 | 10 s, then 10 s more stale, during which no git runs for them                               |
| Forge availability         | `src/providers/*/provider.ts` | 5 min, 10 s while the CLI is missing                                                        |

Concurrent requests for one key share a fetch. A rate limit sets `retryAt`, which holds even for forced refreshes, and a transient error keeps the last known state; only `not-found` replaces it. Snapshot refreshes never write metadata. The `refs` RPC returns cached data at once, never waits on git for a directory it read before, reads the sessions 25 at a time so the daemon's event loop is never held for all of them, and refreshes stale sessions' branch lookups and snapshots in the background from the sessions it already read (`warmInBackground` in `src/server/views.ts`; `runtime.refreshing` keeps those from stacking). Neither writes metadata. Past twice its TTL a repository entry no longer answers and the caller waits for git, and the sweep reads every checkout again (`freshGit`), so cleanup never decides on an old branch. `refresh` waits for the forge. A forced `refresh` also skips the repository caches in `src/repo.ts` and sets `failed` on a view to the forges whose last answer for it was an error (`failure` on the snapshot and branch caches), so `f5` can say which forge did not answer.

### Child processes

`src/process.ts` runs every child without a shell, from the home directory (Windows resolves bare names in the working directory first), with the environment `src/environment.ts` allows (`GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN` only for a `gh` call to a host other than github.com), a timeout, an 8 MiB cap per stream, and SIGKILL 2 seconds after SIGTERM. It always resolves, so callers classify results instead of catching.

| Runner | Timeout                                | Concurrency            | Notes                                                                                                                                   |
| ------ | -------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `gh`   | 20 s                                   | 4 per daemon           | `gh api graphql --include --input -`, the body as JSON on stdin; `GH_PROMPT_DISABLED=1`; at most 25 refs per document                   |
| `glab` | 20 s                                   | 4 per daemon           | `glab api graphql` the same way; `GLAB_NO_PROMPT`, no update check, no telemetry; batches sized by a complexity budget of 180 points    |
| `git`  | 5 s (repository reads), 10 s (cleanup) | 8 for repository reads | `src/host/git.ts`: `GIT_TERMINAL_PROMPT=0` and `GIT_OPTIONAL_LOCKS=0`, so the plugin never prompts or fights the agent for `index.lock` |

A missing alias fails only its own entry. The GraphQL documents ask for `rateLimit` so the provider sees an exhausted quota before a request fails.

### Branch pull requests

`src/repo.ts` reads `git remote -v` and picks `upstream`, then `origin`, then the first remote alphabetically, ignoring local paths and file URLs. The default branch comes from `refs/remotes/<remote>/HEAD`. The current branch's upstream (`@{u}`) maps to the remote with the longest matching name, which gives the fork a branch was pushed to.

`branchTarget` in `src/server/views.ts` skips the default branch, a detached HEAD and a branch without an upstream. GitHub asks `pullRequests(headRefName:, first: 20)` and keeps nodes whose `headRepository.nameWithOwner` is the head repository; GitLab asks `mergeRequests(sourceBranches:, first: 20)` and checks `sourceProject.fullPath`. A head repository on another host gives none. The newest open match wins, else the newest of any state. Both return the pull request's `createdAt` with it, cached in the branch cache with the same TTLs: it never changes, so the entry stays coherent. Branch refs are never stored, and a dismissed key is filtered out.

A worktree outlives the session that opened its pull request, and a later session in it, say to investigate another issue, would otherwise show that pull request and the issues it closes as its own. `sessionBranchPulls` in `src/server/branches.ts` keeps a branch pull request for a session only when it was opened at or after the session's `time.created`, less `OPENED_SLACK_MS` (2 minutes, for drift between the local clock and the forge's), or when the session's `pushed` holds the branch. A pull request without `createdAt` counts, as before. `buildViews`, the sidebar, Done, auto-archive (`doneFacts` in `src/server/sweep.ts`) and the ref matches of `searchSessions` all go through it. `syncCloses` gets only the counted ones, so no new `closes` link comes from another session's pull request, and `visibleLinks` hides stored `closes` links whose `via` is a branch pull request of the checkout that does not count and that the session does not link itself. Those links stay stored and come back after a push. Links of other sources are never hidden. Until the branch lookup is cached, a cold `refs` call cannot tell, so such a `closes` link shows until the background refresh answers.

Worktree cleanup decides per checkout, not per session: `collectViews` also returns a `checkout` view with every non-dismissed branch pull request and its state, and the sweep passes that to `mergedPull` and `mergedHeads`, so the merged rule sees the pull request whichever session opened it. The Done, inactive and unchanged rules read each session's own Done.

### Message index

`src/server/body-index.ts` opens `search.db` in the plugin data directory (`pluginDataPath` in `src/host/files.ts`) with `node:sqlite`, in WAL mode with a 2 second busy timeout. It never throws: without SQLite, FTS5 trigram support or a writable file it returns a disabled index and logs once.

Schema version 1 (`PRAGMA user_version`):

- `entry (id, session_id, entry_key, created)`, unique on `(session_id, entry_key)`. Ids are `created * 1000 + n`, so rowid order is creation order.
- `entry_text`, an FTS5 table with the `trigram` tokenizer, `remove_diacritics 1` where SQLite 3.45+ allows it. Text is cut at 32 KiB per entry.
- `backfill (session_id, cursor, done)`.

User prompts are keyed by the inbox id, which becomes the stored user message id, and assistant text by `<messageID>:<ordinal>`, counting text parts only (`src/host/events.ts`). Live indexing and the backfill derive the same keys, so an entry is never stored twice. Search quotes every token of three or more characters as an FTS5 phrase, checks shorter tokens with `instr`, and reads only the newest 5000 hits. Their text is read only for an `instr` check: on a large index it is most of a query's time, which node:sqlite spends on the daemon's event loop.

The backfill (`src/server/backfill.ts`) walks every session through `session.list` pages of 50, children and archived ones included, newest first. It reads each with `session.context`, the only message read a server plugin has, and records the session's `time.updated` as its cursor, so a restart skips unchanged sessions. The cursor stays on `time.updated` rather than `activityTime`: the host moves it on every write that adds indexed text, and a plugin metadata write only costs one more `session.context` read, while a cursor that skipped a changed session would lose its hits. It pauses 200 ms between sessions and 10 ms every 25 entries, and stops when the last Location detaches.

`searchSessions` in `src/server/views.ts` combines the host's title search (50 results), the 200 most recently updated sessions for ref matches, and up to 200 index hits, mapping subagent hits to their root with at most 50 extra `session.get` calls.

### TUI overlay and keymap mode

`src/tui.ts` is the TUI plugin. It creates the pins, the settings and maintenance, the browser and the sidebar. TUI view modules load lazily, so importing `./tui` or `./rpc` from Node never loads OpenTUI; `lazyNode` hides Solid's empty-string placeholder, since OpenTUI boxes cannot hold text nodes.

The browser (`src/page/page.ts`) claims the host's `app` slot, which renders after the route inside the main column, and draws an absolutely positioned overlay only while open, so the route underneath stays mounted. While open it pushes the `super-sessions` keymap mode, which turns off the prompt and every other `base` layer, and its layer sits in that mode at priority 1. Host dialogs push `modal` above it, take the keys and draw above the overlay. The model (`src/page/model.ts`) outlives the overlay: it caches both lists for 30 seconds, reloads 500 ms after session events while open, and keeps query, view, selection and scroll in `storage.memory`. A new open clears the query; coming back from a peek (`open` in `page.ts` with a peek cursor) keeps it.

The cache is keyed by the resolved list scope (`all`, or the project scope `projectScope` gives), so opening over a session in another worktree of the same project keeps the cached lists on screen; only a different scope resets them. When the directory under the browser no longer resolves, such as a worktree the cleanup removed before a restart, `location.get` fails and the scope comes from the session's stored project and subpath (`sessionScope`), with RPCs sent through the home Location. A load from empty data (`load` in `src/page/state.ts`) holds the lists back until their refs and Done lookups are in, for at most 400 ms, so a cold open draws once; a reload over lists on screen keeps them there and holds its new lists for their refs and Done lookups the same way, for at most 400 ms, so the rows change in one publish; a forge `refresh` publishes its refs together with the Done lookups they call for, and clearing a search that is already clear publishes nothing. The Done lookups are one `done.facts` RPC for every candidate.

The Pull requests view builds its rows in the TUI from the lists and refs the model already loaded (`pullRows` in `src/page/state.ts`), so it costs no extra call. Its selection is a pull request key (`memory.pull`), and `memory.selected` follows it as that pull request's newest session; `model.rows()` is then the list of those sessions, so `enter`, `space`, the peek keys and the way back from a peek work unchanged. Only the preview (`src/page/pull-preview.ts`) asks the server, with `pull.details`, 150 ms after the selection settles.

The session preview's Work section and the sidebar ask `pull.details` too, through `createFailedChecks` in `src/work-row.ts`, but only for open pull requests with checks to list by name (`hasListedChecks` in `src/page/checks.ts`: a failed count above zero on GitHub, a failing pipeline on GitLab), and again when their check counts change. The server's details cache absorbs the repeats, so the list never triggers a details request. `workStatus` draws the review, thread and failed check lines from that answer: the icons and a column of checks sit side by side in one row, so the first check shares the icons' line and the others line up under it, and the CI icon drops out once a check is listed. The icons end with the pull request's lines added and removed (`diffBadges` in `src/refs/look.ts`, `+120 −30`, compacted past 999 as `+1.2k`), also only while no check is listed, since they would push every check name right in a narrow sidebar.

List rows react to the pointer in `src/page/view.ts`: `hoveredRow` holds the row under it and only tints the row (`hoverBackground` in `src/page/row.ts`), which loses to the selection and the delete confirmation. OpenTUI reports no double clicks, so `clickRow` treats two left mouse-ups on the same row id within 400 ms as one. Every link the plugin draws goes through `clickLink` in `src/link.ts`, which opens it with `openUrl` or, with ctrl held, copies it with the renderer's OSC 52 support.

### Takeover and classic fallthrough

A global layer at priority 1 (`OVER_HOST`) registers commands with the host's own ids: `session.list` (slash `sessions`, aliases `resume` and `continue`) and `session.quick_switch.1` to `9`. Reusing the ids makes the user's keybinds, the slash names and the palette entries reach the plugin first. A keymap `run` falls through to the next layer only when it returns a literal `false`, and a returned Promise counts as handled, so these runs stay synchronous. `/sessions-classic` dispatches `session.list` with the argument `classic`, for which the takeover returns `false` and the built-in list opens.

### New session from the search

`ctrl+n` in the browser (`newSession` in `src/page/view.ts`) closes it, dispatches the host's `session.new` (`NEW_SESSION` in `src/host/keymap.ts`), which goes Home where `<leader>n` would and keeps the agent and model, then navigates Home again with the search as the route's `prompt` (`homeWithPrompt` in `src/host/tui.ts`). The plugin's route type has no such field, but the host's router stores the destination whole and Home sets its composer from it. The browser's scope is this project or all of them, so there is no other project to start in. An empty search leaves Home to the host.

### Peek

The peek keys live in a separate global layer at priority 2 (`OVER_PROMPT`). The prompt's history layer registers at priority 1 on every cursor move, so a priority 1 layer lost `up` to it. `esc` is enabled while the peeked session is on screen and no host dialog is open; `up` and `down` only in the `base` mode, and they return `false` while the focused prompt holds text. The route follows the peek cursor after 150 ms. The banner renders in the `session.composer.top` slot for the peeked session only. A user item in `session.inbox.enqueued` or any route change ends the peek.

A crash in the browser's render or key actions closes it and opens the built-in list (`fail` in `page.ts`). A crash in the sidebar's Work rows hides those rows through their own error boundary (`installSidebar` in `src/sidebar.ts`), so it never reaches the host's slot boundary, which would toast it in the middle of the session.

### Settings stores and RPC

The dialog rows are in `src/settings/definitions.ts`. TUI settings live in `context.storage.store('settings')` (`src/settings/store.ts`), read reactively, so a change applies at once in every TUI. Server settings go over the `settings.get` and `settings.set` RPC methods to `src/server/settings.ts`, which persists them under the `settings` key of the server plugin's storage and notifies the runtime; `runtime.options` applies them, and a provider change rebuilds the forges. In both stores the plugin options are the defaults, overrides equal to a default are dropped, and each stored key is parsed on its own, so a schema change loses only that key.

| RPC method                                           | Purpose                                                   |
| ---------------------------------------------------- | --------------------------------------------------------- |
| `status`                                             | CLI availability of each enabled forge on its public host |
| `refs`, `refresh`                                    | Links, branch refs and states per session                 |
| `done.facts`                                         | Pending permissions and questions, last user message      |
| `refresh` with `force`                               | `f5`: refetch everything and rerun git, report `failed`   |
| `pull.details`                                       | Author, branches, description and checks of one PR        |
| `pull.details` with `force`                          | `f5` in the Pull requests view: details and snapshot      |
| `search`                                             | Ranked hits for a query, scope and archived flag          |
| `link`, `unlink`                                     | Manual link and dismissal                                 |
| `done.set`                                           | The user's Done mark, or `null` to follow the refs again  |
| `activity.keep`                                      | Stamp `activeAt` before an archive, restore or rename     |
| `settings.get`, `settings.set`                       | Server settings                                           |
| `presence`                                           | Open sessions and pins of a TUI or Desktop window         |
| `history.scan`                                       | Detection and indexing over a chunk of stored messages    |
| `archive.claim`, `archive.report`, `archive.exclude` | Auto-archive hand-off, and sessions the user restored     |
| `cleanup.plan`, `cleanup.run`                        | Dry run and confirmed removal                             |

Events: `archive.due`, `cleanup.confirm` and `cleanup.removed`.

### Auto-archive and cleanup

`src/server/sweep.ts` keeps one sweeper per daemon on the runtime, not in module state: a plugin loaded from a local path is one module per Location, and a sweeper per module would sweep and remove in parallel. It runs one sweep at a time on the first live Location: 5 seconds after start, every 10 minutes, and 5 seconds after `session.deleted`, `session.execution.succeeded`, `failed` or `interrupted`, or a cached ref turning merged. The dry run and "Run cleanup now" queue behind it, so two removals never race.

A sweep lists every session, works out roots and running families, lists each project's worktrees through `context.worktree.list` (projects from sessions, live Locations and the last sweep), and assigns each top-level session to the deepest worktree containing its resolved directory. Sessions a decision needs get a waited ref refresh in batches of 50, and Done candidates a check for a waiting permission or question (the trackers, then the sweep Location's own list) and, without a Done mark, their last user message from `session.context`; a context that starts at a compaction without a user message after it takes the latest run's start as the bound, and without one counts as unknown and keeps the session out of Done.

Auto-archive (`src/server/auto-archive.ts`) decides on the server, where ref states live, but archives in a TUI: the server plugin's `session.update` ignores `archived`, and plugins get no HTTP credentials. TUIs report pins and open sessions through `presence` every 5 minutes and on change, and the server forgets a TUI after 15 minutes. Desktop windows report their open session tabs and each server's share of the window's pins the same way (`src/gui/presence.ts`), under a client id kept in the plugin's memory store so a reload replaces its own entry. Only a TUI claims and archives. A sweep queues due sessions and emits `archive.due`; a TUI claims up to 50 under a 2 minute lease, checks pins, running state, permissions and questions again, stamps the remaining ones with one `activity.keep` call, archives over HTTP and reports back (`src/settings/maintenance.ts`). Every restore (undo, `ctrl+s` in the Archived view, `/unarchive`, and `alt+s` or the restore button in the Desktop browser) calls `archive.exclude`, in the TUI through `excludeFromAutoArchive`, which adds the sessions to the `archive-excluded` list (at most 5000) so the next sweep does not archive them again.

Cleanup (`src/server/cleanup.ts`) gathers facts per worktree and calls `decideWorktree`, a pure function. Keep reasons come first: the main checkout, a running, waiting, open or pinned session, unreadable `git status`, any modified, staged or untracked file (`has local changes`; `git worktree remove` without force refuses these anyway, and keeping them stops every sweep from retrying), then commits only the worktree reaches. OpenCode creates worktrees on a detached HEAD, so a commit the agent made without a branch is lost with the worktree: when HEAD has commits beyond the default branch, is not in it and is not at or behind a merged pull request's head, `for-each-ref --contains HEAD` over `refs/heads`, `refs/remotes` and `refs/tags` must find a ref, or the worktree is kept with `has commits no branch or tag contains` (`could not tell whether a branch holds its commits` when git cannot answer). Then the rules, in order: deleted, merged, Done, inactive, unchanged. The deleted rule needs no session left, the Done, inactive and unchanged rules at least one, and the merged, Done and unchanged rules every session archived or Done. Unknown facts always keep. The merged rule needs the tracked pull requests merged and HEAD contained in the default branch, or, for squash and rebase merges, HEAD at or behind a merged head commit (`headSha` from the forge) that exists locally. Until the user confirms once, a sweep emits `cleanup.confirm` and removes nothing; the TUI asks when no dialog or the browser holds the screen. The `cleanup` storage key keeps the confirmation, the worktree each session was last seen in (so a deletion maps to its worktree) and the projects with linked worktrees. Right before each removal `freshFacts` reads the worktree again: `session.list({ directory })` for sessions started there since the sweep, `session.get`, pending permissions and questions and fresh presence for each, and git status, commits, refs and HEAD against the merged pull requests' heads (`readGitFacts`, the same read as the sweep's). `decideWorktree` runs again on those facts, a session the sweep did not see counts as not Done, and a failed read keeps the worktree. Removal goes through `context.worktree.remove` with `force: false`. The "Run cleanup now" dialog says, while cleanup is unconfirmed, that confirming also turns on automatic removal.

### OpenCode Desktop GUI

`src/gui` is the Desktop half, a Psychoscript plugin that OpenCode Desktop 2.6+ loads from the package's `./gui-experimental` export, which names `dist/gui/plugin.toml` (`GUI_EXPORT` in `src/host/gui.ts`). Since 2.6.0 the server skips a legacy Electron `.cjs` bundle there. `vite build` (`vite.config.ts`) bundles `src/gui/index.ts` into `dist/gui/init.js`, plain CommonJS that requires only the modules the app provides (`@opencode/plugin` and `@opencode/ui`), and writes the rest of the folder: `plugin.toml` from `src/gui/plugin.toml` with the package version, `locales/en.json` and one `icons/<name>.svg` per octicon in `src/gui/octicons.json`. `tsconfig.gui.json` typechecks `src/gui` against the app's own declarations (`@opencode/plugin/gui-experimental`) and `src/gui/globals.d.ts`; the tsc build leaves `src/gui` out.

The manifest declares the `server-write` capability, for `Server.RpcAsync` and the browser's `PATCH /api/session/<id>` that archives and restores, and the `side`, `pins` and `browser` stores. Third-party plugins get no capability by default, so the app asks the user to trust the plugin on its first run.

The engine runs a subset of JavaScript: no Node.js built-ins, and no `Proxy`, `Reflect`, `Symbol()` or `new` on plain functions, so zod cannot run there. Window code (`src/gui` and every module it imports) never imports `node:*` or zod. That is why the plain ref helpers and `METADATA_KEY` live in `src/refs/keys.ts` (re-exported by `src/refs/ref.ts`), the RPC error readers in `src/host/rpc-error.ts` (re-exported by `src/host/rpc.ts`), the `colors` schema in `src/refs/colors.ts` apart from `src/refs/look.ts`, and the reading of a failed `link` in `src/link-reason.ts` apart from `src/link-failure.ts`. Type-only imports, such as the RPC contract from `src/rpc.ts`, are erased. The package test fails on any `require` in `init.js` other than the app's modules, and the GUI tests run the bundle with nothing else available.

`index.ts` is the window's setup, which the app runs once per window and again after a reload, so all state lives inside it. It wires:

- `rpc.ts`: calls to the server plugin through `Server.RpcAsync`, on the session's server and Location. A cold Location answers `rpc.unavailable` until its plugins load, so the first call per server and directory waits up to 5 seconds for `/api/plugin` to list plugins; after that, `rpc.unavailable` means the server plugin is not installed there. Each call times out after 30 seconds.
- `refs.ts`: one fetcher per session for every surface that shows its refs, over `createSidebarState` from `src/sidebar-state.ts`: `refs` on the first read, again on `session.metadata.updated`, `refresh` when a run ends and every minute while something read it in the last two minutes. Sessions nothing read for 10 minutes are forgotten. Renders read the cached state synchronously and the calls run in tasks; every answer fires one signal whose version the surfaces put in their memos.
- `details.ts`: `pull.details` per pull request, loaded again when its check counts change, for the Work list's failed checks and the pill's check rows.
- `forge-line.ts`: the forge-bound calls (`refresh`, `pull.details`) run one at a time per server, so they leave the server's other request slots free.
- `look.ts`: how a ref or work link is drawn with `@opencode/ui`. The decisions (glyph, badges, their order and tones, state colors with the `colors` overrides) come from `src/refs/look.ts`, the same ones the TUI draws with Nerd Font glyphs. The GUI gets the plugin's options unparsed and parses `colors` itself (`parseColors`). Links open in the system browser, http(s) only.
- `header.ts`: the `session.header` slot, with up to three tracked pull requests and the tracked issues (`rowRefs`), then `+N`, which toggles the side tab.
- `pill.ts`: the composer pill of the main open pull request, toned by its checks and review, with rows to open it and its checks, failures first.
- `side.ts`, `work.ts` and `sessions.ts`: the "Super Sessions" side panel. Work lists `workLines` from `src/refs/work.ts`, the TUI preview's Work lines, with open, copy, unlink, link and refresh (`actions.ts`). Pinned lists the pins in the `pins` store, as `{ server, sessionId }`. Working lists the root sessions the app holds on every server that wait on a permission or a question, run, or finished since the window saw them run and were not opened since. The sections' collapsed state is in the `side` store.
- `presence.ts`: reports the window's open session tabs and each server's share of its pins (see [Auto-archive and cleanup](#auto-archive-and-cleanup)).
- `browser.ts`, `browser-model.ts`, `browser-view.ts` and `browser-preview.ts`: the session browser dialog (see below).
- Commands: the browser (`browse`, `mod+shift+s`), toggle the side tab, link, refresh, pin toggle, and `pin.open.1` to `pin.open.9` bound to `alt+1` to `alt+9` and editable. An empty slot returns `false`, so the key reaches the focused field.

A server without the server plugin answers `rpc.unavailable`: the header and pill stay empty, the Work section says so, Pinned and Working still list, and the browser lists that server's sessions without refs or Done.

#### Session browser

The browser is an `x-large` dialog (`ctx.AddDialog`, opened with `Dialog.Open`) on the TUI's page controller (`createPageController` in `src/page/state.ts`), one per server (`browser-model.ts`), as `src/page/model.ts` binds it to the TUI's client. The lists come from `GET /api/session` through `src/host/server-http.ts`, refs, `refresh`, `done.facts` and `search` from the server plugin, and the controller's timers run on the `task` clock (`PageOptions.later`). A model lives as long as the window: reopening within 30 seconds draws the cached lists without a request, and `session.*` events on its server reload the lists half a second after a burst while the browser shows, or mark them stale for the next open. `browser-view.ts` merges the lists of every listed server (each session id once, the first server's copy winning) and groups them with `groupSessions`, `groupSearch` and `groupPulls`, so Active, Done, Archived, Pull requests, search and pins order exactly as in the TUI. With All it lists every server whose state is `ready`, the app's own first, and notes the others as not connected. "This project" is the routed session's whole project (`wholeProject(sessionScope(...))`) on its own server, the `scope` option until the user switches with `alt+p`, which the `browser` store keeps.

The search field is a `ui.field` over a host editor: it hands `ArrowUp`, `ArrowDown` and `Escape` to `Editor.KeyPressed` and `Enter` to `onSubmit`. A text field keeps every other key, so the browser's other keys (`alt+f`, `alt+s`, `alt+q`, `alt+g`, `alt+p`, `alt+n`, `f5`, `tab`, `shift+tab`, `mod+enter`) are commands that are `editable`, `hidden` and `enabled` only while the dialog is open, and the dialog's frame takes the arrows, `Enter` and the `alt` chords through `keys` and `onKey` while the focus is on the list. Rows draw in a `ui.virtualList`. The preview loads the newest 12 messages (`message.list`) 150 ms after the selection settles and draws them with `chatLines` from `src/page/preview-model.ts`, with the side tab's Work section (`work.ts`) through the shared refs store.

Archive and restore go through `archiveKeepingDate` with `activity.keep` on the row's own server and the HTTP client of `server-http.ts`, then move the row between the lists (`controller.archived`). An archive closes the session's tabs unless `closeTabOnArchive` is off, and a restore calls `archive.exclude`. Done toggles `done.set` and asks the forge again for that session.

Not ported to Psychoscript: the project picker and the Projects view (the browser switches between the open session's project and all projects instead), "Add project", the preview's context usage, the layout-aware letters of the `alt` hints, and links in Desktop's own browser pane (every link opens in the system browser).

## Providers

`src/providers/provider.ts` defines a forge as a static half and a runtime half:

- `ForgeDefinition`: static and side-effect free, shared by the server, the TUI and tests. It recognizes remotes, parses URLs and typed references, scans text for refs and bare numbers, and holds the create, close and list command patterns.
- `ForgeProvider`: the server-only runtime half, which spawns the CLI. `available(host)`, `branchPullRequests(repo, branch, headRepo?)`, which returns each pull request with its `createdAt`, `snapshot(candidates)`, which resolves kinds and returns states in input order, with `not-found` for one missing number and `retryAt` on rate limits, and `details(ref)` for the Pull requests view's preview. GitHub reads the first 100 rollup contexts and GitLab the first 100 jobs of the head pipeline that were not retried; `foldChecks` in `src/providers/checks.ts` keeps the newest run of each check per workflow, as t3code does, and lists failures first.

A pull request's snapshot carries `updatedAt` and, while it is open or a draft, `review`: the verdict, resolvable threads, the head commit's CI result and `checksPassed`/`checksTotal`. GitHub's counts come from `statusCheckRollup.contexts(first: 0)`, whose `checkRunCountsByState` and `statusContextCountsByState` cost no node. Passed means SUCCESS, NEUTRAL and SKIPPED check runs plus SUCCESS statuses, which matched github.com's `N/M checks passing` on 2026-11-04 except for superseded re-runs: github.com drops a run another run of the same check replaced, and the counts cannot. GitLab counts the head pipeline's jobs with two `jobs(retried: false, statuses:)` connections: SUCCESS and SKIPPED over every status but MANUAL. They raise a merge request's complexity from 34 to 43 points.

Checks fall into five outcomes, the same in the snapshot and in the details (`src/page/checks.ts`): passed (success, neutral), skipped, cancelled (cancelled, stale, and a GitHub run completed without a conclusion), pending, and failed (failure, error, timeout, startup failure, action required). `passed/total` counts skipped as passed. GitHub's snapshot carries the whole tally (`checksSkipped`, `checksCancelled`, `checksPending`, `checksFailed`), free from the same per-state counts, so the Pull requests preview's summary adds up to the rows' `passed/total`. GitLab's snapshot has only the two job counts, since each further `jobs` count costs 4 points and would cut a batch to three merge requests; its summary counts the details' jobs, which leave manual jobs out like the counts do. GitHub's rollup state is FAILURE when runs were only cancelled (mastra-ai/mastra#29169 on 2026-11-04: 2 cancelled, 2 neutral, 18 skipped, 23 successful runs and 3 successful statuses), so `checks` becomes `cancelled` when nothing failed and nothing is pending; GitLab's CANCELED pipeline maps to `cancelled` directly, so a job that failed before the pipeline was canceled reads as cancelled too. Only failed and action-required checks are listed by name.

`review.conflicts` says whether the branch conflicts with its base. GitHub's `mergeable` is computed lazily: on 2026-11-04, 99 of the 100 oldest open microsoft/vscode pull requests answered `UNKNOWN` on the first read and `CONFLICTING` on the next. GitLab reports `conflicts: false` while `detailedMergeStatus` is `UNCHECKED`, `CHECKING` or `PREPARING`, so those count as unknown, and `detailedMergeStatus` alone misses conflicts behind an earlier blocker such as `DRAFT_STATUS`. `conflicts` costs one more point per merge request (44; four in one project scored 182 of 200). An unknown answer leaves the field out, and the snapshot cache (`withKnownConflicts` in `src/cache.ts`) fills it with the previous answer while `updatedAt` is unchanged, as t3code does, so the icon does not blink while a forge recomputes after the base branch moved; a push to the pull request changes `updatedAt` and drops the old answer.

A GitHub pull request's snapshot also carries `additions` and `deletions`, two scalars of the same document that cost no node, for every state; the look shows them for open and draft ones only. GitLab's `diffStatsSummary { additions deletions }` costs 4 points per merge request (four in one project scored 198 of 200), which would cut a batch to three merge requests, so GitLab snapshots leave them out. Like any snapshot field they change with a refresh and never write metadata.

GitHub numbers pull requests and issues together, so a bare `#N` has no kind until the forge answers. GitLab numbers merge requests (`!N`) and issues (`#N`) separately, so `refKey` includes the kind.

To add a forge:

1. Add its id to `providerIdSchema` in `src/refs/ref.ts`.
2. Write `src/providers/<id>/definition.ts` and add it to `definitions` in `src/providers/registry.ts`. The order there decides which forge claims an ambiguous `owner/repo#N`.
3. Write the client on `run` and `createLimiter` from `src/process.ts`, and the provider. Keep the concurrency cap in the client and one provider per daemon.
4. Add a factory to `providerFactories` in `src/server/runtime.ts`, an executable option in `src/config.ts` (in the field and in the outer default), and the CLI's environment variables to `src/environment.ts`.
5. Extend the provider choice: `providerChoiceSchema` in `src/rpc.ts`, `providerChoice` and `providerList` in `src/server/settings.ts`, and the Providers row in `src/settings/definitions.ts`. These only know GitHub, GitLab and both today.
6. Check the forge-specific display code: `refNumber` and `refKind` in `src/refs/keys.ts`, the URL fallback (`refUrl`) in `src/refs/look.ts`, and the status texts in `src/tui.ts`.
7. Capture real CLI output into `test/fixtures/<id>` and add unit tests like `test/unit/github.test.ts` and `test/unit/github-definition.test.ts`.

## Compatibility

The `@opencode/*` pins only fix the types and the tests. At runtime the plugin runs inside whatever `opencode` the user installed, so everything it assumes about the host lives in `src/host/*`, one file per area, each linking the host source it mirrors:

- `keymap.ts`: command ids the takeover reuses, the host's `session.new`, the `dialog.select.*` ids the settings dialog registers, layer priorities, keymap modes.
- `events.ts`: where prompt text, assistant text and `!` commands sit in events and in stored messages (`storedHistory` for the history scan), the index keys shared with the backfill, and the last user message in a `session.context` that starts at the latest compaction.
- `tool-hook.ts`: the shell tool's name and its `execute.after` payload.
- `session-api.ts`: forking and the prompts a fork can start before, the project scope of the list for a Location, notices. It re-exports `session-info.ts`, which holds the parts without Node.js built-ins: archiving and title regeneration over HTTP, the project scope of a stored session, the list filters and whole-project filters, the running test, the unread rule, the activity time.
- `gui.ts`: the `./gui-experimental` export (`GUI_EXPORT`), which must name a Psychoscript `plugin.toml` since 2.6.0, and `features.gui` in the plugin listing (`shipsGui`).
- `server-http.ts`: the session routes the Desktop window sends itself through `Server.RequestAsync`, since Psychoscript has no `@opencode/client`: `session.list`, `session.get`, `session.update` and `message.list`, built as the generated client builds them.
- `worktree.ts`: worktree listing and removal without force.
- `files.ts`: paths of `cli.json`, the host's `session.json` and the plugin's data directory.
- `theme.ts`: the dialog surface and backdrop, the session view background and the markdown styles.
- `tui.ts`: the slot names (`app`, `session.composer.top`, `sidebar.content`), the focused editor's text on the renderer, and the Home route's `prompt`.
- `rpc.ts`: the `type` and `data` of an RPC error a handler returned, `rpc.unavailable` for a server without the server plugin, and `rpc.method_not_found` for a method an older server plugin lacks. The error readers live in `rpc-error.ts`, without the RPC contract, so the Desktop window can bundle them.
- `git.ts`: how the plugin runs git next to the agent.
- `compat.ts`: `TESTED_UP_TO` and the untested-version check.
- `forms.ts`, `permissions.ts`: the events of questions and permission requests waiting on the user.

Each assumption and what checks it:

- The `session.list` takeover through a priority-1 layer, with `false` falling through to the built-in list: the smoke test (`<leader>l` opens the browser) and a unit test (`false` for `classic`).
- The peek keys at priority 2 beat the prompt history layers: the smoke test (the arrows move the peek with an empty prompt).
- The `app` slot overlay sits under host dialogs, which take the keys: the smoke test (ctrl+r renames from inside the browser).
- The `session.composer.top` slot input `{ sessionID }`: the smoke test (the peek banner shows for the peeked session).
- `session.new` reachable by dispatch from the browser's mode, and the Home route's `prompt` filling Home's composer unsent: the smoke test (`ctrl+n` leaves the search in Home's composer).
- Event payloads, and the keys live indexing shares with the backfill: contract tests.
- The shell tool name and the `execute.after` payload: a contract test with a real agent shell call. That a background call reports `metadata.status: 'running'` there is not checked against a host.
- `session.update({ metadata })` replaces the object, and `session.get` returns metadata and location: a contract test.
- A metadata write moves `time.updated` but not `activityTime`, with run times and with the `activeAt` stamp, and a prompt moves `activityTime`: a contract test.
- Archive and restore over HTTP, and an empty title regenerating it: contract tests. That archiving moves `time.updated`, and that `activity.keep`'s stamp keeps `activityTime` through an archive and a restore: a contract test. That a rename moves it is read from the host source, not checked.
- `session.fork` with `before` leaving that prompt and everything after it out, without it copying the whole session, the `session.forked` event (a fork publishes no `session.created`, so the browser's lists reload on this one), and the `type` filter holding across `message.list` pages: a contract test. The host's `/fork` also carries the picked prompt into the new session's composer through its route; the plugin route has no field for it, so `ctrl+b` in the browser does not.
- `message.list` shapes, paging and the `type` filter: a contract test. The same test and the `!` command test read the prompt, the agent's shell call with its output, the answer and a `!` command through `storedHistory`. That a background shell call records `metadata.status: 'running'` is not checked against a host.
- `session.list` filters and cursors: a contract test.
- A permission request's `permission.asked` event names its id and session, its reply's `permission.replied` names the request, and both reach the subscriber of another Location: contract tests. That an interrupted request publishes no reply, and that a run's `session.execution.started` comes before its tool calls ask, are read from the host source, not checked: `permission.assert` takes no signal, so only an agent run interrupted in the middle of a tool call that asks would show it.
- The worktree list marks the main checkout, and removal without force refuses local files: a contract test.
- Every agent request carries the plugin's tracking instruction once: a contract test.
- The RPC error shape: the configured-host integration fixture reads real `link` errors through `rpcError`.
- The listing with `features.gui`, the plugin folder and manifest `plugin.gui` names with the plugin's options, `rpc.unavailable` for an RPC id no plugin registered and `rpc.method_not_found` for a method the plugin lacks: contract tests. `Host.resolve` classifying the packed export as a Psychoscript plugin: the package test.
- The Desktop window's session routes (`src/host/server-http.ts`): a contract test that each request is the one the generated `@opencode/client` sends for the same input, whose behavior the other contract tests check against a real host.
- The Desktop plugin API (`WindowContext` services, the `session.header` slot, the side panel, the browser dialog, the composer pill, commands and the keybinds of commands enabled only while the browser shows, stores, `Server.RpcAsync`, `Server.RequestAsync` and the cold-Location wait in `src/gui/rpc.ts`): the typecheck against the app's declarations in `@opencode/plugin/gui-experimental`, and the GUI tests against a fake context. Not checked against a host, since only the desktop app runs it.
- The `sidebar.content` slot, the `dialog.select.*` ids, the dialog backdrop, the unread rule and the compaction rule: not checked against a host. A unit test covers the compaction rule on hand-written messages.
- The `cli.json` and `session.json` locations: not checked against a host. They are host files the plugin only reads, with defaults when missing.
- Markdown styles and theme surfaces: the typecheck and the native TUI tests on the latest packages in `compat.yml`.
- `gh` and `glab` output: fixture unit tests. A real check needs credentials.

`.github/workflows/compat.yml` runs weekly and on demand against the latest `@opencode/*` release, the OpenTUI version its `@opencode/theme` pins and the `effect` version its `@opencode/plugin` depends on. It installs those versions and the matching `@opencode/cli` in the runner without committing, runs the typecheck, unit, integration, contract, native TUI and Desktop GUI tests, and keeps going after a failure so the report lists every suite. A failure opens or comments on the issue "Compatibility with OpenCode <version>"; a pass writes the tested versions to the job summary.

At runtime, `TESTED_UP_TO` is the pinned `@opencode/plugin` version, read from package.json, so a Dependabot bump that passes CI raises it. On a host newer by minor or major, the TUI keeps every key and says once per version that the release is untested, so a user who hits a break knows the likely cause; holding the takeover back made every host release need a plugin release first. Patch releases, and versions that are not `major.minor.patch` such as `local` source builds, count as tested. The `untestedHosts` option is still accepted, so older configs load, and has no effect. A crash in the browser closes it and opens the built-in list; a crash in the sidebar's Work rows hides them.
