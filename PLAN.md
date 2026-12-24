# PLAN.md — Rocket, rebuilt from first principles

Date: 24 Dec 2026 · Scope: v1 of the PRD ("Rocket, a software factory on Pi Roam — core loop")
Plugin: `rocket` in `/home/exedev/code/rocket` (rebuilt here from the PRD in `PRD.md`, version 1.0.0)

## 1. What I am going to change

The current `rocket` (v0.4.0) is a Capy-like workspace: bots, threads, personas, captains that spawn threads. None of
that is in the PRD. I am throwing that product away and rebuilding Rocket as the software factory:

- **Out:** bots, bot config, captain tools, thread lists, avatar rail, persona side panel, the Capy three-pane look.
- **In:** three kinds of things (`Task`, `Run`, `Miss`), seven stations enforced by tools, gates and one human-gate
  request, a server-owned queue (one run at a time), a run session on the sandbox machine per run, CI intake, and an
  operator console app with the PRD's screens (Queue, Run, Run log, Misses, Inbox, Rules).
- **Kept only as scaffolding:** the plugin id `rocket`, the workspace kind `rocket.launchpad` (the factory place, so
  the existing "Rocket" workspace opens the new app), the app id `rocket.app`, the SessionFrame embedding for the Run
  page's Chat/Changes tabs, and the build/test setup (`package.json`, biome, tsconfig, test runner).
- The old v0.4 code stays untouched in `/home/exedev/code/factory` as the snapshot; the Pi's plugin source now points at `~/code/rocket`. Changelog bumped.

The plugin stays thin: things hold state, the server owns the queue and the gates, the session's agents do the work,
and the console only reads state and sends actions. No attempt to be a general orchestrator.

## 2. First principles the build optimises for

1. Generation is cheap; verification is the product. Effort goes into gates, evidence, stamps and the human gate —
   not into a smarter prompt.
2. Every station is a check. A run moves forward only when the station's check passes.
3. The run page is the product. A medium-tier decision is one screen: done-when checks left, observed result right.
4. The diff sets the risk tier; the tier decides how much attention a PR gets.
5. Never weaken a check to reach green. Third failed self-verify round stops the run and hands it to a person.
6. Every revert is a miss; every miss asks for a constraint at the highest workable level, shipped as a normal task.
7. v1 is one task type end to end, one run at a time, and nothing else until 10 clean PRs.

## 3. Data model (things)

All in `contract.ts`; state in plugin thing-values with versions so later fields migrate cleanly.

### `rocket.project` (the tag)
A project is a **workspace of kind `rocket.project` under the launchpad**, not a free-form label: a task is tagged to a
project by living in that project's workspace. That gives tagging, permissions and nesting from Pi Roam's own things
layer for free, and every task/run/miss inherits its project (the owner path). Made in the app (or seeded from
`rocket.json` projects) with its fixed settings thing:

| Field | Meaning |
| --- | --- |
| `name` | Shows as the project tag on every card and in the rail |
| `repository` | The one repo its tasks name; also the allowlist for intake |
| `sandbox` | Machine id (never This device) + base folder |
| `model` | Model the run sessions start with |
| `protectedPaths` | Extra high-tier paths on top of the defaults (FR14) |
| `rulesPath` | Where the repo's review rules live on `main` |

### `rocket.task`
| Field | Meaning |
| --- | --- |
| `goal` | The intent, one paragraph |
| `doneWhen` | 1 to 3 observable checks (array of strings) — **validated at make**: 0 or >3 refused |
| `outOfScope` | One line, required |
| `repository` | Copied from its project (the one repo the task names) |
| `tier` | Set once a diff exists (from Run); shown for reference |
| `status` | `queued` → `active` → `done` / `stopped` |

- Ticks: people Editor may make/edit; agents at most **Viewer** (FR3: an agent cannot edit the checks it is graded on).
- Methods: `cancel` (only while queued), `requeue` (after stop).

### `rocket.run`
| Field | Meaning |
| --- | --- |
| `task`, `session`, `machine`, `model` | The task, the one Pi Roam session doing the work, where and with what |
| `station` | `spec` · `implement` · `self-verify` · `gates` · `review` · `human-gate` · `merged` · `stopped` |
| `round`, `failedRounds` | Self-verify rounds; a third failure stops the run (FR9) |
| `restated` | The agent's restatement of the done-when checks, saved at Spec (FR3) |
| `stamp` | How the commit was verified: `none` / `self-verified` / summary (FR8) |
| `evidence` | Per-check observed result, commands, output, screenshot | 
| `tier`, `tierRaisedBy` | low / medium / high; a second check can raise, never lower (FR12) |
| `pr` | Link + head SHA + base branch |
| `ci` | Last CI conclusion, checks, url |
| `review` | Reviewer rounds (≤3), findings fixed/answered (FR11) |
| `outcome` | `running`, `awaiting-human`, `merged`, `stopped`, `failed`, `reverted` |
| `cost`, `changesOpenedBy`, `startedAt`, `endedAt`, `revertedAt` | Run-log fields (FR16) and the high-tier read gate |

- Methods: `restateChecks`, `recordEvidence`, `finishSelfVerify` (stamps the commit), `openPr`, `recordCi`,
  `requestMerge` **(gated, parks)**, `setTier`, `recordReview`, `recordRoundFailure`, `markChangesOpened`,
  `revert` (one step, opens a Miss), `stop`.
- Ticks: the run's own session agents hold only the tools they need (via hooks); people at Editor answer and revert.

### `rocket.miss`
`sourceRun`, `whatWentWrong`, `level` (`architecture` · `types` · `lint` · `test` · `prose`), `constraintTask`
(the Task it shipped as), `proof` (how the constraint is shown to catch the miss), `status` (`open` → `constraint-made`
→ `resolved`). FR17: the Miss screen asks for the highest workable level, top down in that order.

### Requests, entries, config
- Request type `rocket.merge` — raised by the parked merge tool call; answer `{ allow }` + optional comment (the
  comment is sent into the session as the review comment; send-back blocks the call). **Answered by people only**
  (agents never count), shown under the call and in the Inbox. `notice: false` so settlement wakes the call.
- Request type `rocket.handoff` — third failed round / stopped run hands the run to a person.
- Entry kind `rocket.ci` — the CI card drawn in the transcript when the route posts a result.
- `rocket.json` — plugin config file (`defineConfigFile`): `projects` (name + repository + sandbox + model +
  protectedPaths, each kept as a `rocket.project` workspace), `ci.secretRef`, `runner`. Rules that live in the target
  repo (`main` branch) are read through the git adapter.

## 4. Stations — what enforces each

| # | Station | Enforcement in the plugin | FRs |
| --- | --- | --- | --- |
| 1 | Intake | Task make schema + server check: 1–3 non-empty done-when, out-of-scope, repo in allowlist. Queue is the list of `queued` tasks. | FR1 |
| 2 | Spec | Run session gets the task as its first input (authored by the plugin). `restateChecks` tool is the only way out of `spec`; checks must map 1:1 onto the task's checks; saved on the run; Task stays read-only to agents. | FR3 |
| 3 | Implement | One Pi Roam session per run, created by server code with the person as maker, location = scratch folder on the configured sandbox machine. Run start is refused unless the machine exists, is not This device, and the repo has a scoped credential. | FR2, FR4, FR5 |
| 4 | Self-verify | Run tools `recordEvidence` (one observed result per check + command/output/screenshot) and `openPr`. A `beforeTool` gate blocks `openPr` unless every check has an observed result, ≥1 command with output, and a screenshot. Commit stamp written by `finishSelfVerify` (default `none`). Third failure → run `stopped`, `rocket.handoff` request to the person, never retried with weakened checks. | FR6–9 |
| 5 | Gates | Plugin route `/x/rocket/ci` (HMAC with `ci.secretRef`) receives the existing runner's result and posts it into the session as a `rocket.ci` card via `SessionControl.send`; records conclusion on the run. Poll fallback against the git host when no public address. Rocket adds no checks. | FR10 |
| 6 | Review | Fresh-context subagent (subagents plugin) with read-only tools: reads diff against the task and the rules from `main`, returns findings; each finding fixed or answered; ≤3 rounds; findings saved on the run. | FR11 |
| 7 | Human gate | `requestMerge` tool is parked by a `beforeTool` gate: computes tier from the diff (paths + size), raises `rocket.merge` (low: settles on green; medium: evidence card; high: also requires `changesOpenedBy` to be set by opening the Changes tab). Parked with a Durable signal like the approval recipe; settlement allows → merge via git adapter, declines → comment into session + block. | FR12–14 |
| — | Merge / revert | Merge uses the repo-scoped credential; PR link, outcome, cost recorded. Revert is one action on the Run page: git revert + new PR, `revertedAt` set, a Miss opened. Server timer marks "reverted within 14 days" on the run log. | FR13, FR15, FR16 |
| — | Queue timer | Server-owned interval (no scheduler exists): when no run is active, pulls the oldest queued task and starts one run. A queued task cannot start while another run holds the runner. | FR2 |
| — | Misses | Miss screen + `makeConstraint` method: creates a normal Task at the chosen level; proof field must be filled to mark resolved. | FR17 |

## 5. Console (replaces the Capy-like app)

One app, one workspace anchor, left navigation, main area per screen. No bot rail, no avatars, no personas.

- **Board** (the landing screen — the kanban you asked for; the screenshot's shape, Rocket's data). One column per
  state, cards are Tasks with their current Run on them:
  `To do` (queued) · `In progress` (spec / implement / self-verify) · `In review` (gates / review / merging) ·
  `Waiting on you` (an open `rocket.merge` or `rocket.handoff` request) · `Done` (merged) · `Stopped` (collapsed).
  A card shows task id and title, project tag, station + what is happening ("reviewer round 2", "CI green"), tier
  dot, PR link + score (e.g. `#482 +1`), round `2/3`, time. Columns derive from Task + Run state, so the board
  never drifts from the run page. Filter by project (and search), the top strip shows the runner (free / busy with
  which run) and counts; clicking a card opens the Run. The left rail lists projects with their queued/active counts
  (workstreams) and the six screens below.

- **Queue** — task form (goal, 1–3 done-when rows, out-of-scope, repo), inline refusal when a check is missing or
  there are more than 3; runner status (free / busy with which run); queued tasks; Start / Cancel.
- **Run** (the product) — header: station stepper, round x/3, tier badge and what the tier asks of you. Left column:
  done-when checks. Right column: observed result for each check, then evidence (commands, output, screenshots), CI
  card, review findings. Tabs: **Chat** = embedded `SessionFrame`; **Changes** = Pi Roam's built-in Changes pane
  (opening it marks `changesOpenedBy`, which is what unlocks a high-tier approval). Merge request card: Approve /
  Send back with comment. After merge: one-step Revert.
- **Run log** — table of finished runs (task, model, cost, rounds, stamp, tier, outcome, reverted within 14 days);
  counts lead with reverts and rounds, not volume.
- **Misses** — list with "no constraint yet" clearly marked; choose level (architecture → types → lint → test →
  prose); turn into a task; add proof.
- **Inbox** — Pi Roam's own requests inbox, with Rocket's merge and handoff request cards.
- **Rules** — read-only view of `rocket.json` and the target repo's rules from `main`, with the file paths to edit.

## 6. File-level changes

- **Delete:** `bot-make.tsx`, captain `tools.ts` (spawn/list/send/stop), `contract.ts` bot kinds, bot/thread app
  components and CSS.
- **Rewrite:** `contract.ts` (Project workspace + settings, Task/Run/Miss, requests, entry, config), `server.ts` (kinds, queue timer, run start,
  merge/revert, CI route), `worker.ts` (run tools + hooks/gates + instructions), `web.tsx` (entry renderer, request
  forms, app registration), `messages.ts`, `README.md`, `CHANGELOG.md`, tests.
- **New:** `stations.ts` (pure state machine, unit-tested), `evidence.ts` (evidence rules), `gates.ts` (`beforeTool`
  hooks), `git.ts` (PR, merge, revert, rules-from-main, CI poll — the only host-specific code), `queue.ts`,
  `run-session.ts` (make session, first input, stop), `reviewer.ts`, `app/` (Board, Queue, Run, RunLog, Misses, Rules
  screens), `test/` (unit, server+test-model e2e, browser).

## 7. Order of work and milestones

**M0 — Spike (first, before any product code is relied on).** Fresh skeleton in the existing folder; prove on this
real Pi what the docs promise: the three kinds exist; the app mounts; server code makes a session on the sandbox and
the task input starts its agent with no page open; one Run tool + one `beforeTool` gate + one request answered by a
person in the Inbox; the `/x/rocket/ci` route posts a card into the session.
*Exit: a hand-made task starts a session on the sandbox and its result shows in the app.*

**M1 — Minimal loop.** FR1–7, FR9, FR10, FR16, human gate with every change treated as medium; queue + timer;
evidence, stamp, round stop; CI route; run log.
*Exit: 3 merged PRs, each with evidence.*

**M2 — Review and risk.** FR8, FR11–FR15: reviewer subagent, tiering by diff, low/medium/high gate, protected-path
high tier, one-step revert → Miss, run-log revert flag.
*Exit: 10 merged PRs, evidence on all, none reverted, each judged in under 5 minutes.*

**M3 — Learning loop.** FR17 Misses screen and constraint task with proof.
*Exit: one real miss turned into a constraint shown to catch it.*

## 8. Assumptions and open questions (need your call before M0 finishes)

1. **First target repository?** Required in `rocket.json`; with none, runs are refused. (PRD open question.)
2. **Sandbox:** this Pi currently has only "This device" as a machine. I need the sandbox as an SSH host or Radius
   machine. Until then runs are refused and tests use the test machine stand-in.
3. **CI delivery:** default **poll** the git host (no public address assumed); the webhook route is there when the Pi
   answers publicly.
4. **Credential:** a fine-grained token or SSH deploy key scoped to the one repository, kept as a `pi.secrets` ref.
5. **Screenshots:** verify the sandbox has a headless browser; if not, add one there (still screenshots + output,
   never a live preview URL — SSH hosts cannot forward ports).
6. **High-tier paths default:** auth, secrets, CI workflows, migrations, review rules/config, sandbox boundary —
   plus config's `protectedPaths`. "Touches rules/gates/CI" is always high.
7. **Beside the current orchestrator** (Rocket only touches PRs it opened), unless you say otherwise.
8. Not in v1 (from the PRD, kept out on purpose): parallel runs, other triggers, second reviewer/scorers,
   self-editing definition, extra verifiers, dashboards.

---

## Built (24 Dec 2026) — what shipped in 1.0.0

- Rebuilt in `~/code/rocket` (plugin `rocket` 1.0.0, loaded on this Pi): `contract.ts`, `logic.ts`, `server.ts`,
  `worker.ts`, `web.tsx`, `rocket-app.tsx` + `rocket-app.module.css`, `git.ts`, `messages.ts`, `test/rocket.test.ts`,
  `test/browser.test.ts`. `npm run check`, `npm test` (6 pass) and the browser test (1 pass) are green.
- Implemented: Task/Project/Run/Miss kinds with validation; queue + server timer (one run at a time); one run session per
  task on the project's sandbox machine (This device refused unless the project allows it); `rocket__run` tools for
  spec restatement, evidence per check, commands/output, screenshot, stamp, gated `openPr` (no evidence, no PR), CI
  route `POST /x/rocket/ci` posting a CI card into the session, fresh reviewer session for up to 3 rounds, gated
  `requestMerge` raising a people-only `rocket.merge` request in the Inbox (low merges on green, medium shows checks +
  observed results, high also needs the run page's Changes tab opened), send-back posts a review comment into the
  session, one-step revert creates a Miss, Misses ask for a level + constraint task + proof, Board kanban, Queue, Run,
  Run log, Rules (projects), Inbox link.
- Changes from the plan above, made while building: Project is a `rocket.project` thing tagged by `project` id on a Task
  (not a workspace); project settings are set on the Rules screen (no `rocket.json` file yet); the reviewer is a fresh
  Pi Roam session on the same sandbox machine rather than a subagent of the run session; CI polling fallback and
  git-host revert are not built (the agent opens PRs in the sandbox, Rocket merges with `gh pr merge` unless
  `ROCKET_OFFLINE=1`); the revise-after-send-back path goes back through implement and a new review round.
