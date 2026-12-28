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

Open **Rocket** from Pi Roam's app switcher, or go to `/?app=rocket.app`.

## Projects

A **project** is one long-running conversation with a coordinator. Ask it a question and it answers directly; hand it
work and it starts background **threads** that work in their own copy of the repository and report back in the chat.
Once you have a project, **Home** is a quick start for it: pick the project under the composer and send; Rocket opens
the project to follow the answer.

<table>
  <tr>
    <td width="50%"><b>Projects</b><br><br><img src="docs/screenshots/projects.webp" alt="Projects"></td>
    <td width="50%"><b>Projects, dark</b><br><br><img src="docs/screenshots/projects-dark.webp" alt="Projects, dark"></td>
  </tr>
</table>

1. Open **Projects** (or press `N`) and create a project with a name, icon, colour, repositories, instructions, and
   models. Pin the ones you use most to the sidebar.
2. Talk to the coordinator. Threads appear as live lines in the chat; click any line to open the thread in the side pane
   with its **Chat**, **Diff**, **Verification**, and **Reviewer** tabs.
3. When a thread finishes, one-tap suggestions appear above the composer (open a pull request, push to main, walk
   through the changes, or merge).

<table>
  <tr>
    <td width="50%"><b>Coordinator chat &amp; threads</b><br><br><img src="docs/screenshots/project-chat.webp" alt="Project coordinator chat"></td>
    <td width="50%"><b>Coordinator chat, dark</b><br><br><img src="docs/screenshots/project-chat-dark.webp" alt="Project coordinator chat, dark"></td>
  </tr>
  <tr>
    <td width="50%"><b>Thread diff in side pane</b><br><br><img src="docs/screenshots/project-diff.webp" alt="Thread diff in side pane"></td>
    <td width="50%"><b>Reviewed thread proof &amp; merge</b><br><br><img src="docs/screenshots/project-proof.webp" alt="Reviewed thread proof and merge"></td>
  </tr>
</table>

### Workflows, memory and settings

- **Workflows:** Choose **Direct** (changes stay in the thread's copy until you decide), **Pull request** (every change
  opens a PR with green checks), **Reviewed** (a second agent reviews each PR for up to 3 rounds, with proof), or
  **YOLO** (reviewed against the thread's goal, then merged by itself once checks and review pass). Fine-tune each
  switch or choose between **Ask me** and **Merge by itself** in the **Settings** tab.
- **Memory &amp; Context:** Agents save notes on what future threads should know, and you can read, edit, add, or delete
  notes and instructions in the **Context** tab (or switch agent note-taking off).
- **Global instructions:** Set standing words for every project under **Settings → General**. Every coordinator, thread
  and reviewer on this Pi gets them, on top of its project's own instructions, and edits reach running sessions at their
  next request.
- **Models:** Pick separate models for the coordinator, threads, and reviewer, and change them at any time.

<table>
  <tr>
    <td width="50%"><b>Context &amp; memory</b><br><br><img src="docs/screenshots/project-memory.webp" alt="Project context and memory"></td>
    <td width="50%"><b>Project settings &amp; workflows</b><br><br><img src="docs/screenshots/project-settings.webp" alt="Project settings and workflows"></td>
  </tr>
</table>

## When a thread needs you

A thread needs you when it asked something, could not go on, or its reviewer gave no verdict. Its project shows an
amber count in the sidebar, and the **Inbox** lists every such thread across projects, with the stopped ones beside
them. The **Threads** page gathers every thread by repository, the ones waiting for you first. A row opens the thread in
its project, where you answer in its own composer.

![Inbox](docs/screenshots/inbox.webp)

You find out from:

- the count on **Inbox** and in the browser tab's title;
- browser notifications, while a Rocket tab is open (**Notify me** in the status line);
- your phone, through [Pushover](https://pushover.net) (**Settings → Notifications**).

## Around the app

| | |
| --- | --- |
| **Home** | A quick start: pick a project under the composer and send, and Rocket opens that project to follow the answer. Pick **No project** to start a thread of its own instead, in the repository you pick; it goes to **Quick tasks**, a project Rocket keeps for them. What waits for you is listed right under. |
| **Inbox** | Two tabs: the threads that **need you** across projects and the **stopped** ones. |
| **Threads** | Every thread grouped by repository, the ones waiting for you first, narrowed by a search, a repository and a status. |
| **Projects** | Every project as a card: pin, search, sort, archive. |
| **Search** | The search icon, `/`, ⌘K or Ctrl+K jumps to any page or project. `N` makes a new project. |
| **Board** | Each project's thread pane switches between a list and a board of columns by where each thread stands. |
| **Schedules** | Every project's scheduled threads in one place: run now, pause, delete, add. |
| **Stats** | Threads, merges, time to merge, tokens and cost, by repository. |
| **Appearance** | System, Light or Dark. |
| **Global instructions** | Standing words for every project's sessions on this Pi (**Settings → General**). |
| **Notifications** | This browser, and Pushover for your phone. |
| **Login** | A one-time Pi Roam link that signs one more browser or device in as you. |

Schedules, Stats, Appearance, Notifications and Login are under **Settings**, the gear in the sidebar.

The sidebar lists your pinned and recent projects, then the latest threads across all of them, with **All →** opening the **Threads** page.

<table>
  <tr>
    <td width="50%"><b>Home</b><br><br><img src="docs/screenshots/home.webp" alt="Home"></td>
    <td width="50%"><b>Threads, every thread by repository</b><br><br><img src="docs/screenshots/inbox-all.webp" alt="Threads"></td>
  </tr>
  <tr>
    <td width="50%"><b>A project's board</b><br><br><img src="docs/screenshots/board.webp" alt="Board"></td>
    <td width="50%"><b>Schedules</b><br><br><img src="docs/screenshots/schedules.webp" alt="Schedules"></td>
  </tr>
  <tr>
    <td width="50%"><b>Stats</b><br><br><img src="docs/screenshots/stats.webp" alt="Stats"></td>
    <td width="50%"><b>API</b><br><br><img src="docs/screenshots/api.webp" alt="API"></td>
  </tr>
  <tr>
    <td width="50%"><b>Command palette</b><br><br><img src="docs/screenshots/palette.webp" alt="Command palette"></td>
    <td width="50%"><b>Inbox, what needs you</b><br><br><img src="docs/screenshots/inbox.webp" alt="Inbox"></td>
  </tr>
</table>

## Updates

When a newer Rocket is out and Pi Roam can update it with a press, Rocket updates itself and reloads. This follows Pi
Roam's automatic update-check setting. If the update fails or is blocked, **Update available** stays at the bottom right
with **Try again** (and it will not retry the same release by itself). Folder and pinned installs are not updated
automatically: **Settings** shows the version you run, with **Check for updates** and the command to run.

## API and MCP

Rocket has an HTTP API and an MCP server, so scripts and other agents can make projects, start threads (in one, or
without a project), write to coordinators and follow the work. Make a key under **Settings → API**, then see [API and MCP](docs/api.md).

## Limits

- GitHub only, through `gh`.
- Each thread is its own conversation, and never sees its coordinator's.
- Only the Pi's owner can edit API keys and Pushover, and install updates.

## More

- [Develop](docs/develop.md)
- [Changelog](CHANGELOG.md)
- [Credits](CREDITS.md)
