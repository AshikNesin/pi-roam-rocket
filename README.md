# Rocket

Rocket is a plugin for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam). You type what you want
changed in a GitHub repository. One agent makes the change and opens a pull request, a second agent reviews it, and
you merge.

[![Rocket demo](docs/demo/poster.jpg)](docs/demo/rocket.mp4)

## Install

You need:

- Pi Roam 1.11 or later (Node 26.15.1 or later), with a model provider set up.
- [`gh`](https://cli.github.com) signed in (`gh auth login`) on the Pi's host and on the machine its sessions run on.
  The agents use it to clone, push and open pull requests. The server uses it to read checks and diffs and to merge.

```sh
pi-roam plugin install git:github.com/AshikNesin/pi-roam-rocket --yes
```

Then open the **Rocket** app from Pi Roam's app switcher, or go to `/?app=rocket.app`.

## Build a change

1. On **Home**, pick a repository and type what should be built. Press Enter.
2. Wait. The task moves through Building and In review by itself.
3. When it says **Ready for you**, read the **Diff** tab and press **Merge**.

![Home: the composer, what needs you, and a card per project](docs/screenshots/home.webp)

The repository field completes from the repositories the Pi's `gh` sign-in can reach. Only the Pi's owner gets that
list; anyone can type a name as `owner/name`. Files can be attached with **+**, by pasting or by dropping them on the
composer. The model is chosen at the right under the composer.

What happens after you press Enter:

```text
goal ──▶ Building ──done──▶ In review ──pass──▶ Ready for you ──Merge──▶ Merged
            ▲                    │
            └───── findings ─────┘
```

- **Building.** A Pi Roam session clones the repository, makes the change with tests, runs the repository's checks,
  opens a pull request and waits for its CI.
- **Done.** The builder says it is done by calling a tool. The server then asks GitHub for the pull request's checks
  and refuses while they are failing or still running. It also refuses until the builder lists what it checked.
- **In review.** A new session, which has not seen the builder's conversation, reads the pull request against the goal.
  It must review the latest commit. Its findings go back to the builder. After 3 rounds the task comes to you with the open findings shown.
- **Merge.** Only a person can merge. An agent cannot, and a builder cannot review its own work. If someone pushed after
  the review, GitHub refuses the merge.

![A task's diff with Merge](docs/screenshots/diff.webp)

### Proof

Each task has a Proof page with its own address. It shows:

- Screenshots and recordings the agents took of the change working.
- What the builder ran, what came out, and what it did not test.
- GitHub's checks by name, or that the repository has none.
- Every review round: the verdict, what the reviewer checked, and its findings.

What the agents checked is their own report. The checks come from GitHub.

![A task's Proof page](docs/screenshots/proof.webp)

## Quick tasks

For small things that do not need a review: a question about the code, a rename, a one-line fix, or something with no
repository at all.

Press **Quick** (the bolt under the composer) before you send. Then:

- The agent does it directly and comes back. Nobody reviews and there is nothing to merge in Rocket.
- If it changed code, it is told to open a pull request and not merge it. You merge that on GitHub. When its last
  words name that pull request, Rocket shows its status on the thread and in the sidebar.
- When its turn ends, the task says **Your turn** with what the agent said. Reply to continue, or press **Done**.
- The repository is optional. Tasks without one are listed under **Scratch**.

![A quick task](docs/screenshots/quick-task.webp)

## Projects

A project is a repository you have tasks in, plus **Scratch** for quick tasks without one.

**A project's page** has the conversation in the middle (the composer for a new thread, or the open thread's chat) and,
at the right, the repository's GitHub link, the project's threads and its instructions. Open it from the **Projects**
tab in the sidebar or from the project's card on Home. To open a repository you have no tasks in yet, use **Add a
project** under the Projects tab. A project is only remembered once it has a task or instructions.

![A project's page](docs/screenshots/project.webp)

**Instructions** are text you write once per project: how to run and test it, conventions, what to leave alone. Every
new task in that project gets them along with its goal. They are stored on the Pi, not in the repository; the
repository's own `AGENTS.md` or `CLAUDE.md` is still read by the agent. Only the Pi's owner can edit them, on the
project's page or under **Settings → Projects**.

## When a task needs you

Whenever a task needs a person, Rocket raises a Pi Roam request for it:

- **Ready to merge** (`rocket.merge`): shows the review verdict, what was checked, what was not, and GitHub's checks,
  with **Merge**, **Request changes** (with feedback for the builder), and links to the task and pull request.
- **Waiting on you** (`rocket.question`): when an agent ended its turn without handing over (a question, a quick task
  coming back, or a failed turn), formatted with a reply box (and **Done** for quick tasks, or **Stop**).
- **Stopped** (`rocket.stopped`): shows why it stopped, with a reply box to pick it up again (and **Done** for quick
  tasks).

Each request shows in **Pi Roam's own Inbox** (with its badge) without Rocket open, and in **Rocket's Inbox** with
**Waiting for you** and **Closed** tabs — one source of truth. Only people who may act on the task (`editor` or above)
are asked or can answer.

![A task waiting on its person](docs/screenshots/waiting.webp)

Ways to find out without watching:

- Pi Roam's own Inbox and badge, even when Rocket is closed.
- The count on **Inbox**, in the status line and in the browser tab's title.
- **Notify me** in the status line turns on browser notifications. They work while a Rocket tab is open.
- [Pushover](https://pushover.net) reaches your phone with nothing open. Under **Settings**, the Pi's owner enters a
  Pushover user key and an application's API token. The Pi's host must be able to reach `api.pushover.net`. The keys
  are stored on the Pi and not shown again.

## The rest of the app

| Where | What it is |
| --- | --- |
| **Inbox** | Pi Roam's own requests (**Waiting for you** and **Closed**), opening the request's form beside the list so you can merge, request changes, reply or resume in one place. |
| **Board** | Every task in a column: Waiting on you, Building, In review, Ready to merge, Merged. |
| **Sidebar** | **Threads** lists tasks by state: what needs you, what is working, merged. **Projects** lists them by repository. A task with a pull request has a small icon coloured by GitHub's status of it. |
| **Search** | `/` filters the sidebar. ⌘P or Ctrl+P opens a palette that jumps to any task, page or project. `N` starts a new task. |
| **Settings** (the gear) | Tabs for General, Projects, Automations, Stats and API. |
| **Automations** | Start a task on a schedule: daily or on weekdays at a time, or every few hours. Each run is an ordinary task that you merge. |
| **Stats** | Tasks, merges, how often the first review passed, median time to merge, and tokens and cost, in total and per project. |

A working task shows what its session is doing right now (for example "Running npm test") wherever it is listed.

When a task has a pull request, its open thread shows `#123` and GitHub's status of it (`Waiting for review`,
`Failing`, `Merged` and so on). A press opens the pull request; resting on it shows the title and the checks. On a
narrow screen the icon and the number stay. This is GitHub's status, beside Rocket's own Building, In review, Ready
for you and Merged. The first that fits shows: Merged or Closed, Failing, Conflicts, Changes requested, Checks
running, Draft, Waiting for review, Approved, Open. A quick task shows one too when its agent named a pull request of
its repository. Rocket reads GitHub when the task is shown and when the agent's turn ends, then while the page is
visible; more often while checks run; not once the pull request is merged or closed. A failed read leaves the last
status and does not break the page. Only people who can read the task see this, and only of that task's pull request.

Rocket draws the whole window, so Pi Roam's own top bar and account menu are hidden while it is open. Light or dark
follows Pi Roam's Theme setting.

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

When a newer Rocket is out, the Pi's owner sees **Update available** at the right end of the status line. Pressing
**Update** installs it and reloads the page. **Settings** shows the version you run, with **Check for updates**.

A Rocket installed at a fixed version or from a folder can't be updated with a press; Settings shows the command.

Rocket looks when you open it and every ten minutes while it is open. Turning off "Check automatically" on Pi Roam's
Plugins page stops that.

## HTTP API

The API is at `/x/rocket/v1` on your Pi. The Pi's owner makes keys under **Settings → API**. A key is shown once and
only reaches the tasks of the place it was made in. A `read` key cannot change anything; a `write` key can.

```bash
curl https://your-pi.example/x/rocket/v1/tasks \
  -H "Authorization: Bearer $ROCKET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"goal": "Add a health check endpoint.", "repository": "acme/shop"}'
```

| Endpoint | Key | What it does |
| --- | --- | --- |
| `GET /tasks` | read | Lists tasks, newest first. `?repository=owner/name` limits it to one project. |
| `POST /tasks` | write | Starts a task: `{ goal, repository }`. With `quick: true` the repository is optional. |
| `GET /tasks/:id` | read | Reads one task, with its proof. |
| `POST /tasks/:id/reply` | write | Sends `{ text }` to the task's agent. |
| `POST /tasks/:id/merge` | write | Merges a ready task's pull request. Closes a quick task. |
| `POST /tasks/:id/stop` | write | Stops a task's sessions. |
| `GET /projects` | read | Lists projects with their instructions and task counts. |
| `POST /projects` | write | Sets a project's instructions: `{ repository, instructions }`. Empty text removes them. |
| `GET /stats` | read | The numbers on the Stats page. |
| `GET /automations` | read | Lists automations. |
| `POST /automations/:id/run` | write | Runs an automation now. |

A success answers `{ "data": … }`. A failure answers `{ "error": { "code", "message" } }` with a 4xx status.

## MCP

Rocket is also an MCP server at `/x/rocket/v1/mcp`, so another agent can start and follow tasks. It uses the same API
keys, sent as a bearer token:

```bash
claude mcp add --transport http rocket https://your-pi.example/x/rocket/v1/mcp \
  --header "Authorization: Bearer $ROCKET_KEY"
```

Tools: `list_tasks`, `get_task`, `start_task`, `reply_to_task`, `merge_task`, `stop_task`, `get_stats`,
`list_projects`, `set_project_instructions`, `list_automations`, `run_automation`. A `read` key is refused the tools
that change something.

Limits:

- It speaks MCP's streamable HTTP transport and answers each request as JSON. There are no sessions and no event
  stream, so clients that only support the older SSE transport cannot connect.
- There is no OAuth sign-in. The client must be able to send a header.

## Limits

- GitHub only, through `gh`.
- A project is one repository. It has no separate name and cannot span several repositories.
- Each task is its own conversation. There is no project-wide chat or memory beyond the project's instructions.
- A project's instructions reach new tasks only, not ones already running.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test               # the server on a real Pi Roam test server with a scripted model; GitHub is not called
npm run test:browser   # the app in Chromium against a scripted gh (set CHROMIUM_BIN)
```

The pictures in `docs/screenshots` are stills from [`scripts/demo`](scripts/demo/README.md).

Options for the browser test:

| Variable | Effect |
| --- | --- |
| `PI_ROAM_SHOTS=<folder>` | Saves screenshots there. |
| `ROCKET_THEME=dark` or `light` | Sets Pi Roam's theme choice. |
| `ROCKET_DARK=1` | Runs on a device that prefers dark. |
| `ROCKET_MAC=1` | Runs as a Mac, pressing ⌘P instead of Ctrl+P. |

`ROCKET_OFFLINE=1` makes the server leave GitHub alone: checks read as passed and a merge is only recorded.

| File | What it holds |
| --- | --- |
| `contract.ts` | The task kind and the remote contracts. |
| `server.ts` | The build and review loop, the agents' prompts, and the HTTP API. |
| `mcp.ts` | The MCP tools and JSON-RPC answers. |
| `factory.ts` | Stored data: automations, API keys, project instructions, Pushover. |
| `worker.ts` | The two tools the agents call. |
| `evidence.ts` | The screenshots and recordings kept for each task. |
| `github.ts` | Every call to `gh`. |
| `status.ts` | A pull request's status from GitHub's answer, and when to ask again. |
| `draw-diff.mjs` | Draws a pull request's diff with [Diffs](https://diffs.com) (`@pierre/diffs`). |
| `app.tsx`, `views.tsx`, `proof.tsx`, `palette.tsx`, `repo-picker.tsx`, `pull.tsx` | The app's pages. |
| `update.ts`, `update-notice.tsx` | Whether a newer Rocket is out, and how this Pi gets it. |
| `said.tsx`, `words.ts` | What an agent wrote, as formatted text and as plain text. |
| `app.module.css` | Its styles. |

Changes are listed in [CHANGELOG.md](CHANGELOG.md).
