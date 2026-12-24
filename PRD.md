# PRD: Rocket, a software factory on Pi Roam (core loop)

Dec 24, 2026 · @Ashik Nesin

## Summary
Rocket is a closed loop that turns a written task into a verified, risk-tiered pull request, with Pi Roam’s agents as the generator and everything around it as verification. Version 1 runs one task type end to end, one run at a time, and adds nothing else until that loop has merged 10 clean PRs.
• Problem. Agents produce code faster than anyone can check it. Slop is what ships when generation outruns verification.
• Bet. Quality comes from verification capacity, fast feedback and taste encoded as constraints. The build effort goes into verifiers and the loop, not into a smarter generator.
• Shape. Seven stations: intake, spec, implement, self-verify, gates, review, human gate. Every miss after merge becomes a constraint.
• Prototype. The operator console prototype walks the same loop with sample data.
Platform. Rocket is a plugin for Pi Roam: an app in your own Pi, with tasks, runs and misses as things, and each run as a session whose agents work on a sandbox machine.

## Goals, non-goals and success metrics
Version 1 succeeds when a written task becomes a PR you can judge in under 5 minutes, and none of the first 10 merged PRs is reverted.

### Goals
• A task cannot start without 1 to 3 observable done-when checks.
• Every PR carries evidence that the agent ran the real app through the changed journey.
• The diff sets the risk tier, and the tier decides how much of your attention a PR gets.
• Every run is logged, and every revert becomes a miss that asks for a constraint.

### Non-goals for v1
• More than one run at a time.
• Triggers other than a task you wrote: no alerts, no PR-comment rework.
• A second reviewer, adversarial review or scorers.
• A Rocket that edits its own definition.

### Metrics
Metric | v1 target | Role
--- | --- | ---
Human minutes per PR | Under 5 on low and medium tiers | Primary
Reverts within 14 days | 0 of the first 10 merged PRs | Guardrail
Rounds to green | 3 or fewer, else the run stops | Guardrail
PRs merged with evidence attached | 10 of 10 | Exit criterion
Cost per merged PR | Recorded, no target yet | Baseline

## Core loop
Rocket v1 is seven stations and one learning loop. A run moves forward only when its station’s check passes.

A failed self-verify sends the run back to implement, and a third failure stops it. A revert after merge feeds the learning loop, which strengthens the gates.

| Station | What it does | Failure it prevents | v1 version |
| --- | --- | --- | --- |
| 1 Intake | Turns your intent into a task | Building the wrong thing | A form: goal, done-when, out of scope |
| 2 Spec | Agent restates the checks before coding | Grading against its own misunderstanding | Restated checks saved on the run |
| 3 Implement | Writes the change in isolation | Blast radius, leaked secrets | One session on a sandbox machine |
| 4 Self-verify | Runs cheap checks and the real app | Wasting your attention on catchable errors | Verify skill, evidence, commit stamp |
| 5 Gates | Blocking checks the agent cannot argue with | Regressions, the lazy path to green | Types, lint, tests, build on your runner |
| 6 Review | Fresh-context reviewer reads the diff against intent | Logic bugs the gates cannot express | One reviewer, 3 rounds, rules read from main |
| 7 Human gate | Spends your attention by risk tier | Rubber-stamping and bottlenecks | Low merges on green; medium shows evidence; high needs the code read |

## Functional requirements
P0 is the minimal closed loop. P1 completes v1. Nothing else is in scope.

ID | Area | Requirement | Priority
--- | --- | --- | ---
FR1 | Intake | A task has a goal, 1 to 3 observable done-when checks and an out-of-scope line. Rocket rejects a task with no check or more than 3. | P0
FR2 | Intake | Tasks queue. One run at a time; a queued task cannot start while another run holds the runner. | P0
FR3 | Spec | Before coding, the agent restates the done-when checks. The agent cannot edit them. | P0
FR4 | Implement | Each run is one Pi Roam session. Its agents work on a sandbox machine and never on This device. | P0
FR5 | Implement | Credentials are scoped to the one repository the task names. No production access. | P0
FR6 | Self-verify | The agent runs the cheap checks, boots the app and drives the changed journey before it opens a PR. | P0
FR7 | Self-verify | Evidence is saved on the run: commands, output, a screenshot, and one observed result per done-when check. No evidence, no PR. | P0
FR8 | Self-verify | Each commit carries a stamp of how it was verified, including “none”. | P1
FR9 | Self-verify | A third failed round stops the run and hands it to you. Rocket never weakens a check to reach green. | P0
FR10 | Gates | Rocket receives the result of your existing CI on your own runner and posts it into the session. It adds no checks of its own in v1. | P0
FR11 | Review | One reviewer with fresh context reads the diff against the task. Its rules are read from the main branch. Every finding is fixed or answered, in 3 rounds or fewer. | P1
FR12 | Risk tier | The diff sets the tier: low, medium or high. A second check can raise it and never lower it. | P1
FR13 | Human gate | Low merges on green. Medium shows you the evidence. High requires you to open the Changes pane first. The gate is a request in your Inbox that parks the agent’s merge call, and sending back is a review comment. An agent’s approval never counts as yours. | P0 for medium, P1 for the rest
FR14 | Human gate | A change that touches review rules, gates or CI workflows is always high tier. | P1
FR15 | Merge | You can revert a merged run in one step from its page. A revert creates a miss. | P1
FR16 | Run log | One record per run: task, model, cost, rounds, stamp, tier, outcome, reverted within 14 days. | P0
FR17 | Misses | Each miss asks for a constraint at the highest workable level: architecture, types, lint, test, then prose. The constraint ships as a normal task. | P1

## Risk tiers
Tier | Examples | What you do
--- | --- | ---
Low | Docs, copy | Nothing; it merges on green
Medium | App code | Check the evidence against the done-when checks
High | Auth, secrets, CI workflows, migrations, the sandbox boundary | Read the code, then approve

## How Rocket sits on Pi Roam
Rocket is one Pi Roam plugin, and every station of the core loop maps to a documented plugin capability.

Rocket needs | Pi Roam gives | Where it is documented
--- | --- | ---
A repository for Rocket itself | pi-roam plugin new scaffolds a plugin with a contract, server, page and tests; Apply reloads it with no restart | docs/writing-plugins.md
Task, Run and Miss | Kinds of things with state, methods, per-role ticks, events, a store and migrations | docs/plugins.md §2 and §3
The console | An app that draws the whole main area, and a workspace kind that opens with it | Recipe “I want an app”
Start a run with no person at the keyboard | Server code makes a session with a model and a location, then places the task as its first input, authored by the plugin | Recipes “make a session and send it an input” and “put an input in front of a session’s agent from server code”
Run on the sandbox, not the host | A session’s location is a folder on a machine; SSH hosts are machines; a project fixes folder, machine and model for its sessions | plugins/coding, plugins/ssh, docs/sessions.md
Evidence and round reports | Agent tools on a kind, called by the session’s agents | Recipe “I want an agent tool for my kind”
Rules the agent cannot talk its way past | A hook before each tool call that passes, blocks or parks it | Recipe “I want a gate on my kind’s tool”
The human gate | A parked call raises a request that only people at a set role can answer; it shows under the call and in the Inbox | Recipe “I want a person to approve an agent’s tool call”
Reading the code, sending it back | The built-in Changes pane: the stack from the base branch, diffs, and line comments sent to the agent | plugins/vcs
A fresh-context reviewer | Subagents with their own conversation, model and tools | plugins/subagents, docs/sessions.md
CI results in the loop | A plugin HTTP route under /x/<plugin>/ receives the webhook and posts it into the session as a CI card | docs/plugins.md §5, recipe above
Agents cannot edit tasks or rules | A session’s agents are Editor of their own session and at most Participant above it | docs/pi-roam.md, ticks recipes
Rules as code in git | A plugin config file, with things kept from its entries | docs/writing-plugins.md §5

## Limits that shape the design
• No preview links from the sandbox. Port forwards work on This device and Radius machines; an SSH host cannot forward. Evidence from the sandbox is screenshot files and command output, not a live URL.
• Requests are raised by people or agents, not by server code. The merge gate is therefore a parked agent call, which is also what makes it impossible for the agent to skip.
• A session needs a person as its maker. Runs are made on your behalf.
• No scheduler. Rocket’s server keeps its own timer to pull the next queued task.
• CI must reach the Pi. A webhook needs the Pi to answer on a public address; otherwise Rocket polls the git host.
• Experimental platform. Pi Roam says so itself, and its docs mark some parts as planned.

Outside the Pi: the git host holds the PRs, and your self-hosted runner runs the gates. Rocket reads their status and does not replace them.

## Data model
Thing | Fields
--- | ---
Task | Goal, done-when checks (1 to 3), out of scope, repository, tier, status
Run | Task, session, machine, model, round, verification stamp, evidence, tier, PR link, outcome, cost, reverted-at
Miss | Source run, what went wrong, chosen level, constraint task, proof it catches the miss

## Operator console
The console has six screens: the four below, an Inbox for merge requests and a Rules page for the config file. A run also has Chat and Changes tabs, which are Pi Roam’s own transcript and review pane.

| Screen | What you do there | What it must make obvious |
| --- | --- | --- |
| Queue | Write a task, see what is waiting, start a run | Whether the runner is free, and that a task with no check is refused |
| Run | Follow one run through the stations, read its evidence, approve or send back | Which station it is at, which round, and what your tier asks of you |
| Run log | See finished runs and the counts | Reverts and rounds, not volume |
| Misses | Turn a revert or correction into a constraint | Which misses still have no constraint |

The run page is the product. A medium-tier decision should take one screen: the done-when checks on the left, the observed result for each on the right.

## Milestones
Four milestones, each gated by an exit criterion and not by a date.

Milestone | Scope | Exit criterion
--- | --- | ---
M0 Spike | Scaffold the plugin and prove on a real Pi what the docs describe: the three kinds, the app, a session made by server code on the sandbox, one tool gate and one request | A hand-made task starts a session on the sandbox and its result shows in the app
M1 Minimal loop | FR1 to FR7, FR9, FR10, FR16, and the human gate with every change treated as medium | 3 merged PRs, each with evidence
M2 Review and risk | FR8, FR11 to FR15 | 10 merged PRs, evidence on all, none reverted, each judged in under 5 minutes
M3 Learning loop | FR17 | One real miss turned into a constraint that is shown to catch it

## Later
Everything below waits until M2’s exit criterion is met. Each item is added one at a time, after the manual step it replaces has been noticed.

Deferred | Why it waits
--- | ---
Parallel runs | Parallelism is the reward for verification; it needs the stamp and an eval set first
Triggers from alerts and PR comments | Every trigger is an accelerator; the brakes come first
End-to-end tests in CI, property tests, mutation tests, formal models | Harder verifiers are worth adding once the loop shows which misses recur
Test-hygiene lint and judged lint on changed code | Same: driven by real misses
Security review as a standing routine | A separate blocking reviewer comes after the first one is tuned
Eval set built from reverts, weekly scorers | Needs a history of runs to score
Dashboard, and tiers that tighten when reverts rise | Needs enough runs for a rate to mean something
Merge queue, feature flags, staged rollout | Depends on the target repository’s deploy path
Rocket proposing changes to its own definition | Last, and always behind a human approval

## Risks and open questions
The largest risk is the platform: Pi Roam describes itself as experimental, and M0 exists to find out early what a plugin can and cannot do.

### Risks
• Plugin API limits. The docs describe everything the core loop needs, but none of it has been run yet. M0 builds the scaffold and proves each capability on a real Pi.
• Gamed verification. An agent can satisfy a weak check. Mitigations in v1: you write the done-when checks, the agent cannot edit them, evidence is per check, and reverts feed misses.
• A factory that builds itself. Rocket is judged by product shipped in the target repository, not by work on Rocket.
• Platform churn. Keep Rocket’s own logic thin and its things simple, so a Roam change costs little.

### Open questions
[ ] Which repository is Rocket’s first target?
[ ] Does Rocket replace your current orchestrator for coding work, or run beside it?
[ ] Is the sandbox VM set up as an SSH host in your Pi, and does the machine rule let a session’s agents work there?
[ ] Does a session made by server code start working with nobody’s page open? The docs say the first input starts the worker; M0 confirms it.
[ ] Can your runner reach the Pi for a webhook, or does Rocket poll the git host?
[ ] Which credential opens the PR, and how is it scoped to one repository?
[ ] Does the sandbox have a browser for screenshot evidence?
[ ] Which paths are high tier in the first repository?

## Sources
• Pi Roam overview, Earendil docs, last updated 21 Dec 2026.
• Building a Quality Software Factory (No Slop): First Principles Guide, your research note dated 25 Nov 2026, for the principles, stations and tiers.
