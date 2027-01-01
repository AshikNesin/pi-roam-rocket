# Rocket

Rocket is a plugin for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) that gets work done in your
GitHub repositories. Each **project** is one long conversation with a coordinator: ask it something, or hand it work,
and it spins up background **threads** that do the work and report back in the chat.

[![Rocket demo](docs/demo/poster.jpg)](docs/demo/rocket.mp4)

## Install

You need:

- Pi Roam 1.11 or later (1.12 or later recommended, for proper Markdown emphasis rendering in the host), with a model
  provider set up.
- [`gh`](https://cli.github.com), signed in with `gh auth login`, on the Pi's host and on the machine its sessions run
  on.

```sh
pi-roam plugin install git:github.com/AshikNesin/pi-roam-rocket --yes
```

Open **Rocket** from its tile on Pi Roam's Home (Pi Roam 1.12 or later) or the app switcher, or go to
`/?app=rocket.app`.

## Projects

1. Open **Projects** (or press `N`) and make a project. A name is enough; you can also give it repositories,
   instructions, models, a workflow, an icon and a colour.
2. Say what you want in the chat. The coordinator answers questions itself, and starts a thread for each piece of work.
   Each thread works in its own copy of the repository, up to eight at a time.
3. Follow a thread from its line in the chat. It opens beside the conversation with its **Chat**, **Diff**,
   **Verification** and **Reviewer** tabs.
4. When a thread is done, the next steps are one press away above the message field: open a pull request, push to the
   main branch, merge, or have the change explained.

A thread's **Diff** tab is file-first: changed files are grouped by folder and ordered by importance (source code, then
tests, configuration and docs), and one selected file's diff is shown at a time. Lockfiles, generated or vendored
files, minified files and maps, snapshots and binary assets wait dimmed under a collapsed **Probably skip (N)** group —
still there to show and open when you want them. Previous/next buttons (Alt+↑/Alt+↓) skip those files unless
**Include skipped** is ticked, **Jump to file** (⌘O or Ctrl+O) filters by path with the keyboard, and **Viewed**
marks and the "N of M viewed" count are kept on this device. On a narrow pane or phone, **Back to files** returns to
the list.

The divider between the project's chat and its threads pane can be dragged to resize the pane; its width is kept on
this device and clamps so both sides stay readable (double-click the divider to reset it to 26rem). Focused with the
keyboard, Left/Right move it (Shift for a larger step) and Home/End jump to the minimum/maximum. On narrow screens the
pane covers the chat instead and the divider is not shown.

<table>
  <tr>
    <td width="50%"><b>The chat and its threads</b><br><br><img src="docs/screenshots/project-chat.webp" alt="A project: the chat with its coordinator, and its threads beside it"></td>
    <td width="50%"><b>What a thread changed</b><br><br><img src="docs/screenshots/project-diff.webp" alt="A thread's diff beside the chat"></td>
  </tr>
  <tr>
    <td width="50%"><b>What was checked</b><br><br><img src="docs/screenshots/project-verification.webp" alt="What the thread and its reviewer checked"></td>
    <td width="50%"><b>Every project</b><br><br><img src="docs/screenshots/projects.webp" alt="The Projects page"></td>
  </tr>
</table>

A thread can also do **research**: it changes nothing and ends with a written report, kept in the project's **Context**
tab. A thread can work across several repositories.

### Workflows

Each project has a workflow, set in its **Settings** tab. You can change any part of it, and ask for another one for a
single thread.

| Workflow | What happens to a change |
| --- | --- |
| **Direct** | It stays in the thread's copy until you decide. New projects start here. |
| **Pull request** | It comes as a pull request with its checks green. |
| **Reviewed** | A second agent also reviews the pull request, for up to three rounds, and the thread shows what it checked. You merge. |
| **YOLO** | The same as Reviewed, then merged by itself once the checks and the review pass. |

On pull-request workflows, Rocket checks the pull request before accepting a thread's report: a change touching visible
UI must show visual proof in its description (before/after screenshots, and a short video when interaction or motion
matters), and a reviewer fails a UI pull request without it. Backend-only changes are not blocked, and the check fails
open if GitHub cannot be read.

### What a project knows

- **Instructions:** what every thread of the project is told. **Settings → General** has global instructions too, for
  every project on this Pi. Edits reach running sessions at their next request.
- **Memory:** agents note what later threads should know. You can read, add, edit and delete notes in **Context**, or
  switch agents' notes off.
- **Models:** one each for the coordinator, the threads and the reviewer.
- **Schedules:** threads that start by themselves every few hours, every day or every weekday. Add them in **Context**,
  or ask the coordinator.
- **GitHub triggers:** turn matching signed webhooks from the connected GitHub App into a work or research thread, or a
  message to the coordinator. Add them in **Context → GitHub triggers** (or with the coordinator's `trigger` tool), with
  repository, event, action, label/author/branch filters, and safe `{{issue.title}}`/`{{pr.url}}` templates. Recent runs
  and skipped/error reasons stay on the project.
- **Connections:** let the coordinators of two projects message each other. Off until you switch it on in both.

<table>
  <tr>
    <td width="50%"><b>Instructions and memory</b><br><br><img src="docs/screenshots/project-memory.webp" alt="A project's Context tab"></td>
    <td width="50%"><b>Models and workflow</b><br><br><img src="docs/screenshots/project-settings.webp" alt="A project's Settings tab"></td>
  </tr>
</table>

## When a thread needs you

A thread needs you when it asked something, could not go on, or its review or merge did not go through. Its project
shows an amber count in the sidebar, and the **Inbox** lists every such thread across projects. A row opens the thread
in its project, where you answer it.

![Inbox](docs/screenshots/inbox.webp)

You find out from:

- the count on **Inbox** and in the browser tab's title;
- browser notifications, while a Rocket tab is open (**Notify me** in the status line);
- your phone, through [Pushover](https://pushover.net) (**Settings → Notifications**).

## Around the app

| | |
| --- | --- |
| **Home** | Pick a project under the composer and send; Rocket opens the project to follow the answer. **No project** starts a thread of its own in the repository you pick, kept in a project called **Quick tasks**. What waits for you is listed below. |
| **Inbox** | The threads that need you, and the stopped ones. |
| **Projects** | Every project as a card: pin, search, sort, archive. |
| **Threads** | Every thread by repository, with a search and filters. **All →** in the sidebar opens it. |
| **Board** | A project's threads in columns by where each stands. Switch between **List** and **Board** above them. |
| **Search** | `/`, ⌘K or Ctrl+K jumps to any page or project. |
| **Status bar** | How many threads work and need you, and the CPU, memory and disk of the Pi's machine. |
| **Settings** | The gear in the sidebar: appearance, global instructions, notifications, a sign-in link for another device, every project's schedules, stats, API keys and the GitHub App connection. |

<table>
  <tr>
    <td width="50%"><b>Home</b><br><br><img src="docs/screenshots/home.webp" alt="Home"></td>
    <td width="50%"><b>Threads</b><br><br><img src="docs/screenshots/threads.webp" alt="The Threads page"></td>
  </tr>
  <tr>
    <td width="50%"><b>Board</b><br><br><img src="docs/screenshots/board.webp" alt="A project's board"></td>
    <td width="50%"><b>Search</b><br><br><img src="docs/screenshots/palette.webp" alt="The command palette"></td>
  </tr>
  <tr>
    <td width="50%"><b>Schedules</b><br><br><img src="docs/screenshots/schedules.webp" alt="Schedules"></td>
    <td width="50%"><b>Stats</b><br><br><img src="docs/screenshots/stats.webp" alt="Stats"></td>
  </tr>
</table>

## Updates

When a newer Rocket is out and Pi Roam can update it with a press, Rocket updates itself and reloads. This follows Pi
Roam's automatic update-check setting. If the update fails or is blocked, **Update available** stays at the bottom right
with **Try again** (and it will not retry the same release by itself). Folder and pinned installs are not updated
automatically: **Settings** shows the version you run, with **Check for updates** and the command to run.

## GitHub App

**Settings → GitHub** connects a GitHub App to this Pi through GitHub's App Manifest flow (personal GitHub accounts only
for now). Rocket asks for `contents: read`, `issues: write` and `pull_requests: write`, and subscribes to `issues`,
`issue_comment`, `pull_request` and `pull_request_review`.

- The connect flow needs this Pi's public HTTPS address (set under Pi Roam's public address settings, or open Rocket at
  its public host). On a local/development address Rocket explains why Connect is disabled.
- The App's private key and webhook secret are kept in Pi Roam's Secrets vault, never in Rocket's rows, state or pages.
- Install the App on the repositories you choose from **Settings → GitHub** (or the App's install link). Only installed
  repositories are cached; **Refresh** re-reads installations and repositories from GitHub.
- GitHub delivers signed webhooks to `/x/rocket/github/webhook`. Rocket verifies `X-Hub-Signature-256` over the raw
  body, accepts `ping`, updates its installation/repository cache on installation events, dedupes deliveries, and shows
  the latest deliveries in **Settings → GitHub**.
- **Project triggers (Phase 2):** each project's **Context** tab lists its **GitHub triggers**. A trigger matches an
  installed repository (or any installed repository), an event (`issues`, `issue_comment`, `pull_request`,
  `pull_request_review`), an optional action, labels (all must be present), author, and PR branch. It then starts a work
  or research thread (optionally with a workflow override) or tells the coordinator. Templates are placeholder-only and
  safe (`{{event}}`, `{{action}}`, `{{repo.full_name}}`, `{{repo.url}}`, `{{sender.login}}`, `{{delivery}}`,
  `{{issue.*}}`, `{{pr.*}}`, `{{comment.*}}`, `{{review.state}}`; unknown placeholders render empty); bots are ignored
  by default. Only installed repositories and enabled triggers act, duplicate deliveries and delivery+trigger pairs
  never fire twice, threads respect the eight-working-thread cap, and each project keeps its latest 50 trigger runs
  (including skipped/error reasons). Webhook responses still return 202 before trigger work runs. No GitHub write actions
  (comments/labels) yet.
- **Disconnect** removes the App's key and webhook secret from this Pi and clears its app record, cached installations
  and delivery log; webhooks are rejected until another App is connected.

## API and MCP

Rocket has an HTTP API and an MCP server, so scripts and other agents can make projects, start threads (in one, or
without a project), write to coordinators and follow the work. Make a key under **Settings → API**, then see [API and MCP](docs/api.md).

## Limits

- GitHub only, through `gh`; the GitHub App connection is for personal GitHub accounts only for now.
- GitHub triggers only observe webhooks and start threads/tell coordinators; they never comment, label or push to GitHub.
- A thread never sees the coordinator's conversation: it gets a brief, and the project's instructions and notes.
- Only the Pi's owner can edit API keys and Pushover, and install updates.

## More

- [Develop](docs/develop.md)
- [Changelog](CHANGELOG.md)
- [Credits](CREDITS.md)
