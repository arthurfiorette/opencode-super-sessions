<p align="center">
   <b>Using this package?</b> Please consider <a href="https://github.com/sponsors/arthurfiorette" target="_blank">donating</a> to support my open source work ❤️
  <br />
  <sup>
   Help opencode-super-sessions grow! Star and share this amazing repository with your friends and co-workers!
  </sup>
</p>

<br />

# OpenCode Super Sessions

A session browser for the OpenCode V2 TUI that also tracks the pull requests and issues each session works on. It adds the browser and pull request status to [OpenCode Desktop](#opencode-desktop) too.

<p align="center">
  <img src="https://raw.githubusercontent.com/arthurfiorette/opencode-super-sessions/main/assets/desktop.gif" alt="OpenCode Desktop: an agent fixes an issue while the side tab links the issue, a Sentry report and the pull request it opens, then the session browser shows each of its views" width="960" />
  <br />
  <sub>In OpenCode Desktop, with the Gruvbox Glass theme</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/arthurfiorette/opencode-super-sessions/main/assets/trailer.gif" alt="The session browser opening over OpenCode in a terminal: sessions grouped by day, with their pull requests, checks and issues" width="960" />
  <br />
  <sub>In the terminal</sub>
</p>

It replaces OpenCode's session list with a larger overlay where you can:

- search sessions by title, pull request or issue, and message text
- archive, restore, pin, rename, fork and delete sessions
- peek into a session and come back to the list with `esc`
- see each session's pull requests and issues with their state, review, CI and failed checks, from GitHub or GitLab
- link any other work to a session, such as a Linear, Jira or Azure Boards item, a Sentry issue or a Slack thread
- find finished work in a Done view, filled as pull requests merge and issues close
- auto-archive Done sessions and remove worktrees you no longer need, if you turn it on

## Requirements

- OpenCode 2.6 or later, and OpenCode Desktop 2.6 or later for the Desktop part. Upgrade OpenCode before you install or update the plugin. On an older OpenCode nothing of the plugin is on, and the terminal says so in a message each time it starts.
- A [Nerd Font](https://www.nerdfonts.com/) in your terminal. A Mono variant keeps the columns aligned. The Notion and Sentry icons need Nerd Fonts 3.3 or later.
- `gh` for GitHub or `glab` for GitLab, logged in (see [Forge support](#forge-support)). Without them the browser still works, without pull requests and issues.

## Install

```sh
opencode plugin add opencode-super-sessions
```

Restart OpenCode, or run `opencode service restart` if it runs as a service. Then press `<leader>l` (`ctrl+x l` by default) or run `/sessions`.

OpenCode Desktop asks you to turn the plugin on the first time it loads it, and again after each update of the plugin, since it ties your approval to the plugin's files.

## Usage

`<leader>l`, `/sessions`, `/resume`, `/continue` and `/super-sessions` open the browser. `/sessions-classic` opens OpenCode's built-in list. Opened from a session, the browser selects that session and switches to the view that lists it, such as Done or Archived.

`tab` and `shift+tab` switch between the views:

| View          | Shows                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| Active        | Sessions that are not archived or Done, as Pinned, Running, then one group per day of the last activity             |
| Done          | Sessions whose pull requests are all merged or closed, or whose issues are all closed, and sessions you marked Done |
| Archived      | Archived sessions                                                                                                   |
| Pull requests | Every pull request tracked by a session in scope                                                                    |

Done and Archived also group their sessions by the day of the last activity, newest first. Every row shows how long ago the session was last worked in, so archiving, restoring or marking a session Done never changes its date or moves it in the list.

On terminals at least 120 columns wide, a preview on the right shows the selected session's context usage, its pull requests and issues with their failed checks, and its transcript.

### Keys

The footer shows the common keys, and `ctrl+/` (or `?` while the search is empty) lists them all.

| Key                 | Action                                                                          |
| ------------------- | ------------------------------------------------------------------------------- |
| `enter`             | Open the session                                                                |
| `space`             | Peek at the session. `up` and `down` switch sessions, `esc` returns to the list |
| `tab` / `shift+tab` | Next or previous view                                                           |
| `ctrl+a`            | Switch between this project and all projects                                    |
| `ctrl+s`            | Archive, or restore in the Archived view                                        |
| `ctrl+q`            | Mark Done, or not Done                                                          |
| `ctrl+f`            | Pin or unpin. `<leader>1` to `<leader>9` open the first nine pins               |
| `ctrl+r`            | Rename                                                                          |
| `ctrl+t`            | Generate a new title                                                            |
| `ctrl+d`            | Delete, press twice                                                             |
| `ctrl+b`            | Fork the whole session, or from before one of your prompts                      |
| `ctrl+l`            | Link a pull request, issue or any web page by URL, `owner/repo#N` or `#N`       |
| `ctrl+g`            | Open the session's pull request, issue or link, or copy it over SSH             |
| `right`             | Move to the preview's Work rows. `enter` opens, `c` copies, `d` unlinks         |
| `f5`                | Reload the selected row from GitHub or GitLab, skipping the cache               |
| `ctrl+y`            | Archive every Done session, in the Done view                                    |
| `ctrl+n`            | Start a new session with the search in its message box, not sent yet            |
| `ctrl+o`            | Settings                                                                        |
| `esc`               | Close the browser                                                               |

Rename, pin and delete follow your own keybinds for `session.rename`, `session.pin.toggle` and `session.delete`.

`ctrl+n` starts the new session where `<leader>n` would, in the current project, whatever the browser's scope.

With the mouse, a click selects a row and a double click opens it. A click on a pull request, issue or check opens it in the web browser, and a ctrl+click copies its link in terminals that pass ctrl+click to apps. Over SSH without a display, a click on a link, `ctrl+g`, and `enter` on a Work row copy the link instead of opening a browser on the remote machine. On Linux and BSD a `BROWSER` helper, such as the one VS Code Remote-SSH sets, is tried instead. Copying needs a terminal (and multiplexer) that accepts OSC 52 clipboard writes, such as Ghostty, kitty or WezTerm.

In terminals that support hyperlinks (OSC 8), Work rows and check lines are also links, so the terminal's own link shortcut opens them on your machine, even over SSH. Hold the key that bypasses mouse reporting, for example ctrl+shift+click in Ghostty on Linux or shift+click in WezTerm. Some terminals, such as Windows Terminal, open a hyperlink on ctrl+click themselves. Links longer than 512 bytes stay plain text.

### Search

Typing filters the list by session title and by pull request or issue number and title. `123`, `#123`, `pr 123` and `!12` find sessions tracking that number in any repository. `owner/repo#123` and full URLs find that exact ref. Work links match by id, such as `COR-1466`, by title, and by their full URL. A link to a page outside the trackers also matches any part of its URL.

Sessions that match only in their message text appear a moment later, in an `In messages` group at the bottom.

## OpenCode Desktop

The same plugin adds to OpenCode Desktop:

- the session browser, which fills the window. Press `cmd+shift+s` (`alt+shift+s` on Windows, `ctrl+shift+s` on Linux) or run "Super Sessions: Browse sessions" from the command palette. On macOS and Linux, Desktop's own "Hide until reply" has the same keys and gives way to the plugin. The browser has the same views and search as the terminal browser, and shows the selected session's context usage, work and latest messages on the right. The `preview` and `previewWidth` options apply to it too. Rest the pointer on a row to select it, or move with `up` and `down`. Click a row to open its session, or `cmd`+click it (`ctrl`+click on Windows and Linux) to open it in the background and keep the browser open. The pull request, issue and link lines under a session belong to its row. Rest the pointer on a line until it is underlined, then click to open its page. The [open link key](#keys-in-the-desktop-browser) opens the selected session's main one.
- a project picker in the browser's header. Click it or press its key to search projects in a card over the browser. It lists All projects, then the 12 projects with the newest activity, then "Other projects" with a count, which lists the rest by name. Each project shows its icon, its name, its full path and how many of its sessions run, with a dot for unread ones and for sessions waiting on a permission or a question. A project whose icon Desktop found as an image file in its folder shows its first letter, since plugins cannot read that file. Type to filter by name, path or machine name. Names that start with what you typed come first, then names that contain it, then paths and machine names. Move with `up` and `down`, pick with `enter`, and close with `esc`. A project lists its sessions in all its worktrees and subfolders. The browser opens on the open session's project, or on all projects when you last picked All or no session is open. Before your first pick, the `scope` option decides.
- "Add project" at the bottom of the picker, or `cmd+o` there (`ctrl+o` on Windows and Linux). It closes the browser and opens Desktop's own folder picker, which adds the folder as a project and starts a new session in it. With more than one machine connected, pick the machine first.
- a `+` at the end of the search box, or the new session key, for when the search did not find the session you wanted. It closes the browser and opens a new session with the search in the message box, not sent yet. The session starts in the root folder of the project picked in the picker, on that project's machine. With All projects, it starts in the open session's folder, on that session's machine. With All projects and no session open, Desktop opens an empty new session and the search goes to the clipboard to paste, since a plugin cannot type into that page.
- a Projects view after Pull requests, with the projects of every machine in one list, their folder, active and running sessions, and the sessions that run or wait on you under each one. Search filters and orders them as the picker does. `enter` or a click lists that project's sessions in Active, and a click on a session opens it.
- sessions from every machine Desktop is connected to. The picker and the Projects view list the projects of all machines together, newest activity first. In the picker a project on another machine shows the machine's name in a small chip after its name, and in the Projects view the server icon and the machine's name after its folder. All lists the sessions of all of them, with the machine's name after the title of each row from another machine. A session opens, archives and is marked Done on its own machine. Pull request and issue status, Done and message search need the opencode-super-sessions server plugin installed on that machine. Without it, the machine's sessions still list, with a note naming the machine. Use the same plugin version on every machine. A machine on an older version still sorts its sessions into Done, but asks each session's project for it, which is slower. Desktop tells plugins whether a session waits on a permission or a question only for the machine the window works with, so sessions on other machines never show as waiting.
- pins. Pin a session with the pin key or the pin button on its row in the browser, or run "Super Sessions: Pin or unpin this session" for the open one. Active lists the pins first under Pinned, in the order you pinned them or dragged them into in the side tab, numbered 1 to 9. `alt+1` to `alt+9` open the first nine from anywhere in Desktop. While the message box shows and you saved at least N model favorites, Desktop's own "Switch to favorite N" takes `alt+N` first. Rebind them in Settings > Shortcuts under "Super Sessions: Open pinned session". An archived pin is hidden until you restore the session, and a deleted session leaves the pins. These are Super Sessions pins, separate from the pins in Desktop's sidebar and in the terminal, since plugins cannot read or change Desktop's own. Desktop keeps them for all its windows. Auto-archive and worktree cleanup treat them as pinned. Pins made in OpenCode Desktop before 2.6 are not carried over, since Desktop 2.6 moves only its built-in plugins' saved data from the old app. Pin those sessions again.
- the session's pull requests and issues in the session header, with their state, review and CI. A merged or closed pull request moves into `+N` once another one is open. `+N` opens the Super Sessions side tab with the session's work, and hides it again.
- a Super Sessions tab in the side panel of every session, described below
- a color theme, [Gruvbox Glass](#gruvbox-glass-color-theme)
- the session's open pull request above the message box, colored by its checks and review, with a menu that opens it and lists its checks, failed ones first

### Super Sessions side tab

The tab is pinned first in the side panel's tab strip of every session, so it stays there when you switch sessions. Open the side panel and pick it, or click `+N` in the session header. The first time the tab shows in a session, it sets the side panel to 360 points wide. After that, a width you drag the panel's edge to stays as you left it in that session. Double click the edge while the tab shows to go back to 360 points.

Most of the tab is the open session's work, under a line such as "Work · 1 PR · 1 link" with the main pull request's state: its pull requests with review, CI, stack, lines added and removed and failed checks, the issues they close, other issues, links and mentioned refs. It scrolls on its own when long. You can open, copy, link and unlink work there, and refresh it from GitHub or GitLab. A session that tracks nothing reads "Nothing linked" with a link action.

At the bottom, under Pinned, are your pins in order, each with the key that opens it. Click one to open it, or use the button at its end to unpin it. Under that, under Working, are the sessions that need you, from every project on every connected machine, as Desktop's sidebar lists its own Working sessions: first those waiting on a permission or a question, then running ones, including those with a subagent or a background command still going, then those that finished in the last 24 hours and that you have not looked at since. Each row shows the project's letter and the session's title, then the project, a worktree icon for a session in a worktree, the server icon when the session is on another machine, the status and the age. The open session's row is marked. Click a row to open its session, and the side tab stays open there when it was open here. Use the pin button at a row's end to pin its session, so it stays under Pinned after you open it and it leaves Working. The list updates as sessions start, stop, ask and get answered. A pinned session shows only under Pinned, with the same status marks. The Pinned section is hidden while nothing is pinned. A line parts the session's work from Pinned and Working. Drag it up or down to give either side more room, and it stays there in every session. Double click it to fit Pinned and Working to what they list again. They never take more than that, so collapsing one gives its room to the session's work. Pinned and Working each show in full when their side has room. When it does not, the shorter one still shows in full and the longer one scrolls on its own. A list stays where you scrolled it when you open another session. To reorder either list, hover a row and drag the grip that appears over its project's letter. Moving a pin also changes which `alt+N` key opens it. Once you reorder Working, sessions that join it later show above the ones you placed. Click "Pinned" or "Working" to collapse it to its header and a count, and the tab remembers that. "All sessions…" opens the session browser.

Desktop's own session list in the sidebar stays as it is, since plugins cannot change it.

A pull request, issue, check or link opens in your default browser. Hold `shift` while clicking to open it in Desktop's browser beside its session instead. Plugins cannot read Settings > Browser, so "Open links in" does not change this.

Rename, delete, fork and peek are only in the terminal browser, and pins do not move between Desktop and the terminal. Auto-archive and worktree cleanup run only while a terminal TUI is open, and they treat sessions open in Desktop tabs as open. `closeTabOnArchive`, `scope` and `colors` apply in Desktop too.

Since OpenCode 2.6.6, while a session of another machine is open, Desktop runs the plugin installed on that machine instead of yours and limits it to that machine. Super Sessions then shows only that machine's sessions and projects, with pins of its own. Your pins and the other machines come back once you open a session of this machine. If the plugin is not installed on the other machine, yours stays and shows every machine, without pull requests, Done and message search for that one. [anomalyco/opencode#74678](https://github.com/anomalyco/opencode/issues/74678) tracks this.

Desktop support uses OpenCode's experimental plugin API for the app, so an OpenCode Desktop update can break it until the plugin catches up. The terminal is not affected.

### Gruvbox Glass color theme

The plugin ships its own color theme for Desktop, Gruvbox Glass. It is the theme Super Sessions looks best with: Gruvbox colors on a dark slate, with a light scheme too. Pick "Gruvbox Glass" in Settings > Appearance. Desktop keeps your current theme until you do.

### Keys in the Desktop browser

| Action                                                         | macOS               | Windows and Linux                                 |
| -------------------------------------------------------------- | ------------------- | ------------------------------------------------- |
| Open the browser                                               | `cmd+shift+s`       | `alt+shift+s` on Windows, `ctrl+shift+s` on Linux |
| Select a session                                               | `up` / `down`       | `up` / `down`                                     |
| Next or previous view, from the search box                     | `tab` / `shift+tab` | `tab` / `shift+tab`                               |
| Open the session, or a project's sessions in the Projects view | `enter`             | `enter`                                           |
| Open the session in a background tab                           | `cmd+enter`         | `ctrl+enter`                                      |
| Pin or unpin                                                   | `ctrl+f`            | `alt+f`                                           |
| Archive, or restore in the Archived view                       | `ctrl+s`            | `alt+s`                                           |
| Mark Done, or not Done                                         | `ctrl+q`            | `alt+q`                                           |
| Open the session's pull request, issue or link in the browser  | `ctrl+g`            | `alt+g`                                           |
| Search and pick a project                                      | `ctrl+p`            | `alt+p`                                           |
| Start a new session with the search in its message box         | `ctrl+n`            | `alt+n`                                           |
| Reload the selected session from GitHub or GitLab              | `ctrl+r`            | `alt+r`                                           |
| Close the browser                                              | `esc`               | `esc`                                             |
| Open pin 1 to 9, outside the browser                           | `alt+1` to `alt+9`  | `alt+1` to `alt+9`                                |

On macOS the browser takes `ctrl` where Windows and Linux take `alt`, since `option` and a letter type a character into the search box before a plugin sees the key. The footer shows the keys of your platform.

## Pull request and issue tracking

A session tracks a pull request or issue when:

- you link it in a prompt, as a URL, `owner/repo#N` or `#N`
- the agent creates it with `gh pr create`, `gh issue create`, `glab mr create` or `glab issue create`
- it is the pull request of a branch the session pushed, or one opened on the session's branch after the session started
- the agent links it with the `link_work` tool, which it is told to use for work found any other way
- you link it with `ctrl+l` in the browser
- a tracked pull request closes it, such as with `Fixes #123`

A pull request in a [GitHub stack](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs) shows its place after its number, such as `2/4`. A session lists the open pull requests of one stack in stack order, the one on the base branch first, and its merged ones after them in the same order.

In the Work lists of the sidebar, the preview and the Desktop side tab, an open GitHub pull request also shows the lines it adds and removes, such as `+120 −30`. GitLab merge requests do not show them.

Links in the assistant's replies are mentions. They show in the preview and match in search, but never make a session Done.

Sessions from before you installed the plugin are read for refs the first time you select, peek at or open them. "Scan all sessions now" in the settings reads every session in scope at once.

A session is Done when it is idle and every tracked pull request is merged or closed after your last message. With no pull requests, its issues decide. `ctrl+q` overrides this either way.

`d` on a pull request, issue or link in the preview unlinks it, and asking the agent works too. An unlinked ref is never added back automatically.

The agent sees everything linked to its session each time it links or unlinks something. When you message an idle agent, a notice above your message also tells it what was linked from your messages, by you in the browser or by a closing pull request since it was last told. The notice never makes the agent answer on its own. Set `notices` to `false` to turn it off.

### Work links

Work outside GitHub and GitLab can be linked by URL. Links to these services are read from the URL alone, with no login or network call, and show the id or title the URL carries:

| Service      | URL                                                                          |
| ------------ | ---------------------------------------------------------------------------- |
| Linear       | `linear.app/<workspace>/issue/<ID>`                                          |
| Jira         | `<site>.atlassian.net/browse/<KEY>` or a board with `?selectedIssue=`        |
| Azure Boards | `dev.azure.com/<org>/<project>/_workitems/edit/<ID>` or `?workitem=`         |
| Sentry       | `<org>.sentry.io/issues/<ID>` or `sentry.io/organizations/<org>/issues/<ID>` |
| Notion       | A page URL ending in its id                                                  |
| Slack        | `<team>.slack.com/archives/<channel>/p<message>`                             |
| Trello       | `trello.com/c/<card>`                                                        |
| ClickUp      | `app.clickup.com/t/<ID>`                                                     |
| Shortcut     | `app.shortcut.com/<org>/story/<ID>`                                          |
| Asana        | `app.asana.com/0/<project>/<task>` and `.../task/<task>`                     |

Links to these in your prompts are tracked like pull requests. Any other web page is tracked only when you link it with `ctrl+l` or the agent links it with `link_work`, which also takes the title the agent knows. When a URL carries no title, as with a Slack thread, the agent is asked to give one. Work links have no state, so they never make a session Done. Rows list them after the issues, in the same five lines.

Forge state is kept in memory only: open pull requests for 2 minutes, closed ones for 15 minutes, merged ones for good.

## Configuration

Options go in the plugin entry's `options`, as in the [GitLab example](#gitlab). Restart OpenCode after changing them. Unknown or invalid options turn the plugin off with a warning.

| Option                    | Default         | Description                                                                           |
| ------------------------- | --------------- | ------------------------------------------------------------------------------------- |
| `providers`               | `["github"]`    | Forges to ask: `"github"`, `"gitlab"` or both                                         |
| `ghPath`                  | `"gh"`          | GitHub CLI command or absolute path                                                   |
| `glabPath`                | `"glab"`        | GitLab CLI command or absolute path                                                   |
| `gitlab.hosts`            | `[]`            | Self-managed GitLab hosts without `gitlab` in the name, such as `code.example.com`    |
| `scope`                   | `"project"`     | Sessions the browser lists at first: `"project"` or `"all"`                           |
| `preview`                 | `true`          | Show the preview pane                                                                 |
| `previewWidth`            | `0.4`           | Preview share of the browser width, from `0.2` to `0.7`                               |
| `rows.refs`               | `true`          | Show pull request, issue and link lines under each session                            |
| `rows.groupIssues`        | `false`         | Join a session's issues and links on one line instead of one line each                |
| `titleScroll`             | `"auto"`        | Scroll cut titles on hover: `"auto"` follows OpenCode's `animations`, `"on"`, `"off"` |
| `detect.prompts`          | `true`          | Track refs and tracker links from your prompts                                        |
| `detect.mentions`         | `true`          | Record refs mentioned in the assistant's replies                                      |
| `notices`                 | `true`          | Tell the agent, with your next message, what was linked without it                    |
| `search.body`             | `true`          | Index message text for search                                                         |
| `closeTabOnArchive`       | `true`          | Close a session's tab when archiving it                                               |
| `archiveSuffix`           | unset           | Archive a session renamed to end with this text, such as `" !"`                       |
| `autoArchiveDays`         | unset           | Archive Done sessions after this many days. `0` archives them right away              |
| `cleanup.deletedSessions` | `false`         | Remove worktrees whose sessions were all deleted                                      |
| `cleanup.merged`          | `false`         | Remove worktrees whose pull request merged and that hold nothing the merge left out   |
| `cleanup.inactiveDays`    | unset           | Remove worktrees whose sessions had no activity for this many days                    |
| `cleanup.doneDays`        | unset           | Remove worktrees this many days after their sessions became Done                      |
| `cleanup.unchanged`       | `false`         | Remove worktrees of finished sessions with no commits beyond the default branch       |
| `colors.<state>`          | GitHub's colors | `"#rrggbb"`, or `{ "dark": "#rrggbb", "light": "#rrggbb" }`                           |

The `colors` states are `open`, `draft`, `merged` and `closed` for pull requests, and `open`, `completed` and `not_planned` for issues.

Most options can also be changed at runtime in the settings dialog (`ctrl+o` in the browser or `/super-sessions settings`). A value set there overrides the option.

### Auto-archive and cleanup

Both are off by default. Auto-archive never takes pinned, running or waiting sessions, or sessions you restored. `/super-sessions undo` restores the last batch for 10 minutes. It needs an open terminal to run.

Cleanup removes only worktrees OpenCode lists for the project, never your main checkout, and never with force. Removing a worktree deletes its directory, ignored files such as `.env` included. A worktree is always kept when:

- a session in it is running, waiting for you, open in a terminal or a Desktop tab, or pinned
- it has modified, staged or untracked files
- it has commits no branch or tag contains

The first removal asks for confirmation. "Run cleanup now" in the settings shows what each rule would remove before it removes anything.

## Commands

| Command                    | Action                                                      |
| -------------------------- | ----------------------------------------------------------- |
| `/sessions`                | Open or close the browser                                   |
| `/super-sessions`          | Open or close the browser                                   |
| `/super-sessions settings` | Open the settings                                           |
| `/super-sessions status`   | Check that `gh` and `glab` are installed and logged in      |
| `/super-sessions undo`     | Restore the last auto-archived sessions                     |
| `/sessions-classic`        | Open OpenCode's built-in session list                       |
| `/archive`, `/unarchive`   | Archive or restore the session on screen                    |
| `/archive-marked`          | Archive every session whose title ends with `archiveSuffix` |

## Compatibility

The plugin needs OpenCode 2.6 or later and is tested with OpenCode 2.6 and OpenCode Desktop 2.6. On an older release it turns itself off: the terminal, the server and Desktop get none of it, and the terminal shows a message that asks you to upgrade OpenCode. Versions of the plugin before 1.0 run on OpenCode 2.4 and 2.5. On a newer minor or major release the terminal part works as usual and shows a warning once, and the Desktop part may break (see [OpenCode Desktop](#opencode-desktop)). If the terminal browser crashes, the built-in list opens instead.

## Limitations

- The browser loads the 200 most recently updated sessions of each list. Search by message text reaches older ones.
- Message search needs `node:sqlite` with FTS5 in the daemon. Without it, search covers titles and refs only.
- Pushes made outside OpenCode, from your own terminal or editor, are not seen.
- GitLab instances served under a URL path, such as `https://example.com/gitlab`, are not supported.

## Forge support

`/super-sessions status` checks that the CLI of each configured forge is installed and logged in.

### GitHub

GitHub works without configuration. Log in with `gh auth login`.

github.com, `*.ghe.com` and hosts with a `github` label, such as `github.example.com`, are recognized. Log in to a GitHub Enterprise Server host with `gh auth login --hostname <host>`.

### GitLab

Log in with `glab auth login`, then add `gitlab` to `providers` in `~/.config/opencode/opencode.json`. The entry `opencode plugin add` wrote becomes an object:

```json
{
  "plugins": [
    {
      "package": "opencode-super-sessions",
      "options": {
        "providers": ["github", "gitlab"]
      }
    }
  ]
}
```

gitlab.com and hosts with a `gitlab` label, such as `gitlab.example.com`, are recognized. List other self-managed hosts in `gitlab.hosts`, and log in to each with `glab auth login --hostname <host>`.

### Other forges

Bitbucket, Gitea, Forgejo and other forges are not supported yet. Pull requests adding one are welcome, and [CONTRIBUTING.md](CONTRIBUTING.md#providers) lists the steps.

## Uninstall

Run `opencode plugin remove opencode-super-sessions` and restart OpenCode. To delete the search index too, remove `$XDG_DATA_HOME/opencode/plugins/opencode-super-sessions` (`~/.local/share/opencode/plugins/opencode-super-sessions` by default).

[Contributing, development and architecture](CONTRIBUTING.md)

## License

[MIT](LICENSE) © [Arthur Fiorette](https://github.com/arthurfiorette)
