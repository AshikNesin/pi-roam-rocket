# Projects, rebuilt: a coordinator per project

Status: **done. Decisions settled (§10), approved; phases 1-2 in 2.26.0-2.27.0, phase 3 reach in 2.28.0-2.31.0 (Home quick start 2.30.0, `rocket.task` retired 2.31.0), phase 4 polish in 2.29.0-2.30.1. Follow-up 2.32.0-2.33.0, after Claude Code on the web: threads without a project (Home's **No project** → the quick project), every thread by repository on the Inbox, and the latest threads in the sidebar.**

## 1. What we want

A project is one long-running conversation with a **coordinator**: an agent that keeps track of a stream of
related work for you. You talk to it and it does three things:

- answers quick things itself;
- turns real work into **threads**, which do it in the background, the way the project's workflow says (§5.2);
- reports back when a thread finishes, gets stuck, or needs you.

You don't manage tasks; you talk to the project. That is the whole idea. Everything below serves it.

A project has:

| Part | What it is |
| --- | --- |
| Name, icon, colour | How you find it. |
| Instructions | Up to 16,000 characters, given to the coordinator and to every thread. |
| Global instructions | Owner-wide standing words set in **Settings → General**, given to every project's sessions as their own prompt section. |
| Models | One for the coordinator, one default for threads (plus reasoning level). |
| Workflow | How threads work: just do what was asked (the default), or with a pull request, a reviewer and merge rules. |
| Memory | Notes the project keeps: ones you write, ones the agents save as they learn. |
| Repositories | Usually one; more when the work spans them. |
| Connections | Whether it may message other projects, and whether they may message it. |

## 2. Research

### 2.1 Claude Code projects (claude.ai/code), studied live in your account

**Layout.** There are three columns:

- **Sidebar:** New, Search, Projects, Scheduled, then Pinned and Recents.
- **Middle:** the coordinator chat. Its header shows the project's icon and name, plus `…`, notifications and
  settings. The composer says "Ask Claude a question or start a task…".
- **Right pane:** tabs **Threads** and **Context**, and `+` for another tab.
  - **Threads** has a search field, an Artifacts strip, then threads grouped by state ("Idle · 5", "Resolved · 125").
    Each row shows the title, a one-line latest report, PR chips and an age.
  - **Context** shows the Instructions card, a Pinned drop zone and the project's files.
  - Opening a thread swaps the list for it: Back, its title, its messages, a "Reply in thread" composer, and when it
    is done, "This thread is resolved · Reopen".

**The coordinator's chat.** Your messages are bubbles. The coordinator answers in plain text. A thread it starts or
updates shows as a small linked line, "↳ 💬 Auto-discover tiny-ai-gateway on tailnet ••••". The dots animate while
the thread works, and a check shows once it is resolved. It posts reports on its own ("…merged in PR 1012 and groot
PR 238"), with PR chips inline. Decisions come as **cards**, for example "Merge PR 896 into main now, before CI
finishes?" with a "Merge now" button. When something is learned, a card says "Updated project memory".

**Projects page** (`/code/projects/browse`):
- Header: Search, Sort, and a split button: **New project** ▾ (and "Start from repository").
- Sections **Pinned** and **Other projects**, laid out as two-column cards (icon in its colour, name, last activity).

**What the API tells us** (read-only calls, made by the page itself):
- A project is a `channel`. It has a name, icon and colour, a coordinator session (`overview_session_id`),
  `memory_enabled`, `thread_count`, `needs_attention_thread_count`, notification choices, and `visibility`.
- Its `config` holds:
  - `channel_session_model` (the coordinator), and `default_model` and `default_effort_level` (threads);
  - `system_prompt_addendum` (the instructions; 32 KB cap) and `default_source_urls` (the repositories);
  - `memory_enabled` and `use_account_memory`;
  - `cross_project_switches` (`reads_from_elsewhere_enabled`) and `project_messaging_enabled`;
  - `mcp_servers`, default skills and plugins, and `limit_auto_continue`.
- A thread is a timeline message with its own reply thread. It carries `thread_status` (idle, working, resolved),
  `bound_sessions` (the session doing it: steps done of total), `resolved_at` / `resolved_by_session_id`, unread
  counts, `open_decisions` (cards) and PR links.
- Updates arrive on one stream per project (`messages/stream`) and one per open thread.

**From the docs.**
- The coordinator sees what threads *report*, not each step they take, and can hand a request to the thread already
  working on that area.
- Threads work on their own branch and open PRs; a thread watching a PR wakes again when CI fails or a review comment
  lands.
- Instructions go to every new thread and to the coordinator.
- Memory is files with a `MEMORY.md` index. Threads read the index at start and open the other files when needed.
  You ask Claude to remember a correction.
- Advice: add the one or two repositories nearly every task touches, and *name* the rest in the instructions. A thread
  may add a repository for one task only.
- Projects can message each other, behind switches on both sides.
- Rules such as "at most two threads at once" live in memory and are not enforced.

### 2.2 T3 Code (the app this thread runs in), from its source

- The orchestrator's tools: `delegate_task`, `task_status`, `task_cancel`, `create_threads`, `thread_read`,
  `thread_send`, `thread_wait`, `thread_interrupt`, and `schedule_task`.
- **A finished child wakes its parent.** The parent is told never to poll. "Reading [a result] marks it delivered."
- Results come back as a short summary plus a `next` hint for what the parent should do.
- Each child gets only its brief ("No parent history … No secrets in `task`").
- Its model picker has a provider rail with Favourites, search, and a plain list with a check on the chosen model.

### 2.3 What Pi Roam gives us (the platform Rocket runs on)

| Need | Pi Roam piece |
| --- | --- |
| A project as a real place | `rocketPlugin.workspace("project", …)`: plugins may declare **workspace kinds**, as sessions do (`SessionWorkspace`). |
| Coordinator and threads | Sessions are workspaces nested under it (`makeWorkspace(SessionWorkspace, { workspace: project })`). |
| Instructions, memory and tools in every session of the project | **Thing harness parts** (`thingHarness(self, Kind, …)`): a thing held at a place gives the sessions below it prompt sections and tools. This is how Context tools reach every session. |
| Waking the coordinator | `SessionControl.send(…, whenBusy: "followUp")`, which Rocket already uses as `tell`. |
| Threads, and the optional review and merge steps | Rocket's task machine, rebuilt on `rocket.thread`: builder → reviewer → PR → merge, Proof, Diff. Each step becomes optional. |
| Asking the person | A thread's `needs` status, shown in its project and in the Inbox. (The first draft reused Rocket's Pi Roam requests; it asks for a person each time a turn ends, which is wrong for work a coordinator follows.) |
| Scheduling | A project's schedules, kept on the project (`ProjectReach`). |
| GitHub triggers | Per-project webhook triggers and their bounded recent runs, kept on the project (`ProjectTriggers`). |
| Agent ↔ agent | The `agent-to-agent` plugin exists (networks per place). We use our own narrower tool so the switches are the project's (§5.6). |

### 2.4 What Rocket has today, and why we start over

Today a "project" is a repository string plus an instructions record. It has:
- no conversation of its own and no memory;
- no models of its own;
- one repository each, so no project spans repositories;
- no project page beyond a composer and a thread list;
- no pinning and no projects page.

Threads are tasks keyed by repository name. We rebuilt the task machine on a thread of its own kind and built the
project around it.

## 3. The design in one picture

```
Rocket place (Pi Roam workspace)
└── Project "Tiny Agents"        ← workspace kind rocket.project
    ├── rocket.project thing     ← settings: instructions, models, repos, connections
    ├── rocket.memory thing      ← MEMORY.md + notes
    ├── Coordinator session      ← the project's conversation
    ├── Thread: task thing + builder session (+ reviewer session)
    ├── Thread: …
    └── …
```

- Everything a project owns lives *inside* its workspace. Sharing, access and deletion follow Pi Roam's rules for
  places.
- The project's harness part reaches every session in it:
  - **all of them** get the instructions, the memory index, and the memory tools;
  - **only the coordinator** gets the project tools;
  - **threads** get `rocket__project__report`, and the reviewer `rocket__project__review`.

## 4. Experience

### 4.1 Sidebar

```
Rocket ▾                 +  🔍
  Home
  Inbox               2
  Projects
Pinned
  ● Tiny Agents        ⠿ 1
  ● Rocket
  ● groot
Recent
  ● Distill
  ● AshikNesinCom
                    Ashik  ⚙
```

- Projects are the sidebar. **Pinned** projects come first, in the order you set by dragging. **Recent** shows the
  last few projects with activity.
- Each row: the project's icon in its colour, its name, and then, when it applies:
  - a live dot while any thread works;
  - an amber count while threads need you;
  - unread bold when the coordinator posted since you last looked.
- Board is folded into the project page's thread pane (§4.3). The cross-project Board went with the tasks (2.31.0).
- Settings, Schedules (once Automations), Stats and API stay where they are, over threads.

### 4.2 Projects page (`/projects`)

- Header: **Projects**, then Search, a Sort menu (Recent activity, Name, Created), and a **New project** button.
- **Pinned**, then **All projects**, each a responsive grid of cards. A card shows:
  - icon and name;
  - its main repository, as a muted `owner/name`;
  - "3 working · 1 needs you", or the last activity time when nothing is running;
  - on hover, ☆ to pin or unpin and `…` for Rename, Settings and Archive.
- Archived projects sit behind a "Show archived" link.
- **New project** opens a short sheet:
  1. **Name** (suggested from the repository once one is picked).
  2. **Repository**: the existing GitHub picker, one or more; *none* makes a scratch project.
  3. **Instructions** (optional; a "Read from AGENTS.md" helper fills it from the repository's file).
  4. **Create**, which opens the project with the coordinator's greeting ready.

  Coordinator and thread models default from Pi Roam's Session defaults and are changed later in Settings.

### 4.3 Project page (`/p/<id>`)

Two panes, plus the sidebar:

```
┌ ● Tiny Agents  ⋯ ──────────────────────────┐┌ Threads │ Context ─────────── ⤢ ┐
│                                             ││ 🔍 Search threads              │
│  you › make sure groot gets it too           ││ Needs you · 1                  │
│                                             ││  ◐ Merge PR 896?   #896   2m   │
│  OK. The gateway auto-discovery will also   ││ Working · 2                    │
│  go into groot.                             ││  ⠿ Auto-discover gateway  1m   │
│  ↳ 💬 Auto-discover gateway on tailnet ••••  ││     Running tests…             │
│                                             ││ Idle · 3   ›                   │
│  ┌ Merge PR 896 into main? ──── [Merge] ┐   ││ Resolved · 125   ›             │
│  └──────────────────────────────────────┘   ││                                │
│  ⓘ Updated project memory                   ││                                │
│                                             ││                                │
│ ╭ Ask the project, or start something… ╮   ││                                │
│ ╰ +                 Opus 5.5 ⌄       ↑ ╯   ││                                │
└─────────────────────────────────────────────┘└────────────────────────────────┘
```

The divider between the chat and the right pane can be dragged (mouse, touch or pen), or moved from the keyboard
when focused (Left/Right, Shift for a larger step, Home/End for min/max), to resize the pane between 18rem and 65% of
the page while keeping the chat at least 20rem; the width is kept on the device and double-clicking the divider resets
it to 26rem. Narrow layouts cover the chat instead and do not show the divider or apply the stored width.

**Middle: the coordinator.** This is the project's conversation (the Pi Roam session, restyled like the task chat
was). Three extras sit inside it:

- **Thread lines.** "↳ 💬 *title*" chips sit under the coordinator message that started or updated a thread. They show
  live state: dots while working, ✓ when merged, amber when it needs you. Clicking one opens the thread in the right
  pane.
- **Decision cards.** A thread that needs its person is a card in its project's thread list, and a row in Inbox.
- **Memory notes.** "Updated project memory" folds open to show the line that was saved.

**Right pane: tabs.**

- **Threads.**
  - Search field.
  - Groups: **Needs you**, **Working**, **Ready** (PR waiting to merge), **Idle**, **Resolved** (folded).
  - A row shows the title, its latest one-line report or what it is doing, PR chips, and its age.
  - Clicking a row opens the thread *in the pane*. The thread view has:
    - Back and the thread's title, with tabs Chat · Diff · Verification;
    - its builder conversation;
    - a "Reply in thread" composer, which steers the builder directly;
    - when merged, "Resolved · Reopen".

    Expand ⤢ makes the thread the full page; this is today's task page.
- **Context.**
  - **Instructions** card (edit in place).
  - **Memory**: the index and the notes, each with its source ("you", "coordinator", "thread …") and date. You can
    edit, delete or add a note.
  - **Reports** from research threads.
  - **Repositories**, with the primary one marked.
  - **Schedules**: automations that start threads in this project.

**Header `⋯`:** Rename, Icon & colour, Pin, Settings, Archive.

### 4.4 Project settings (one page, sections at the side, like Rocket's Settings)

- **General**: name, icon, colour.
- **Models**:
  - **Coordinator model**: a reasoning-heavy model is the norm; it runs long.
  - **Thread model** and **reasoning level**: the default for new threads.
  - **Reviewer model**: defaults to the thread model.
- **Instructions**: a 16,000-character text area with a counter.
- **Memory**:
  - **Auto memory** on or off. Off means only you write notes, and the agents read them.
  - The notes list, which can be exported as Markdown.
- **Repositories**: add, remove, and mark the primary.
- **Workflow** (§5.2): what a thread does besides the work itself. Each step is a switch, off by default:
  - **Open a pull request** for code changes.
  - **Review**: a second agent reads the pull request, and its findings go back to the thread. Needs the pull request.
  - **Require proof**: the thread says what it ran and saw before it is ready.
  - **Merge**: *Ask me* (default), or *Merge when checks (and review, if on) pass*. With the second, the coordinator
    merges and tells you.

  A preset menu fills these in: **Direct** (all off, the default), **Pull request** (pull request only),
  **Reviewed** (all on, merge asks you: what Rocket does today), and **YOLO** (all on, merge by itself: a reviewer
  checks the change against its goal first, then it is merged automatically once checks and review pass).
- **Connections**:
  - "This project can message other projects".
  - "Other projects can message this project".
  - Both default to off. A message passes only when the sender's first switch and the receiver's second are both on.
- **Danger**: Archive (keeps everything, hides it) and Delete (asks for the name).

## 5. Behaviour

### 5.1 The coordinator

It is a Pi Roam session made with the project. Its first message is Rocket's coordinator prompt; its instructions,
memory index and tools come from the project's harness part, so they stay current without restarting it.

Its prompt, in short:

> You coordinate the project *Name*. Answer questions you can answer from what you know and from the repositories (you
> may read code but never change it). For any change, start a thread with a clear, self-contained brief: threads get
> only the brief, the instructions and memory, never this conversation. Prefer handing related follow-ups to the thread
> already on it. Don't poll threads: their reports come to you. When a report arrives, tell your person what changed
> in a sentence or two, with the PR. Ask before merging unless the project allows it. When your person corrects you or
> a thread, save the lesson to memory.

### 5.2 Threads

A thread is a thing of its own kind, `rocket.thread`, made inside the project's place. (The draft reused `rocket.task`;
that kind asks for its person each time a turn ends, which is wrong for work a coordinator follows. The review and
merge steps come over from it in phase 2.) Each thread:

- has a **kind**: *work* (the default) or *research*. The coordinator picks; you can say which;
  - **work** does what was asked, then follows the project's workflow. With **Direct** nothing is added: the thread
    does the task, says what it did, and waits for your next message, as a T3 Code thread does. It opens a pull
    request only if you ask for one. Until then its changes stay in the thread's own clone of the repository, shown
    in its Diff tab;
  - **research** changes no code. It ends with a written report, saved to the project's Context and summed up by the
    coordinator;
- keeps the workflow it **started with**: changing the project's setting affects new threads only. You can override it
  for one thread ("do this one with a review");
- works in **one primary repository**. The brief may list others it should clone too; the prompt names them, and each
  repository's own AGENTS.md and CLAUDE.md are read;
- starts with only the coordinator's **brief** plus the harness part: instructions, the memory index, and memory tools.
  It never sees the coordinator's conversation;
- **reports up**. It ends each turn with `rocket__project__report`: what it did and checked, whether it needs an answer,
  its pull request, and the folder of its copy. The worker counts the changes there with git (commits, edits and new
  files since the default branch) and sends the patch, which the Diff tab draws. When the turn ends the server tells the
  coordinator. With no report, the turn's last words stand in for one.

#### Review and merging

Where the workflow says so, the server holds a thread to it rather than trusting the brief: a report of a change is
refused without a pull request whose checks are green, or without proof. A pull request that changes visible UI is also
refused when its description has no screenshots or video (GitHub outages and offline mode fail open), and reviewers fail
such a pull request or one that omits what changed and how it was checked. A reviewer, in a session of its own, then
reads the pull request. What it finds goes back to the thread, at most three times before a person decides. The
coordinator hears of the thread only when that is over. With "merge by itself" (the **YOLO** preset, or fine-tuned) the server merges exactly the commit the reviewer
passed, without asking a person; a failed check, a failed review, or a reviewer that stops without a verdict never
merges.

A thread **owes** a report from the message that set it to work until its coordinator is told. That is kept in the
store: a session's worker can go away the moment its turn ends, and the server may restart, so a sweep every 10 s
settles any thread whose session went idle unheard. A report is placed once, however often it is sent. At most 8
threads of a project work at the same time.

#### Suggestions

When a thread is done, what its person is likely to want next is offered above the composer, one press each:

- changes and no pull request: **Open a pull request**, **Push to the main branch**, **Walk me through it**;
- a pull request: **Merge #7**, **Walk me through it**;
- research: **Act on it**.

A press sends the prompt to the coordinator as the person. The coordinator can put up to four of its own in their place
(`suggest`). They leave when one is pressed, when the person writes, or when put away.

### 5.3 Coordinator tools (`rocket__project__*`, the coordinator only)

| Tool | Does |
| --- | --- |
| `start_thread({ title, brief, kind, workflow?, repositories?, model? })` | Makes a thread. Answers its id. |
| `threads({ state? })` | The project's threads, each with state, last report, PR, and age. |
| `read_thread({ id })` | Its last reports, proof, and PR state. Not the full transcript. |
| `tell_thread({ id, text, steer? })` | A message to the builder, queued, or steering a running turn. |
| `stop_thread({ id })`, `reopen_thread({ id, text })` | Stop work, or reopen a resolved thread with new work. |
| `merge_thread({ thread })` | Merges a thread's pull request. The server refuses while its review has not passed and, unless the project merges by itself, in any turn a person did not start: a thread's report can never lead to a merge nobody asked for. |
| `suggest({ suggestions })` | Up to four prompts to press, in place of those offered now. Also how it asks a question with choices. |
| `schedule({ brief, kind, when })`, `schedules()`, `unschedule({ id })` | Project automations. |
| `projects()`, `message_project({ project, text })` | Other projects it may reach (§5.6). |

### 5.4 Memory (`rocket__memory__*`, every session in the project)

- **Stored** on the project itself (`rocket.project`) as notes `{ id, title, body, by, from, at }`: by its person, the
  coordinator or a thread, and which thread.
- **Injected** as a prompt section in every session of the project: the instructions, then an index of the notes, each
  one's title with its id.
- **Tools:** `remember({ title, body })`, `read_note({ note })` and `forget({ note })`. A reviewer only reads. An agent
  can't drop a note its person wrote.
- **Auto memory off** removes `remember` and `forget` from the agents. You still edit notes in Context.
- **Nothing is learned silently:** the coordinator's own note shows as a line in its chat, and a thread's report names
  what it noted.

### 5.5 Things the coordinator does *not* do

- It doesn't write code; threads do.
- It doesn't read threads' transcripts; it reads reports and proof. This keeps its context small and its cost bounded.
- It doesn't see secrets. Rocket's requests carry anything only the person can give.

### 5.6 Cross-project messaging

`message_project` sends to the other project's coordinator as a `tell`. The message is marked as coming from the
sender project, and the receiver gets one reply back. It passes only when both switches allow it (§4.4); otherwise
the tool says which switch is off. No reading or managing another project's threads in v1.

## 6. Data and APIs

### 6.1 Kinds

- `rocket.space`, a **workspace kind** (the project's place):
  - holds one `rocket.project` thing, its settings: instructions, coordinator model, thread model, reasoning level,
    reviewer model, repositories `[{ repo, primary }]`, workflow `{ pullRequest, review, proof, merge }`, and connections;
  - holds one `rocket.memory` thing: notes and the auto memory switch.
- `rocket.thread`: title, brief, type (work or research), repository, session, status (working, done, needs, stopped,
  resolved), latest report, changes, pull request, tokens and cost.
- Pins: a preference per person (`rocket.pinned-projects`), in the person's own order. Recents come from last activity.

### 6.2 Server

- `ProjectServer`: make, rename, archive, and delete projects. On make it creates the coordinator session. It maps
  sessions to roles (coordinator, builder, or reviewer of task X) with the existing attempt-scoped tracker.
- `Reports`: turns task events into coordinator messages (§5.2), with batching.
- Schedules live on the project. The HTTP API has `GET /projects`, `POST /projects`, `POST /projects/:id/message`,
  `GET /projects/:id/threads` and `POST /projects/:id/threads`; MCP has the same as tools.

### 6.3 Worker

The project harness part:
- prompt sections (instructions; memory index);
- memory tools for every session in the project;
- project tools only when the calling session is the coordinator.

The server checks the role again on every call.

### 6.4 Page

New pieces: projects page, project page, a thread pane (the task page's parts in a narrow layout), project
settings, sidebar sections, and thread chips and cards in the coordinator chat.

The coordinator chat is Pi Roam's `SessionFrame`, restyled. Thread chips and cards come from Rocket's requests and
from message parts Rocket adds. Whether Pi Roam lets a plugin render custom parts inside a transcript is checked in
the spike (§8).

## 7. What goes

Nothing is migrated (decided 26 December 2026). The old per-repository view, once called Projects and then
Repositories, went in 2.27.0 with its saved instructions and their API. Rocket's own tasks (`rocket.task`) stayed
until Home (2.30.0), schedules (2.28.0) and the API (2.28.0) started threads in projects, and went in 2.31.0: their
kind, their Pi Roam requests, their pages, their tools and their automations. What the releases before stored is left
where it is and never read.

**Threads without a project (2.32.0).** A thread still lives in a project's place: that is where its instructions,
memory and tools come from. So Home's **No project** does not make a place-less thread; it starts one in the quick
project, "Quick tasks", made below the Pi the first time and remembered in the store. Its person can open it like any
other project. The old per-repository view, which §7 removed, comes back as the Inbox's **All** tab (2.33.0; for
one release it was its own Library page): every thread across projects grouped by repository, with the ones waiting
for their person first. The sidebar lists the latest threads under the projects.

**Threads page (2.42.0).** The Inbox's **All** tab became its own top-level **Threads** page (`threads`), opened by the
sidebar Threads section's `All →` link (there is no primary nav item for it since 2.43.0); `library` and `inbox/all`
links land there, and the Inbox keeps **Needs you** and **Stopped** only.

**Global instructions (2.34.0).** The owner's standing instructions live in the Pi-wide `rocket.store` (its own
`global-instructions` table) and are edited in **Settings → General**. A live read model, `rocket.global`, gives a
project's worker part the text as its own `global_instructions` prompt section, before the project's own instructions;
a change reaches running sessions at their next request through the same `again` mechanism as project instructions.

## 8. Spike results

A throwaway plugin (not in this repository) ran the whole loop on 26 December 2026: Pi Roam 1.11.0, real session
workers, a real browser, and scripted test models.

| Assumption | Result |
| --- | --- |
| A plugin can declare a workspace kind and make sessions in it | **Holds.** The project also shows in Pi Roam's own sidebar, with its coordinator and threads under it. |
| A harness part on the project's settings reaches its sessions | **Holds.** The coordinator and a thread both got the instructions. Changed instructions reached the live coordinator at its next request, without a restart. |
| Role-only tools | **Holds.** A thread that called `start_thread` was refused: the tool does not exist for it. |
| Threads get only the brief | **Holds.** The person's words to the coordinator were not in the thread's request. |
| A report wakes the coordinator | **Holds.** About 1 s from the person's message to the thread's report, with models that answer at once. |
| Rocket can draw its own parts in the chat | **Holds.** Thread chips drew from a tool card (`toolCard`, `standalone`) and from a report (`entryRenderer`), and one took a click. No fallback needed. |

Not proven yet, to check in phase 1:

- **Cost with a real model.** A report added about 35 tokens of new input in the test, and changed instructions are
  appended rather than rewriting the earlier prompt. How a real provider caches that is unmeasured.
- **Newer Pi Roam.** Only 1.11.0 was tested; 1.12.0 is out, and rocket.ashiknesin.com runs a build with a different
  model picker.
- **Live chips.** The spike's chips were static. The real ones read the thread's state as it changes.

## 9. Phases

| Phase | Ships | Done when |
| --- | --- | --- |
| 0. Spike | §8 answered | **Done.** |
| 1. Core | Project kind, coordinator, start/threads/read/tell tools, reports, projects page, project page with Threads pane, sidebar pins | You can create a project, ask for a change, watch a Direct thread do it, and hear back in the chat. |
| 2. Context | Instructions and memory (tools, Context tab, settings), models, workflow settings, research reports | Corrections persist across threads; models are per project. |
| 3. Reach | Multiple repositories, schedules from the coordinator, cross-project messaging; Home, schedules and the API start threads in projects, and `rocket.task` goes | **Done.** 2.28.0–2.31.0. |
| 4. Polish | Thread pane animations, Board inside projects, empty states, phone layout, light mode pass | **Done.** Shipped in 2.29.0-2.30.1. |

Each phase ends with browser tests (the existing suite extended) and screenshots in light and dark.

## 10. Decisions

Settled with Ashik on 26 December 2026.

1. **Where projects live**: a Pi Roam place (workspace kind), if the spike proves it works.
2. **Coordinator powers**: it may merge on its own when the project's workflow says so, and may read code to answer.
3. **Navigation**: Home stays as a quick start that sends to the project you pick. Board lives only inside projects.
4. **Cross-project**: messaging only in v1.
5. **Thread kinds**: *work* and *research*.
6. **Where a Direct thread's changes go**: they stay in its own copy; the coordinator hears that it is done and offers
   what to do with them.
7. **Workflow**: configurable per project, **Direct** by default. This replaces the earlier *build* and *quick* kinds.
8. **Memory**: project memory only.

## 11. UI decisions and known caveats

Rocket's page chrome and settings placement are deliberate departures from Pi Roam's default app chrome and settings
layout. The sidebar with its status line, the Settings sub-pages under Rocket's own rail (General, Notifications,
Login, Schedules, Stats, API), and the dense 14px/13px type scale in `src/web/app.module.css` are part of Rocket's
character, not accidental drift from host defaults. Keep them unless a deliberate redesign replaces them.

The CSS bridge for future control swaps is in place (2.38.0): `src/web/app.module.css` puts Rocket's element resets in
the low `reset.rocket` sublayer (matching Pi Roam's `reset`, `elanor.components` and `elanor.prose` order) and leaves
Elanor's own controls and SVGs alone, while the `.app` token bridge now maps the semantic color-state, dimension, type,
transition, opacity and shadow tokens Elanor consumes onto Rocket's dense palette and metrics. Elanor Button,
IconButton, Input/TextArea, Field, SegmentedControl, SearchField, ConfirmPopover, Menu/Popover and the Pi Roam row
components can therefore be adopted without losing their styling; keep Rocket's own controls where they already fit,
and check computed styles (`test/css.bridge.browser.test.ts`) when swapping one in. Portalled popups outside `.app`
still read Pi Roam's root tokens until they are given a Rocket-owned container: 2.39.0 gives `ConfirmPopover` its own
Rocket-token block. The 2.39.0 adoption uses `SegmentedControl` for the tab/toggle rows, `SearchField` for list
filters, `Field.Root`/`Field.Label` for the note and Pushover forms, `ConfirmPopover` for destructive row actions, and
Elanor `Button`'s `pending` state for action buttons (Rocket pill classes kept for Button density and look).
