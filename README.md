# Rocket

Rocket is a plugin for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) that builds changes to your
GitHub repositories. Talk to a **project coordinator** that spins up background threads for real work, or start a
standalone task with automated review and merge.

[![Rocket demo](docs/demo/poster.jpg)](docs/demo/rocket.mp4)

## Install

You need:

- Pi Roam 1.11 or later, with a model provider set up.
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

1. Open **Projects** and create a project with a name, icon, colour, repositories, instructions, and models. Pin the
   ones you use most to the sidebar.
2. Talk to the coordinator. Threads appear as live lines in the chat; click any line to open the thread in the side pane
   with its **Chat**, **Diff**, **Proof**, and **Reviewer** tabs.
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
  opens a PR with green checks), or **Reviewed** (a second agent reviews each PR for up to 3 rounds, with proof). Fine-tune
  each switch or choose between **Ask me** and **Merge by itself** in the **Settings** tab.
- **Memory &amp; Context:** Agents save notes on what future threads should know, and you can read, edit, add, or delete
  notes and instructions in the **Context** tab (or switch agent note-taking off).
- **Models:** Pick separate models for the coordinator, threads, and reviewer, and change them at any time.

<table>
  <tr>
    <td width="50%"><b>Context &amp; memory</b><br><br><img src="docs/screenshots/project-memory.webp" alt="Project context and memory"></td>
    <td width="50%"><b>Project settings &amp; workflows</b><br><br><img src="docs/screenshots/project-settings.webp" alt="Project settings and workflows"></td>
  </tr>
</table>

## Build a change

1. On **Home**, pick a repository, type what should be built, and press Enter. Add files with **+**, by pasting, or by
   dropping them in.
2. Wait. The task is built and reviewed by itself.
3. When it says **Ready for you**, read the **Diff** and press **Merge**.

![Home](docs/screenshots/home.webp)

```text
goal ──▶ Building ──done──▶ In review ──pass──▶ Ready for you ──Merge──▶ Merged
            ▲                    │
            └───── findings ─────┘
```

- **Building.** An agent clones the repository, makes the change with tests, and opens a pull request. It cannot hand
  over while GitHub's checks are failing or still running.
- **In review.** A second agent, which has not seen the first one's conversation, checks the latest commit against your
  goal. What it finds goes back to the builder. After 3 rounds the task comes to you with the open findings.
- **Merge.** Only a person can merge. If someone pushed after the review, the merge is refused.

![Diff](docs/screenshots/diff.webp)

### Proof

Each task has a **Proof** page: screenshots and recordings of the change working, what the builder ran and what it did
not test, GitHub's checks, and every review round.

![Proof](docs/screenshots/proof.webp)

### Pull request status

An open task shows its pull request's number and GitHub's status, such as `#7 Waiting for review`, `Failing` or
`Conflicts`. Press it to open the pull request. In the sidebar the same status is a small coloured icon.

## Quick tasks

For small things that don't need a review: a question about the code, a rename, a one-line fix.

Press **Quick** under the composer before you send. The agent does it directly and comes back with **Your turn**. Reply
to continue, or press **Done**. If it changes code, you get a pull request to merge on GitHub. The repository is
optional.

![Quick task](docs/screenshots/quick-task.webp)

## When a task needs you

A task needs you when it is ready to merge, when it stopped, or when its agent asked something. Answer on the task or
in the **Inbox**, and it carries on. Rocket raises a Pi Roam request for each, so it shows in
**Pi Roam's own Inbox** too, even with Rocket closed. Only people who may act on the task (`editor` or above) are asked.

![Waiting on you](docs/screenshots/waiting.webp)

You find out from:

- the count on **Inbox** and in the browser tab's title;
- browser notifications, while a Rocket tab is open (**Notify me** in the status line);
- your phone, through [Pushover](https://pushover.net) (**Settings → Notifications**).

## Around the app

| | |
| --- | --- |
| **Projects** | Long-running project coordinators, background threads, memory, and per-project workflows. |
| **Inbox** | What waits for you, and what is closed. The same requests as Pi Roam's own Inbox. |
| **Search** | The search icon, `/`, ⌘K or Ctrl+K jumps to any task or page. `N` starts a new task. |
| **Board** | Each project's thread pane has its own Board; the older cross-project Board is still in the command palette while legacy tasks remain. |
| **Automations** | Tasks that start on a schedule. |
| **Stats** | Tasks, merges, time to merge, tokens and cost. |
| **Appearance** | System, Light or Dark. |
| **Notifications** | This browser, and Pushover for your phone. |
| **Login** | A one-time Pi Roam link that signs one more browser or device in as you. |

Automations, Stats, Appearance, Notifications and Login are under **Settings**, the gear in the sidebar.

<table>
  <tr>
    <td width="50%"><b>Board</b><br><br><img src="docs/screenshots/board.webp" alt="Board"></td>
    <td width="50%"><b>Board, dark</b><br><br><img src="docs/screenshots/board-dark.webp" alt="Board, dark"></td>
  </tr>
  <tr>
    <td width="50%"><b>Automations</b><br><br><img src="docs/screenshots/automations.webp" alt="Automations"></td>
    <td width="50%"><b>Stats</b><br><br><img src="docs/screenshots/stats.webp" alt="Stats"></td>
  </tr>
  <tr>
    <td width="50%"><b>Command palette</b><br><br><img src="docs/screenshots/palette.webp" alt="Command palette"></td>
    <td width="50%"></td>
  </tr>
</table>

## Updates

When a newer Rocket is out, **Update available** shows at the bottom right. Press **Update** to install it. **Settings**
shows the version you run, with **Check for updates**.

## API and MCP

Rocket has an HTTP API and an MCP server, so scripts and other agents can start and follow tasks. Make a key under
**Settings → API**, then see [API and MCP](docs/api.md).

## Limits

- GitHub only, through `gh`.
- Each task is its own conversation.
- Only the Pi's owner can edit automations, API keys and Pushover, and install updates.

## More

- [Develop](docs/develop.md)
- [Changelog](CHANGELOG.md)
- [Credits](CREDITS.md)
