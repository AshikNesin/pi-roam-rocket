# Rocket

A minimal software factory for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam). You say what to
build; an agent builds it and opens a pull request, a second agent with fresh eyes reviews it, and you merge.

Repository: [AshikNesin/pi-roam-rocket](https://github.com/AshikNesin/pi-roam-rocket).

## Use it

1. Open the **Rocket** app (the app switcher, or `/?app=rocket.app`).
2. Type what should be built and the repository (`owner/name`). Press Enter.
3. When the task turns green ("Ready for you"), read the **Diff** tab and press **Merge**.

That is the whole loop. Around it:

- **Home** has the composer, what is ready for you, what is working, and a card per project (a repository). A card
  starts the next task in that project, so it needs only its goal.
- **Feed** lists the tasks that wait for a decision, with Merge on the card, then the ones still moving, with Stop.
- **The sidebar** sorts every task by where it stands: Needs you, Working, and Merged (folded). Search it, or narrow it
  to one project. `N` starts a task and `/` searches from anywhere.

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

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test               # the loop on a real Pi Roam server, a scripted model, GitHub left alone
npm run test:browser   # the app in Chromium against a scripted gh (set CHROMIUM_BIN)
```

`ROCKET_OFFLINE=1` leaves GitHub alone (checks read as passed, a merge is only recorded).
