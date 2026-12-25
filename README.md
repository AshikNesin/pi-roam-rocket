# Rocket

Rocket is a plugin for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) that builds changes to your
GitHub repositories. You type what you want. One agent builds it and opens a pull request, a second agent reviews it,
and you merge.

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

## Projects

A project is a repository you have tasks in. Its page has the composer or the open thread's chat, and beside it the
project's threads, grouped as ready, working, idle and resolved.

![Project](docs/screenshots/project.webp)

**Instructions** are written once per project: how to run and test it, conventions, what to leave alone. Every new task
in the project gets them. The agent still reads the repository's own `AGENTS.md` or `CLAUDE.md`.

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
| **Inbox** | What waits for you, and what is closed. The same requests as Pi Roam's own Inbox. |
| **Board** | Every task in a column by state. |
| **Search** | `/` filters the sidebar. ⌘P or Ctrl+P jumps to any task, page or project. `N` starts a new task. |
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
    <td width="50%"><b>Project instructions</b><br><br><img src="docs/screenshots/instructions.webp" alt="Project instructions"></td>
    <td width="50%"><b>Command palette</b><br><br><img src="docs/screenshots/palette.webp" alt="Command palette"></td>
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
- A project is one repository.
- Each task is its own conversation. Only the project's instructions carry over, and only to new tasks.
- Only the Pi's owner can edit instructions, automations, API keys and Pushover, and install updates.

## More

- [Develop](docs/develop.md)
- [Changelog](CHANGELOG.md)
- [Credits](CREDITS.md)
