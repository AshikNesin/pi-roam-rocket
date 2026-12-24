# Rocket

Repository: [AshikNesin/pi-roam-rocket](https://github.com/AshikNesin/pi-roam-rocket).

Rocket is a software factory on Pi Roam: a written task becomes a verified, risk-tiered pull request. Pi Roam's
agents are the generator; everything around them is verification. Version 1 runs one task at a time, through seven
stations, with no way to skip a check.

## The loop

1. **Intake** — a task has a goal, 1 to 3 observable done-when checks and an out-of-scope line. A task with no check
   or more than 3 is refused. Tasks queue.
2. **Spec** — the run's session restates the done-when checks (`rocket__run__restate`); agents can never edit the
   task.
3. **Implement** — one Pi Roam session per run, on the project's sandbox machine, with credentials scoped to the
   project's one repository.
4. **Self-verify** — the agent records one observed result per check, a command with output and a screenshot, then a
   verification stamp (`rocket__run__recordCheck`, `recordCommand`, `recordScreenshot`, `selfVerified`).
5. **Gates** — the existing CI on your runner posts `POST /x/rocket/ci` with `{ run, status: "passed" | "failed",
   url? }` (header `x-rocket-secret` when `ROCKET_CI_SECRET` is set); the result is posted into the session as a CI
   card. Rocket adds no checks.
6. **Review** — a fresh-context reviewer session reads the diff against the task and the repo's rules on main
   (`rocket__run__reportReview`); findings are fixed or answered with `rocket__run__answerFinding`, at most 3 rounds.
7. **Human gate** — `rocket__run__requestMerge` is parked by a gate: low tier merges on green, medium raises a merge
   request showing the evidence, high tier additionally needs the Changes tab opened on the run page first. The
   request is answered by a person in their Inbox (Approve / Send back with a review comment). An agent cannot
   answer it.

A failed round goes back to implement. A third failed round stops the run for a person; checks are never weakened.

## Things

- **Rocket** (workspace kind `rocket.launchpad`) — the factory place; opens with the Rocket app.
- **Project** (`rocket.project`) — the tag: repository, sandbox machine, model, extra high-tier paths, rules path.
- **Task** (`rocket.task`) — goal, done-when checks (1 to 3), out of scope, project, status.
- **Run** (`rocket.run`) — station, round, restated checks, evidence, stamp, tier, PR, CI, findings, outcome, cost,
  reverted-at.
- **Miss** (`rocket.miss`) — source run, what went wrong, level (architecture → types → lint → test → prose),
  constraint task, proof.

## The console (`rocket.app`)

- **Board** — kanban: To do, In progress, In review, Waiting on you, Done (Stopped collapsed). Filter by project;
  runner status in the rail.
- **Queue** — write a task (the form refuses no check or more than 3), start a run, cancel a queued one.
- **Run** — the product: done-when checks left, observed result right, evidence, CI, review findings, Chat and
  Changes tabs (the built-in session frame), one-step Revert after merge.
- **Run log** — counts lead with reverts and rounds; one row per finished run.
- **Misses** — turn a revert into a constraint at the highest workable level; the constraint ships as a normal task.
- **Rules** — projects (repository, sandbox machine, model, high-tier paths), the tier rule, and the CI webhook.

## An agent tool for a run

Namespace `rocket__run` (code mode): `restate`, `recordCheck`, `recordCommand`, `recordScreenshot`, `selfVerified`,
`openPr` (gated on evidence), `requestReview`, `answerFinding`, `reportReview` (reviewer only), `requestMerge`
(gated), `failRound`.

## GitHub

First-class GitHub support through the host's `gh` CLI: the Rules project form suggests repositories from the
signed-in account (owner only, read-only fixed GETs, cached 10 minutes, visibility + description shown); CI can be
posted to `POST /x/rocket/ci` or polled from the PR's checks; merging uses `gh pr merge` (set `ROCKET_OFFLINE=1` to
record steps without the host). Sign in on the Pi with `gh auth login` (or `GH_TOKEN`) for suggestions and merges.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```
