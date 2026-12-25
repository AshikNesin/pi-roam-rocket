# Rocket

A minimal software factory for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam). You say what to
build; an agent builds it and opens a pull request, a second agent with fresh eyes reviews it, and you merge.

Repository: [AshikNesin/pi-roam-rocket](https://github.com/AshikNesin/pi-roam-rocket).

![Rocket's Home: the composer, what needs you, and a card per project](docs/screenshots/home.png)

## Use it

1. Open the **Rocket** app (the app switcher, or `/?app=rocket.app`).
2. Pick the repository and type what should be built. Press Enter. The repository field completes from the GitHub
   repositories the Pi's `gh` sign-in can reach (yours, your organizations', those shared with you), the ones you
   worked in last first: a few letters and Enter. Only the Pi's owner is offered that list; a name typed as
   `owner/name` always works.
3. When the task turns green ("Ready for you"), read the **Diff** tab and press **Merge**.

That is the whole loop. Around it:

- **Home** has the composer, what is ready for you, what is working, and a card per project (a repository) that says what needs you there, what is working and what merged. A card
  starts the next task in that project, so it needs only its goal.
- **Feed** lists the tasks that wait for you, with the decision on the card: Merge for a ready one, and for one whose
  builder stopped to ask something, its question and a box to answer in. Then the ones still moving, with Stop.
- **Board** shows every task in the column of where it stands: Waiting on you, Building, In review, Ready to merge,
  Merged. Tasks cross it by themselves; Merge is on the card.
- **The sidebar** is an inbox for the factory. Its **Threads** tab lists what needs you at the top, with no header,
  then what is working, with merged work folded at its foot. A row is two lines: the task and its age, then how it
  stands, its project's badge and its pull request. Under the pointer the age gives way to the one thing to do: Merge
  a ready task, Stop a moving one. The **Projects** tab holds the same tasks by repository: each project's line counts what needs you and
  what is working, the ones that need you first, with a + for a new task there. Rocket's name, New task (+) and Search are at the top, with **Home**, **Inbox** (the Feed:
  everything that waits for you, counted) and **Board** under them. Rocket draws the whole window: Pi Roam's own bar and account menu are hidden while it shows. The gear at its foot opens **Settings**, which holds the rest as tabs:
  General, Automations, Stats and API.
- **Automations** start a task by themselves: every day or every weekday at a time (in your time zone), or every few
  hours. Each run is an ordinary task, reviewed and yours to merge.. Each is a card with a switch to pause it; the next runs
  across all of them are listed under Upcoming.
- **Stats** counts what the factory did: tasks, merges, how often the first review passed, the median time from start
  to merge, and the tokens and cost of the tasks' sessions, in all and by project. A task's own page shows what it
  spent.
- **The command palette** (⌘P, or Ctrl+P) jumps to any task, page or project's new task from a few letters. It is a
  Pi Roam command, so it is also in Pi Roam's own ⌘K as "Rocket: Search tasks and commands", and its key can be
  changed there.
- **API** makes keys for scripts and other tools.

| | |
| --- | --- |
| ![Feed: a builder's question with a reply box, and a ready task with Merge](docs/screenshots/feed.png) **Feed** | ![Board: tasks in columns by where they stand](docs/screenshots/board.png) **Board** |
| ![A task's diff with Merge](docs/screenshots/diff.png) **A task's diff** | ![Automations: a daily task and the form for a new one](docs/screenshots/automations.png) **Automations** |
| ![The command palette](docs/screenshots/palette.png) **Command palette** | ![A working task with what its session is doing right now](docs/screenshots/doing.png) **Live progress** |
| ![The sidebar's Projects tab: tasks by repository](docs/screenshots/projects-tab.png) **Projects tab** | |
| ![Stats: tiles, a 14-day chart and a table by project](docs/screenshots/stats.png) **Stats** | ![Settings: browser notifications and Pushover](docs/screenshots/settings.png) **Settings** |

Light or dark follows Pi Roam's Theme setting (and the device, when that is set to System):

![The Board in the dark scheme](docs/screenshots/board-dark.png)

A working task shows what its session is doing right now ("Running npm test") in the sidebar, on the Board, in the
Feed and on its page, taken from the model's last response.

## When a task needs you

A task needs you when it is ready to merge, when it stopped, or when its builder (or reviewer) ended its turn without
handing over: it asked a question, gave up, or its turn failed. Rocket notices the turn ending and shows the task as
**Waiting on you** with the turn's last words. Answer on the Feed card or the task's page and it carries on.

What needs you is counted in the Feed's badge, the status line and the browser tab's title. **Notify me** in the
status line turns on browser notifications for when Rocket is not in front of you. For your phone, set up
[Pushover](https://pushover.net) under **Settings** (the Pi's owner only): your user key and the API token of an
application you made there. Rocket then sends one notification when a task is ready to merge, stops, or waits on an
answer, and when an automation could not run. The keys are kept in the Pi's database and never shown again; the Pi's
host must be able to reach `api.pushover.net`. An automation whose run could not
start shows on its row and in the Feed.

![A task waiting on its person: the builder's question and a reply box on the task's page](docs/screenshots/waiting.png)

## The HTTP API

At `/x/rocket/v1` on your Pi. Make a key under **API** (the Pi's owner only); it is shown once and stored as a hash.
A key reaches the tasks of the place it was made in. A `read` key changes nothing; a `write` key also starts, merges,
stops and runs.

```bash
curl https://your-pi.example/x/rocket/v1/tasks \
  -H "Authorization: Bearer $ROCKET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"goal": "Add a health check endpoint.", "repository": "acme/shop"}'
```

| Endpoint | Key | What it does |
| --- | --- | --- |
| `GET /tasks` | read | The tasks, newest first; `?repository=owner/name` for one project's |
| `POST /tasks` | write | Starts a task: `{ goal, repository }`, or `{ goal, quick: true }` with the repository optional |
| `GET /tasks/:id` | read | One task |
| `POST /tasks/:id/reply` | write | Answers a waiting task, or tells a working one more: `{ text }` |
| `POST /tasks/:id/merge` | write | Merges a ready task's pull request; closes a quick task |
| `POST /tasks/:id/stop` | write | Stops a task's sessions |
| `GET /projects` | read | The projects, with their instructions and task counts |
| `POST /projects` | write | Sets a project's instructions: `{ repository, instructions }` (empty removes them) |
| `GET /stats` | read | What the factory did and spent |
| `GET /automations` | read | The automations |
| `POST /automations/:id/run` | write | Runs an automation now |

Answers are JSON: `{ "data": … }`, or `{ "error": { "code", "message" } }` with a 4xx status.

## MCP

Rocket is also an MCP server, at `/x/rocket/v1/mcp`, so an agent elsewhere can hand work to it. It speaks MCP's
streamable HTTP transport and takes the same API keys:

```bash
claude mcp add --transport http rocket https://your-pi.example/x/rocket/v1/mcp \
  --header "Authorization: Bearer $ROCKET_KEY"
```

Its tools are `list_tasks`, `get_task`, `start_task`, `reply_to_task`, `merge_task`, `stop_task`, `get_stats`,
`list_projects`, `set_project_instructions`, `list_automations` and `run_automation`. A `read` key is refused the ones
that change something. Each request is answered on its own as JSON; there are no sessions and no server-sent stream.

## What happens in between

```text
you: goal ──▶ Building ──done──▶ In review ──pass──▶ Ready for you ──Merge──▶ Merged
                 ▲                    │
                 └───── findings ─────┘
```

- **Building.** A Pi Roam session clones the repository, makes the change with tests, runs the repository's own
  checks and the real thing, opens a pull request and waits for its CI.
- **done.** The builder's only way forward is the `rocket__task__done` tool. The server asks GitHub itself and
  refuses while the pull request's checks are failing or still running. The agent's word is not taken for it.
- **In review.** A new session that never saw the builder's reasoning reads the pull request against the goal and
  reports with `rocket__task__review`. Findings go back to the builder; after 3 rounds the task is handed to you with
  the open findings shown, so nothing loops forever or dead-ends.
- **Merge.** Only a person can merge. Agents get no tick for it, and a builder cannot review its own work: the server
  takes the task from the calling session, never from an argument.

Quality comes from those three checks: CI read by the server, an independent reviewer, and you. Everything else was
removed.

## Requirements

- Pi Roam 1.11 (Node 26.15.1 or later) with a model provider.
- [`gh`](https://cli.github.com) signed in (`gh auth login`) on the Pi's host and on the machine its sessions work
  on: the agents clone, push and open the pull request with it; the server reads checks, reads the diff and merges
  with it.

## Quick tasks

Not everything deserves a pull request, a reviewer and a merge. Switch the composer to **Quick** (the bolt beside the
project) and ask for something small: a question about the code, a rename, a one-line fix, something with no repository
at all. The agent just does it and comes back to you:

- no pull request is asked for (for a change to code it still opens one, and never merges it), nobody reviews, and there
  is nothing to merge;
- when its turn ends the task is **Your turn**, with what it said: answer to carry on in the same conversation, or press
  **Done** to close it;
- the repository is optional; a task without one is in **Scratch**.

![A quick task](docs/screenshots/quick-task.png)

## Projects

A project is a repository you work in (and **Scratch**, for quick tasks with none). Under **Settings, Projects** each
has its standing instructions: how to run and test it, conventions to keep, what to leave alone. They are written once
and given to every task in that project, quick or built, besides its goal. The repository's own `AGENTS.md` or
`CLAUDE.md` is still read; these are yours, and need no commit.

Each project also has its own page: click its name under the sidebar's **Projects** tab, or its card on Home, or pick any
repository in **Add a project**. In the middle is the conversation (the composer for a new thread, or the open thread's
chat); at the side are the repository's link, the project's threads and its instructions.

![A project's page](docs/screenshots/project.png)

![Projects](docs/screenshots/projects.png)

## Updates

When Pi Roam's update check finds a newer Rocket, the owner sees "Update available" at the end of the status line,
with **Update**: Pi Roam updates the plugin's source and the page loads again to run it. The check is Pi Roam's own
(Plugins page, "Check automatically").

## Install

```sh
pi-roam plugin install git:github.com/AshikNesin/pi-roam-rocket --yes
```

## The pieces

| File | What it is |
| --- | --- |
| `contract.ts` | The one kind, `rocket.task`, and the two tool calls. |
| `server.ts` | The loop above, and the prompts the builder and the reviewer start with. |
| `worker.ts` | The two agent tools. |
| `github.ts` | Every call to `gh`: checks, diff, merge. |
| `draw-diff.mjs` | Draws the pull request's diff with [Diffs](https://diffs.com) (`@pierre/diffs`). |
| `app.tsx`, `app.module.css` | The app: a rail of tasks, the composer, a task's chat and diff. |

## Develop

`ROCKET_DARK=1` takes the browser test's screenshots on a dark device, and `ROCKET_THEME=dark` (or `light`) with the
person's own theme choice in Pi Roam, whatever the device says. `ROCKET_MAC=1 npm run test:browser` runs the browser test as a Mac, pressing ⌘P where it otherwise presses Ctrl+P.

The screenshots in `docs/screenshots` come from the browser test: run it with `PI_ROAM_SHOTS=<folder>` set and copy
the ones that changed.

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test               # the loop on a real Pi Roam server, a scripted model, GitHub left alone
npm run test:browser   # the app in Chromium against a scripted gh (set CHROMIUM_BIN)
```

`ROCKET_OFFLINE=1` leaves GitHub alone (checks read as passed, a merge is only recorded).
