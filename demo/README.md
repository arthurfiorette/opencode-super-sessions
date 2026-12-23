# Demo

A real OpenCode TUI with the plugin loaded, on fake repositories, sessions and GitHub and GitLab data, for screenshots. It never reads or writes your own OpenCode config, sessions or credentials.

```sh
pnpm demo
```

This builds the plugin and runs `node demo/start.mjs`, which:

1. wipes `demo/.state` and seeds it again (about 2.5 s), so every age stays relative to now;
2. creates the git repositories and worktrees under `demo/.state/home/src`;
3. imports the sessions with `opencode session import`;
4. starts `opencode --standalone` in `~/src/storefront`, on the session "Speed up search suggestions", which keeps running for as long as the TUI does.

Press `<leader>l` (`ctrl+x l`) to open the browser.

| Option                 | Effect                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `--keep`               | Reuse the existing state instead of seeding again                                                  |
| `--no-running`         | Start on the home screen without prompting the running session                                     |
| `--desktop`            | Start OpenCode Desktop instead of the TUI, see [OpenCode Desktop](#opencode-desktop)               |
| Anything else          | Passed to `opencode`, or to the app with `--desktop`                                               |
| `OPENCODE_BIN`         | The `opencode` binary to run, `opencode` on `PATH` by default (2.2.7)                              |
| `OPENCODE_DESKTOP_BIN` | The app's binary with `--desktop`, `/Applications/OpenCode.app/Contents/MacOS/OpenCode` by default |

It needs Node.js 24.16+, git and a terminal with a Nerd Font. The fake `gh` and `glab` are POSIX shell scripts. On Windows the plugin cannot run them, so the TUI starts but shows no pull request or issue state.

For a fixed size, run it in tmux:

```sh
tmux new -d -s demo -x 200 -y 50 'pnpm demo'
tmux attach -t demo
```

## OpenCode Desktop

```sh
pnpm build
node demo/start.mjs --desktop
```

This seeds the same state, starts an `opencode serve` on it, and opens OpenCode Desktop 2.6 or later against that server, with the plugin folder `dist/gui` loaded and the running session shown. The app's own data lands under `demo/.state/home` too. Rebuild after a change to `src/gui`: the demo loads `dist/gui` as built.

Arguments after the flags go to the app. `--snap` and `--tree` draw the window without showing it and exit once the picture is taken:

```sh
node demo/start.mjs --desktop --size 1440x900 --scale 2 --theme dark --at 6 \
  --snap out.png --tree out.txt
```

| App option                   | Effect                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `--size WxH`, `--scale N`    | The window's size in points and its pixel scale                                    |
| `--theme dark` or `light`    | The color scheme                                                                   |
| `--at S`                     | When the picture is taken, in seconds after start                                  |
| `--snap FILE`, `--tree FILE` | Write the picture, and the tree of drawn nodes with their text, rects and colors   |
| `--script FILE`              | Replay taps, typing, pointer moves and scrolls from a JSON file before the picture |
| `--session ID`               | Open another session than the running one                                          |

### Recording a video

```sh
pnpm build
node demo/record.mjs
```

This records the app on the demo data in the Gruvbox Glass theme, without opening a window, and writes `desktop.mp4` and `desktop.gif` to `demo/.recording`, which git ignores. It needs `ffmpeg` on `PATH` and takes about a minute. `OPENCODE_BIN` and `OPENCODE_DESKTOP_BIN` work as above.

The tour is `demo/desktop-tour.json`, in the format of the app's `--script`. Events before the `begin` mark set the scene and are not recorded, and the recording stops at the `end` mark.

It follows one task in an empty session, which `node demo/start.mjs --desktop --task` opens too. The model's words, GitHub and the test run are scripted in `demo/task.mjs` and `demo/forge`. OpenCode runs every tool call, and the plugin finds the links itself: the issue in the prompt, the pull request `gh pr create` prints, and the Sentry issue the agent passes to `link_work`. The pull request's checks pass 4 seconds after it opens.

## Projects

`ctrl+a` switches between `storefront` and all projects.

| Project    | Forge                            | Shows                                                                                                                                                                                                                         |
| ---------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| storefront | GitHub, `acme/storefront`        | Two pins, a running session, unread sessions, every pull request state and review, a session with six issues, a manual and an automatic Done, two archived sessions, worktrees whose branch pull requests are found by branch |
| api        | GitHub, `acme/api`               | A merged branch pull request in a worktree (Done), a pull request with one failed check, a session without refs                                                                                                               |
| docs       | GitHub, `acme/docs`              | An unread session with a pull request waiting for review, a session with one issue                                                                                                                                            |
| mobile     | GitLab, `gitlab.com/acme/mobile` | A merge request with a failing pipeline, an approval and an open thread, and the issue it closes                                                                                                                              |

Sessions in storefront:

| Session                                         | Shows                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Fix rounding in multi-currency totals           | Pin 1; #476 open, approved, all checks passing, threads resolved; issue #468                                 |
| Clean up legacy promo banner flags              | Pin 2; two issues, one open and one completed                                                                |
| Speed up search suggestions                     | Running; issue #474                                                                                          |
| Redesign the checkout summary step              | Worktree; branch PR #482 with changes requested, merge conflicts, 3 open threads, 7 failed checks; a mention |
| Show gift card balance in the cart              | Worktree, unread; branch PR #491, a draft with checks pending                                                |
| Investigate flaky cart E2E on Safari            | Unread; one issue                                                                                            |
| Triage checkout bugs from the support queue     | Six issues (five shown, `+1 more`): open, completed and not planned                                          |
| Lazy-load product images below the fold         | #479 waiting for review, checks only cancelled (muted stop)                                                  |
| Spike: server-side rendering for category pages | No refs; its messages hold the word `kestrel`, so searching for it shows the In messages group               |
| Make coupon codes case-insensitive              | #484 approved with 2 open threads, and a separate issue                                                      |
| Try container queries for the product grid      | #460 closed, with a prompt after the close, so it stays in Active                                            |
| Audit third-party scripts on the product page   | No refs                                                                                                      |
| Write the Q4 storefront performance report      | Done by the user's mark                                                                                      |
| Send a reminder email for saved carts           | Done because #451 merged; the issue it closes                                                                |
| Prototype one-click reorder                     | Archived; #432 merged                                                                                        |
| Update the holiday banner copy                  | Archived; no refs                                                                                            |

The Pull requests view of storefront lists eight pull requests. #482 has a markdown description with a list, a code block and a quote.

Rows that come on screen through a view switch, `ctrl+a`, a search or scrolling load their states right away; `f5` reloads the selected row past the caches.

## State

Everything lives in `demo/.state`, which git ignores:

| Path                                     | Holds                                                                      |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| `home`                                   | `HOME` and the XDG directories of every process the demo starts            |
| `home/.config/opencode`                  | `opencode.json` (the scripted model and the plugin) and `cli.json` (theme) |
| `home/.local/share/opencode/opencode.db` | The demo's database                                                        |
| `home/src`                               | The git repositories, with worktrees in `.worktrees`                       |
| `bin`                                    | The `gh` and `glab` shims, also on the TUI's `PATH` for `!` commands       |
| `import`                                 | The session files given to `opencode session import`                       |
| `forge.log`                              | Every `gh` and `glab` call the plugin made                                 |

The sessions are in `demo/sessions.mjs` and the forge data in `demo/forge/data.mjs`. The fake `gh` answers through `test/fixtures/gh-protocol.mjs`, the same code the integration tests use.

The import stamps every session with the time of the import, and no API sets the update time, so the seed writes each session's `time_updated` into the demo's database once the import server has exited. Each session also carries the plugin's history scan marker and the `closes` links the plugin would add, since a metadata write moves a session's update time to now.

Permission and question markers (`!`, `?`) are not part of the demo: they need a second live turn, and `--prompt` drives only one session.
