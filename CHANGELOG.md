## [2.49.0]

- **The project page's threads and context pane is resizable.** In side-by-side mode, drag the divider between the
  chat and the pane (mouse, touch or pen) to give either side more room; a wider invisible hit area and a quiet
  hover/focus/drag affordance make the hairline easy to grab. The pane starts at 26rem, stays between 18rem and 65%
  of the page while the chat keeps at least 20rem, clamps when the window resizes, and remembers its chosen width on
  this device. Double-click the divider to reset it to 26rem; focused, it is an accessible vertical separator
  (`role="separator"`, labelled, `aria-controls` the pane, live `aria-valuenow/min/max` and `aria-valuetext`)
  where Left/Right move the divider by 1rem (Shift 4rem) and Home/End jump to the minimum/maximum. Dragging shows an
  overlay and disables text selection so diffs, shadow roots and iframes cannot steal the pointer. Narrow and
  full-width thread (wide) views are unchanged and never show the divider or apply the stored width.
- Tests: browser coverage drags the divider and checks live pane/chat widths, ARIA updates, the drag overlay and
  restored body cursor/selection, clamping at both bounds, keyboard arrows/Shift/Home/End, double-click reset,
  persistence and out-of-range clamping after reload, pane hide/show, wide thread mode, phone layout, window resize,
  light/dark themes and no horizontal overflow.

## [2.48.0]

- **Rocket enforces visual proof for UI pull requests.** On the pull-request workflow, a thread's report is now refused
  when the pull request touches visible UI (`.tsx`, `.jsx`, `.vue`, `.svelte`, `.html`, `.css`, `.scss`, `.sass`, `.less`
  and Astro outside docs, screenshots, tests, snapshots, generated/vendored/build output and minified files) and its
  description has no visual media (Markdown images, HTML `<img>`/`<video>`/`<source>`, video links, GitHub user
  attachments/images or uploaded assets such as `uploads.sh`). The actionable refusal names the UI files, asks for
  before/after screenshots (and a short video/recording when interaction or motion matters) plus what changed and how
  it was checked, gives a `gh pr edit <url> --body-file ... --attach ...` command and the `uploads.sh` fallback, and
  accepts the next report once media is added. Non-UI pull requests are not refused; if GitHub/`gh` cannot be read or
  `ROCKET_OFFLINE=1`, the check fails open. The reviewer role and server verdict validation also fail a UI pull request
  whose description lacks visual proof or omits what changed/how checked. The documented UI-file and media-detection
  heuristics live in the pure domain module `src/domain/pr-visual.ts`; `prDetails` in `src/server/github.ts` reads
  `body,files,url` with in-flight deduplication and the existing `gh` timeout/privacy settings. Existing `gh` 2.108+
  `--attach` commands in the prompts and docs were verified working.
- Tests: unit coverage of the UI-file heuristic (source UI vs backend/docs/tests/generated/lockfiles/screenshots) and
  media detection (Markdown/HTML images, video, GitHub attachments/uploads vs words, repository URLs and code examples);
  server coverage of UI refusal then acceptance after adding an attachment URL, non-UI plain-description acceptance,
  and offline/`gh`-unavailable/details-unreadable fail-open; prompt coverage of reviewer wording.

## [2.47.0]

- **Visual pull request descriptions are the standard for Rocket's threads and contributors.** Every thread is told its
  pull request description must say what changed and how it was checked, and show visible changes visually: screenshots
  (before/after where meaningful) attached with `gh pr create/edit --attach`, and a short video/recording when
  interaction or motion matters — including only media that makes sense for the change. Where a visual summary helps,
  use show-me-style sketches (diff/component/call-tree/file-tree), pseudocode, Mermaid flows or brief prose next to the
  text they support. The same standard, with tested screenshot capture via `PI_ROAM_SHOTS`, a short-video method using
  browser-test frames and `ffmpeg`, attachment with `gh --attach` and a show-me checklist, is in `AGENTS.md` and
  `docs/develop.md`; `.pr/` is gitignored for working media. Workflow semantics are unchanged (threads still open,
  check and report pull requests the same way; reviewers are unchanged).
- Tests: pure prompt coverage checks the thread role and pull-request handover include the description, screenshot,
  video, media-judgement and show-me guidance while direct and research handovers do not; the workflow test checks the
  guidance reaches a real thread's transcript.

## [2.46.0]

- **A thread's Diff tab is now a file-first review.** Changed files are grouped by folder and ranked by importance:
  application/source code first, then tests, configuration and docs; within a class, more changed lines come first, with
  deterministic path tie-breaks. A collapsed, dimmed **Probably skip (N)** group holds lockfiles, generated/vendored/build
  output, minified files and source maps, snapshots and binary files/assets — they sort last but stay in the navigator,
  can be shown and opened, and are never hidden for good. One selected file's diff is rendered at a time (the selected
  file's shadow root only, with the `@pierre/diffs` per-file header suppressed in favour of a clear header with full
  path, status, +/− and rename/copy origin). A wide pane shows the navigator beside the diff; a narrow pane or phone
  shows one at a time with **Back to files**. Previous/next buttons and Alt+↑/Alt+↓ skip muted files unless **Include
  skipped** is ticked; **Jump to file** (⌘O / Ctrl+O, or the button) opens an accessible filterable dialog with arrow
  keys, Enter, Escape, focus trap and focus return; **Viewed** toggles persist per thread revision in localStorage and
  show as "N of M viewed". Selection survives diff refreshes while the file exists, and the first important file is
  selected by default. Quick rename/copy or binary files get a clear note, and empty diffs keep their clear message.
- **Additive diff metadata:** `FileDiff` (contract, `scripts/draw-diff.mjs`, `src/server/draw-diff.ts`) keeps `name` and
  `html` and adds `status` (`added`/`modified`/`deleted`/`renamed`/`copied`), optional `oldName`, `additions`,
  `deletions` and `binary`, with the existing 200-file cap kept. `@pierre/diffs` supplies the status and line counts;
  copy headers and binary markers are read conservatively from the raw patch sections.
- **Domain triage module:** `src/domain/changed-files.ts` holds the pure grouping, counts, ranking, muting reasons,
  search and neighbour logic with documented heuristics.
- Tests: unit coverage of grouping/counting, importance order and tie-breaks, every muting rule (lockfiles, build/
  vendored/generated output, minified/map files, snapshots, binary flag/assets), neighbour skipping and search; server
  coverage of all diff statuses, rename/copy old paths, binary metadata and line counts; browser coverage of the Diff
  tab's grouped navigator, importance order, collapsed/dimmed skip group, single-file rendering, selection, previous/next
  skipping muted files (including with **Include skipped**), ⌘O/Ctrl+O file finder (filter, arrows, Enter, Escape, focus
  trap and return), viewed persistence/count, refresh selection, empty state, light/dark, wide/phone layout and no
  horizontal overflow.

## [2.45.1]

- **Settings → GitHub: Connect GitHub App now opens GitHub's Create GitHub App page.** Pi Roam's page CSP sets
  `form-action 'self'`, so the hidden manifest POST to `github.com` was silently blocked in the live app. Rocket's
  GitHub HTTP contribution now adds `https://github.com` to `form-action` (and nothing else) so the Connect button
  reaches GitHub; the install link, callback, refresh, webhook and disconnect flows are unchanged.
- Tests: server coverage fetches Pi pages and checks the CSP header's `form-action` is exactly
  `'self' https://github.com` with every other directive unchanged and no `github.com` added elsewhere; browser
  coverage checks the Settings → GitHub page's real CSP allows the manifest form's target origin, while keeping the
  Connect, callback, install link, refresh, webhook, disconnect and no-public-host flows.

## [2.45.0]

- **GitHub App support, Phase 2: per-project GitHub triggers.** Each project's **Context** tab has a **GitHub triggers**
  section: add, edit, enable/pause, delete (with confirm) and preview triggers with a sample event. A trigger matches an
  installed repository (or any installed repository), an event (`issues`, `issue_comment`, `pull_request`,
  `pull_request_review`), an optional action, labels (all named labels must be present), author and PR branch, and either
  starts a work/research thread (with an optional workflow override) or tells the project coordinator. Templates use a
  safe whitelist of `{{...}}` placeholders (`event`, `action`, `repo.*`, `sender.login`, `delivery`, `issue.*`, `pr.*`,
  `comment.*`, `review.state`); unknown placeholders render empty and output is bounded. Bots (Bot sender type, `[bot]`
  logins and the App's own bot) are ignored by default. Triggers only act on repositories in the App's installation
  cache, never fire twice for the same delivery+trigger, keep the webhook 202 fast by dispatching in the background,
  respect the eight-working-thread limit (recording skipped when full), and keep a bounded per-project run log (last 50,
  with thread id or skipped/error reason). **Settings → GitHub** deliveries are enriched with the trigger outcomes and
  keep working as before; coordinator tools `trigger`, `triggers` and `untrigger` mirror schedules. Project kind v4 adds
  the triggers value and older projects open with no triggers.
- Tests: domain coverage of payload facts, repository/event/action/label/author/branch matching, bot detection,
  placeholder-only bounded templates, default titles, source lines and sample events; server coverage of trigger CRUD,
  validation and bounds, coordinator trigger tools, signed webhook dispatch (issues work thread with rendered title/brief,
  tell-coordinator message, multiple triggers per delivery, skipped template and working-thread-limit outcomes, delivery
  notes, filters, disabled/other repo/other event/bot/duplicate ignoring) and the upgrade test opening the previous
  project and adding a trigger; browser coverage of the no-app/no-trigger empty states, add/preview/edit/validation/
  toggle/delete, seeded activity with reasons, light/dark, phone layout and Settings → GitHub linking.

## [Unreleased]

- **Rocket has a tile on Pi Roam's Home,** beside Coding's, so it opens from there as well as from the app switcher. Pi
  Roam 1.11 draws only one plugin's tile, which its own **Show me around** takes; there Home stays as it was.
- Tests: browser coverage checks the tile shows on Home and opens Rocket.
- **Rocket clears the macOS and Windows apps' window controls.** Rocket hides Pi Roam's own title bar, so in the
  desktop apps the traffic lights, Back/Forward and the machine switcher lay over the Rocket logo and the top of the
  sidebar. The shell now starts below the titlebar area the app reports (`--titlebar-area-height`), and the band above
  it drags the window. In a browser nothing changes.
- Tests: browser coverage checks the sidebar and stage start at the top in a browser and below a 44 px titlebar area
  in an app, and that the sidebar does not drag the window.
- **The README, its pictures and the demo film show Rocket as it is now:** projects, threads, workflows, memory and the
  Threads page, in dark mode. `scripts/demo` stages both the film and the README's pictures from the running app.
- **Rocket's original logo is back:** the climbing rocket with a square of thrust behind it, as drawn when
the logo was first added, replaces the outline rocket introduced by the 2.24.0 layout refactor in the sidebar and
Pi Roam's app switcher. The bolt remains for quick tasks.
- A thread's **Proof** tab is now called **Verification**. Its address (`/proof`) and identifiers are unchanged.
- **YOLO workflow:** a fourth preset alongside Direct, Pull request and Reviewed. Threads open a pull request with
  proof, a fresh reviewer checks the change against the thread's brief and goal, and once its checks and review pass
  the server merges the exact reviewed commit by itself. A failed check, failed review, or reviewer with no verdict
  never auto-merges. Presets now include their merge rule, so Reviewed asks and YOLO merges by itself.

## [2.44.0]

- **GitHub App support, Phase 1:** **Settings → GitHub** connects a GitHub App to this Pi through GitHub's App Manifest
  flow (personal accounts only), stores its private key and webhook secret in Pi Roam's Secrets vault, and shows its
  installations, repositories and recent webhook deliveries. A new public `/x/rocket/github/webhook` route verifies
  `X-Hub-Signature-256` over the raw body, handles `ping`, updates its installation/repository cache on installation
  events, dedupes deliveries and keeps the latest 100 in a bounded activity log; other events are logged as ignored.
  Disconnect removes the App's secrets, record, cached installations and deliveries. **Refresh** re-reads installations
  and repositories using a short-lived App JWT and installation tokens cached in memory. Settings shows the exact
  callback/setup/webhook URLs and disables Connect with the reason when this Pi has no usable public HTTPS origin.
- Tests: domain coverage of manifests, origin validation, signatures, event activity and cache updates; server
  coverage of manifest start/callback/install security, Secrets storage without leaks in RocketAdmin state, repository
  refresh and token reuse, webhook verification/ping/dedupe/size cap/installation events/bounded activity, disconnect
  cleanup and unaffected API auth; browser coverage of Settings → GitHub connect, connected status, live activity,
  Refresh, Disconnect confirmation and the no-public-host state.

## [2.43.0]

- **The primary sidebar no longer lists Threads.** The nav is Home, Inbox and Projects again. The Threads page stays at
  `threads` and opens from the sidebar Threads section's **All →** link (which now marks itself as the current page
  while on it) and the command palette; its route, heading, filters, legacy links and title are unchanged.
- Tests: browser coverage checks the primary nav has no Threads item or count, none of Home/Inbox/Projects claims the
  Threads page, "All →" is current and highlighted in light and dark on the Threads page and opens it on desktop and
  phone, and the page, palette entry, filters, legacy links and Inbox still work.

## [2.42.0]

- **Threads has its own page.** Every thread of every project, grouped by repository with the ones waiting for you
  first, is a top-level **Threads** page at `threads`, with its search, repository and status filters, instead of the
  Inbox's All tab. The sidebar has a Threads item with the all-threads count and its "All →" link opens it; Inbox keeps
  only **Needs you** and **Stopped**. Old `library` and `inbox/all` links land on Threads.
- Tests: route coverage checks `threads` and the legacy links; browser coverage checks the Threads page, palette entry,
  filters/search, opening a thread, the sidebar item, count, active state and "All →" link, Inbox without the All tab
  and its keyboard tabs, and phone layout/sidebar.

## [2.41.0]

- **Settings sidebar group headings read as section labels:** "You" and "Rocket" are now small, tracked uppercase
  headings with a heavier weight, a quiet hairline and more space between groups than between their rows. They keep
  their `h2` semantics and section labels, and show as compact labels above each group on phones instead of being
  hidden.
- Tests: browser coverage checks the group headings' weight, uppercase transform, tracking, smaller size, contrast in
  light and dark themes, and desktop and phone layout without horizontal overflow.

## [2.40.0]

- **Scratch folders are cleaned up when a thread is put away:** when a thread is merged or resolved (or finishes with
  its pull request already merged), Rocket removes the Pi Roam scratch folder its session worked in, when that folder
  is the thread's own `<scratch root>/<session id>`. User-chosen folders, other sessions' scratch folders and the
  scratch folders of working or unmerged threads are left alone; the stored report and patch stay viewable. A failed
  removal never breaks a merge or put-away. Resuming a put-away thread makes its scratch folder again before it works.
- Tests: server coverage checks that a merged thread's scratch folder is removed, a user-chosen folder and a
  working/unmerged thread's scratch stay, another session's scratch stays, a failed removal does not break the merge,
  and a resumed thread gets its scratch folder back.

## [2.39.0]

- **Host controls in Rocket's pages (B2/B3/B4/A4/A5):** Rocket's theme picker, Inbox tabs, project pane tabs, thread
  tabs and List/Board toggle now use Elanor's `SegmentedControl` with its group, pressed state and arrow-key focus.
  The three list filters (threads, notes and Inbox search) use Pi Roam's `SearchField` with a translated clear button
  and Escape to clear, and they no longer steal focus when a pane opens. The note title/details form and Pushover
  user-key/token form have visible `Field.Root`/`Field.Label` labels. Destructive actions (delete schedule in
  Schedules and Context, remove API key, remove Pushover, clear global instructions and archive from the project
  header) now ask in place with Pi Roam's `ConfirmPopover`, keeping the typed-name guard for deleting a project and
  moving focus to the next row or heading after confirm removes the row. Action buttons (settings, API, schedules,
  project memory/context/settings, thread view, new project, undo, updates) use Elanor `Button`'s `pending` state
  with stable labels instead of swapping text to "Saving…"/"Merging…"/"Deleting…"/"Creating…", so focus stays and
  `aria-busy` says work is running. The portalled confirm popover takes Rocket's palette, dense type and radius in
  both themes.
- Tests: browser coverage checks the host controls' classes, theme colours and 13px dense type, keyboard focus and
  activation, clear/Escape search, visible labels, confirm cancel/Escape/confirm flows and focus after removal, plus
  `pending` keeping focus and `aria-busy` with the unchanged label.

## [2.38.0]

- **CSS bridge for host Elanor/Pi Roam controls (B1):** Rocket's element resets now live in the low `reset.rocket`
  cascade layer below Elanor's `elanor.components`/`elanor.prose` layers, so Elanor controls inside `.app` keep their
  own borders, backgrounds, padding and disabled states, and an Elanor icon SVG is no longer forced to 1rem with
  `fill: currentcolor`. The `.app` token bridge now maps the semantic color-state, dimension (radii, control sizes,
  spacing), transition, opacity, shadow and dense type tokens Elanor consumes onto Rocket's palette and metrics, so
  Button, IconButton, Input/TextArea, Field, SegmentedControl, SearchField, ConfirmPopover, EmptyState, Menu/Popover
  and the Pi Roam row components look like Rocket's own controls. Rocket's bespoke controls are visually unchanged.
- Tests: `test/css.bridge.browser.test.ts` checks an Elanor Button, Input, SegmentedControl and IconButton SVG inside
  `.app` in light and dark themes at phone and desktop widths.

## [2.37.0]

- **Quick UI/UX pass from the design-guide audit:** labelled `WorkingMark` loading states, Pi Roam `NotAvailable`
  refusals and Elanor `EmptyState` empties, `ErrorLine` setup/repository errors, honest Stats and HostStatus readings
  (sampled timestamps, explicit loading/unavailable/ready, CPU unknown without a tick delta), focus after row removal,
  command palette Tab trapping, Escape from anywhere and focus restore, `aria-current` on the active sidebar item, host
  icons and working marks in sidebar/chips, stable schedule switch names, `data-selectable` read-only content, and
  documented Rocket chrome/type/Elanor-layering decisions in `docs/projects-design.md`.
- `rocket.admin` is v12: `hostStatus` adds `at` (when sampled) and `cpuPercent` is null until a tick delta exists.

## [2.36.4]

- **Rocket updates on Pi Roam 1.11.x again:** `package.json` now declares a peer dependency on Pi Roam `^1.11.0`,
  while development and tests still run against Pi Roam 1.12.0 (with `@earendil-works/elanor-markdown` 0.3.1).
  Pi Roam 1.11.0 bundles elanor-markdown 0.3.0, so Markdown emphasis and strong text in Rocket's chat and
  verification notes may not render properly there; Pi Roam 1.12 or later is recommended.

## [2.36.3]

- **Host status in the status bar:** a quiet `CPU 70% · RAM 31% · 14G free` readout (on the machine the Pi runs on)
  refreshes about every 30 seconds while the page is visible, pauses while hidden, and has a small accessible
  circular-arrow button to refresh on demand. `rocket.admin` is v11 with the owner-only `hostStatus` method; failures
  stay quiet and never disturb the working / need you / update notice.

## [2.36.2]

- **Settings → Login** now uses Rocket's own settings controls for a one-time sign-in link: a Rocket button and field,
  Copy with confirmation, a dark-on-light QR code at a scannable size for non-loopback links, the expiry note and
  timer, and Make a new link, in both themes and on phones. Before, Rocket's global app resets (`:where(.app) button`
  and `input`, and `.app svg` forcing every inline SVG to 1rem) overrode Pi Roam's layered device-link styles, leaving
  the controls unstyled and the QR code a 16px white square.
- Tests: `settings.browser.test.ts` checks the Login link flow, Copy, a new link, themed styling and QR size at
  desktop and phone widths.

## [2.36.1]

- Fix Markdown emphasis and strong text rendering in Rocket's chat and verification notes by moving to Pi Roam 1.12.0
  (with `@earendil-works/elanor-markdown` 0.3.1). Adds a browser regression test for bold text in a verification note.

## [2.36.0]

- **Faster development tests:** server test servers leave out unused built-in plugins and keep session workers warm,
  `projects.test.ts` shares one server across its isolated tests, and the upgrade test overrides the report-sweep
  timings for its lost turn instead of waiting. The full suite takes about 1.5–2 minutes instead of ~10, and
  `AGENTS.md` / `docs/develop.md` explain how to iterate fast.

## [2.35.0]

- **Global instructions.** **Settings → General** has a Global instructions block for the Pi's owner: up to 16,000
  characters, saved to the Pi-wide store (survives restarts, applies to every project), with Save, Clear and a length
  counter. Every project session Rocket runs (coordinator, work and research threads, reviewers) gets the text as a
  `global_instructions` prompt section on top of the project's own instructions; empty text adds no section. An edit
  reaches sessions already running at their next request, without a restart. The project's Context tab still edits only
  the project's own instructions.
- `rocket.store` is v9 (new `global-instructions` table and members), `rocket.admin` is v10 (`globalInstructions`,
  `setGlobalInstructions`, `clearGlobalInstructions`), and `rocket.global` v1 is the live read model a session's worker
  reads. Existing stored tables and rows are unchanged.
- Tests: server checks saving, trimming, the length limit, owner-only access, persistence across restarts, and the
  prompt section appearing, updating live, and disappearing when cleared; browser checks save, reload, clear and the
  limit in Settings.

## [2.34.0]

- **Rocket updates itself.** When a newer release is found and Pi Roam can install it with a press, Rocket runs the
  update and reloads without a button press, following the usual check cadence and Pi Roam's automatic update-check
  setting. A failed, blocked or stuck automatic update is remembered for that release (across reloads too), so it does
  not retry every minute or reload in a loop; the visible notice and Settings keep **Try again** / **Update**, and a
  later release is tried automatically. Folder and pinned installs still show the command to run.


## [2.33.0]

- **The Library is the Inbox's All tab.** One page, three tabs: Needs you, Stopped, and All, where every thread sits
  grouped by repository with the ones waiting for you first, narrowed by a search, a repository and a status. The
  address is `inbox/[needs|stopped|all]`; `library` lands on the All tab. One nav item fewer.

## [2.32.0]

- **A thread without a project.** Home's quick start gains **No project** and a repository picker (your GitHub
  repositories, as `gh` lists them): the text starts a thread of its own in the repository picked, and Rocket opens it.
  It goes to **Quick tasks**, a project Rocket makes the first time and keeps (rename it, give it instructions and
  models like any other). The first line is the title. `POST /threads` and MCP's `start_thread` do the same; `GET
  /threads` and `list_threads` list every thread with its project.
- **Home lists what waits for you** under the composer, as Claude Code's Next steps do; a row opens the thread.
- **Library**: every thread across projects, grouped by repository, the ones waiting for you first; a search, a
  repository and a status (active, archived, all) narrow it. In the sidebar and ⌘K.
- **The sidebar lists the latest threads** under the projects, each with where it stands and its project; **All →**
  goes to the Library.
- `rocket.store` is v8 (it remembers the quick project) and `rocket.admin` v9 (Home's quick start); what earlier
  releases stored is left where it is.

## [2.31.0]

- **Rocket's own tasks are gone.** A project's threads do their work: Home starts projects (2.30.0), schedules start
  threads in them, and the API and MCP do too. With them go the task page, the stand-alone composer, the cross-project
  Board, the task lists in the sidebar and palette, the `rocket__task__done` and `rocket__task__review` tools, the old
  automations, and the Pi Roam requests the tasks raised. What earlier releases stored is left where it is.
- **Inbox** lists every thread that needs its person across projects, and the stopped ones; a row opens the thread in
  its project. The sidebar's badge and the tab's title count them.
- **Schedules** (under Settings, where Automations were) gathers every project's schedules: run now, pause, delete, the
  runs upcoming across projects, and add one to the project picked.
- **Stats** counts threads: started, merged, first review passed, time to merge, tokens and cost, by repository.
- **API and MCP:** `/tasks*` and `/automations*` are gone, and `GET /stats` counts threads. The MCP tools are
  `get_stats`, `list_projects`, `create_project`, `message_project`, `list_project_threads` and
  `start_project_thread`.
- Pushover reaches you when a thread needs its person, not only from its test button.
- Old links to tasks (`/t/<id>`, `/p/<owner>/<name>`) land on Home.

## [2.30.1]

- Board leaves the sidebar now that every project has its own thread board; the older cross-project Board stays reachable from the command palette for as long as legacy tasks remain.

## [2.30.0]

- Home is a quick start for projects: the composer sends straight to the coordinator of the project picked under it, and opens that project to follow the answer. A place with no projects keeps the stand-alone composer for now.

## [2.29.1]

- Home says how to make the first project when there are none, with a New project button, instead of showing nothing above a stand-alone composer.

## [2.29.0]

- Quick-start project chips on Home open a project in one press.
- A project's thread pane switches between a list and a board of columns by where each thread stands.
- On a phone the sidebar folds its projects and tasks behind a menu button, keeping the nav in view.
- The project pane slides in from the side, or up from the bottom on a phone.
- The Settings → Connections switches for project messaging now save when pressed.

## [2.28.0]

- **Multi-repository threads:** The coordinator can pass additional `repositories` to clone alongside a thread's primary
  repository, with each repository's own instructions followed.
- **Cross-project messaging:** Coordinators can list other projects (`projects`) and send messages to another project's
  coordinator (`message_project`) when both projects enable their **Settings → Connections** switches.
- **Project schedules:** Coordinators can create, list, and remove recurring thread schedules (`schedule`, `schedules`,
  `unschedule`), and you can add, pause, run, or delete them in the project's **Context** tab.
- **Projects HTTP API & MCP:** Added `GET /projects`, `POST /projects`, `POST /projects/:id/message`,
  `GET /projects/:id/threads`, and `POST /projects/:id/threads`, plus matching MCP tools (`list_projects`,
  `create_project`, `message_project`, `list_project_threads`, `start_project_thread`).

## [2.27.0]

- A project's Settings tab: its name, icon and color, the models of its coordinator, threads and reviewer, and its
  workflow. Archive and delete are there too.
- Workflows: **Direct** (threads do the work and leave the changes for you to decide), **Pull request** (every change
  comes as one, its checks green) and **Reviewed** (a second agent reads each pull request, and threads prove what they
  did). Each can be fine-tuned, and a single thread can be asked for with another. New projects are Direct.
- A thread's Proof tab shows what was checked, how, and what came of it, with the reviewer's findings; its Reviewer tab
  is the review itself. What a reviewer objects to goes back to the thread, up to three rounds, and then to you.
- Merge a thread's pull request from its header, or ask the coordinator to. It merges only when you asked, unless the
  project is set to merge by itself. It hears of merges you make.
- Memory: agents note what later threads should know, and say so in the chat. Read, edit, add and delete notes in
  Context, or switch agents' notes off.
- The older Repositories lists and pages are gone, with their stored instructions, and so are the API's `/projects` and
  its MCP tools. Tasks, the Board, the Inbox and Automations work as before.

## [2.26.1]

- In a project, an agent's steps open in the pane at the side, at its full width, with Back, Expand and Close, instead of
  splitting the chat. Files, terminals and anything else opened from a chat go there too. Pressing the same line again,
  or Escape, closes them.
- On a task's page, steps opened beside the chat have their title and close button again.

## [2.26.0]

- Projects are new: a project is one long conversation with a coordinator. Ask it something and it answers; hand it work
  and it starts threads, which do it in the background and report back in the chat.
- A thread's changes stay in its own copy of the repository, shown in its Diff tab, until you say what to do with them.
  When one is done, the next steps are offered above the message field: open a pull request, push to the main branch, or
  have it explained.
- A Projects page with your projects as cards: pin, search, sort, archive. A new project needs only a name; it can have
  its own icon, repositories, instructions, and models for the coordinator and the threads.
- The sidebar lists pinned and recent projects, with how many threads need you.
- What was called Projects (a repository's tasks and instructions) is now called Repositories.

## [2.25.2]

- The status line no longer shows the "tasks and commands" and "new task" key hints. The keys still work: ⌘K or Ctrl+K
  (or /) opens the command palette and N starts a new task.

## [2.25.1]

- A cleaner model picker while Rocket is open: search on top, providers as quiet tabs, one plain row per model with its
  alias in small grey type and a check on the chosen one, the star shown on hover unless set, and the reasoning level
  as one segmented control at the foot. The picker is only as tall as its models.
- The model under the composer reads quieter: its name, then its provider and level in grey, and a small chevron.

## [2.25.0]

- A darker, calmer look in dark mode, after a cloud agent's console: neutral greys a step apart, the sidebar and stage
  flush with a hairline between them, text dimmed by opacity instead of tint, and the system typeface throughout.
- Easier to read: nothing below 12px, 14px for most text and 13px for what is secondary.
- A task's conversation is cleaner: one title (Pi Roam's second one over it is gone), no separate tab row, the prompt
  in a soft rounded bubble, notices as quiet tinted cards, a rounded composer with a filled send, and what the agent
  is doing shown in the task's header.
- A task's header wraps its actions below the title when room is short, instead of hiding the title.
- The pull request chip in a task's header is one pill in its status's colour; its number no longer took the link
  colour.

## [2.24.2]

- The composer's and the automation form's model picker start on Pi Roam's default model (Session defaults) when it is
  offered, else on the model picked last on this device, else on the first offered model. They used to say "Choose a
  model" while a task ran with the default. What the picker shows is what a task sends, and a pick is remembered.

## [2.24.1]

- A place with no projects handles its first one: the add-project picker stays inside the window and opens a typed
  owner/name on Enter, and a project with standing instructions or open now shows in the sidebar and on Home before its
  first task.

## [2.24.0]

- Refactored Rocket into Pi Roam's `src/` plugin layout (`src/domain/`, `src/server/`, `src/web/`, `scripts/draw-diff.mjs`) with strict typing, attempt-scoped server/worker state, React-scoped page contexts, and split domain/server/requests/browser test suites.
- Added a subtle **Switch app** dropdown on the top-left Rocket header (and matching **Switch app** commands in `⌘K`) so you can jump back to Pi Roam's Coding app or any other installed app without leaving your workspace.
- Added **Request changes** directly on a ready task's header (alongside **Merge**), **Reply to resume** directly on a stopped task, and a live **Reviewer** tab while a review session is active.
- Replying to a ready task via the HTTP API or MCP now moves it cleanly back to `working` and settles the open merge request, matching the UI and Inbox.
- Added **Edit** for existing automations, **Refresh GitHub list** inside the repository picker, inline error feedback on sidebar quick actions, and automatic Inbox selection advance when a waiting request settles.
- Unified task status and quick-task labels across the command palette and every view, and read Rocket's version directly from `plugin.json`.
- Replaced `CREDITS.md` with a concise credits table.

## [2.23.0]

- The sidebar search field is gone. A search icon at the top of the sidebar, `/`, ⌘K or Ctrl+K opens the command palette, including from Settings.
- A project is marked with one quiet outline repository glyph, the same for every project.
- On a phone, Settings sections wrap so every section stays on screen.
- A task title keeps its room in the header, empty board columns stay quiet, and upcoming runs lead with the date.
- On a phone, the composer placeholder and the repository field stay fully readable.

## [2.22.0]

- Settings has a Notifications section for this browser and Pushover, and a Login section that can make a Pi Roam
  sign-in link for another browser or device, as you. General keeps appearance and the version.

## [2.21.0]

- Settings takes the page: Back and a column of sections, then the open page. On a phone the sections sit in a row
  above it. General, Projects, Automations, Stats and API stay where they were.
- The sidebar's foot shows the name of the person signed in, beside Settings.

## [2.20.1]

- An automation that could not start is in the Inbox and its count again, with the reason. 2.20.0 left it out.

## [2.20.0]

- Rocket raises real Pi Roam requests (`rocket.merge`, `rocket.question`, `rocket.stopped`) whenever a task needs a
  person: ready to merge, paused with a question or failed turn, or stopped. They appear in Pi Roam's own Inbox (with
  its badge) without Rocket open, and can be merged, sent back with requested changes, replied to, closed or stopped
  right where they are shown.
- Rocket's **Inbox** page and its count (sidebar badge, status line, browser tab title) read those same Pi Roam
  requests directly with **Waiting for you** and **Closed** tabs, filtering out superseded Rocket requests while keeping
  requests from Pi Roam or other plugins. Rocket draws its own detail header (status, repository, pull request) instead
  of Pi Roam's `RequestSheet` chrome, falling back to `RequestSheet` for other plugins' requests.
- Changing what is asked (a new question, a different reviewed commit, or an updated note) raises a fresh request, and
  if applying an answer (`merge`, `changes`, `reply`, `done`, or `stop`) fails, Rocket raises a new request with the
  error and preserves the person's text so nothing is lost.
- Rocket's own buttons (Merge, Done, Reply, Stop) answer the open request when one exists. Requests dealt with from
  elsewhere (HTTP API, MCP, a merge on GitHub, or task removal) are detected live and shown as already dealt with.
- Startup reconciliation raises requests for tasks already waiting when upgrading, without duplicating open requests
  across restarts. Permissions stay unchanged: only `editor` and above are asked or may answer.

## [2.19.0]

- Rocket has its own logo, in the sidebar and in Pi Roam's app switcher. The bolt now only means a quick task.

## [2.18.1]

- A new task's agent is told its goal once. Since 2.16.0 it was told twice, so it took an extra turn on every task and
  could answer its own question. Attached files still reach it.
- The README is shorter. The API and MCP are in `docs/api.md`, and how to develop Rocket is in `docs/develop.md`.

## [2.18.0]

- Settings has **Appearance**: System, Light or Dark. It is your own Theme in Pi Roam, so the two always agree.
- A project's threads are grouped by state in sections that fold, and show their pull request and branch.

## [2.17.1]

- Coming back to the tab no longer starts another round of pull request reads beside the one under way, and a merged or
  closed pull request is not read again.

## [2.17.0]

- A task's pull request shows on its thread and in the sidebar: `#123 Waiting for review` (and the other GitHub
  statuses) on the open thread, a press opening it on GitHub, and a small icon coloured by that status on the task's
  row. Rocket's own Building, In review, Ready for you and Merged stay as they are.
- The status is read with the Pi's `gh` when the task is shown and when its agent's turn ends, then while the page is
  visible; faster while checks run; not once it is merged or closed. A failed read keeps the last status and does not
  break the page. A quick task whose agent named a pull request of its repository shows it too.
- `CREDITS.md` names the work Rocket builds on.

## [2.16.0]

- Rocket finds its own updates, however it was installed. Before, one installed at a fixed version or from a folder was
  never told of a new one. Where Pi Roam can't update it with a press, Settings shows the command that does.
- Settings shows the version that runs, with **Check for updates**.
- **Update available** names the version, looks every ten minutes while Rocket is open, and stays in view in a narrow
  window.

## [2.15.2]

- **Update available** shows up within half an hour of a new version. Rocket relied on Pi Roam's own check, which runs
  once a day; now it asks for one when it opens, when you come back to it, and while it stays open.
- What an agent says reads properly outside its chat too: links, lists and code in the "Your turn" box, the Inbox and
  the review findings on a Proof page, and plain text on the board and in notifications.

## [2.15.1]

- Saving instructions on a project's own page says that they were saved.
- The demo film shows a small change done with **Quick**, and a project's page and instructions.

## [2.15.0]

- Each task has a **Proof** page, with its own address: what was asked, screenshots and recordings of it working, what
  the builder ran and saw, what it did not test, GitHub's checks by name, and every review round with its findings.
- Agents must say what they checked to hand work over, and attach pictures (PNG, JPEG, WebP, GIF) and recordings (MP4,
  WebM), up to 12 files of 50 MB each. Rocket keeps its own copies until the task is removed.
- A review counts only for the pull request's latest commit, and Merge merges only the commit that was reviewed.
- `GET /tasks/:id` and the MCP tool `get_task` include the proof.

## [2.14.1]

- The composer's model selector lists the Pi's models again on Home and in the automation form. It asked about a place
  that has none of its own, so it offered nothing.
- What a session is doing, its tokens and its cost reach its task again. They were sent as a model step ended, and
  mostly lost with it.
- A demo film, and the scripts that make it from the running app (`scripts/demo`).

## [2.14.0]

- MCP: Rocket is an MCP server at `/x/rocket/v1/mcp` (streamable HTTP, the same API keys), with tools to list, read,
  start, answer, merge and stop tasks, read stats, list and instruct projects, and list and run automations.
- The HTTP API caught up with the page: `POST /tasks` takes `quick`, `GET /tasks` takes `?repository=`,
  `POST /tasks/:id/reply` answers a task, `GET` and `POST /projects` read and set project instructions, and a task
  says whether it is `quick`.

## [2.13.0]

- Each project has its own page: its composer or the open thread's chat in the middle, and at the side its repository
  (linked to GitHub), its threads and its instructions. A project's name in the sidebar or its card on Home opens it,
  and "Add a project" under the Projects tab opens any repository's page.

## [2.12.0]

- Projects have standing instructions: written once under Settings, Projects, and given to every task in that
  repository (and to Scratch's), quick or built, besides its goal.

## [2.11.0]

- Quick tasks, for the small things: switch the composer to Quick and the agent just does it and comes back to you. No
  pull request is asked for, nobody reviews, there is nothing to merge; you answer to carry on, or press Done. A
  repository is optional (such tasks are in Scratch).

## [2.10.0]

- Files attach to a new task: the Home composer is Pi Roam's own (attach with +, a paste or a drop; mentions with @).
  The goal starts the task as before, and a message holding files or mentions is also handed to the builder's session
  with them.

## [2.9.0]

- A newer Rocket is said at the end of the status line, for the owner, with Update: Pi Roam updates the plugin's source
  and the page loads again to run it.

## [2.8.8]

- The composer's row under its box holds the project at the start and the model at the end.

## [2.8.7]

- The composer's model selector no longer sits in its loading shape for good where the place gives no models or the
  list failed: it opens, and the reason is said under the box.

## [2.8.6]

- Pi Roam's account menu no longer lies over Rocket's corner: Rocket draws the whole window.

## [2.8.5]

- A new shell: the main area is a rounded panel floating on a canvas that glows in two corners, and the sidebar lies
  on that canvas with Rocket's name and New task at its top, a Search row, and larger page rows.

## [2.8.4]

- More room: a task's header keeps clear of the account menu, the reply box sits inside its banner, and the sidebar's
  blocks are spaced apart.

## [2.8.3]

- Home joins Inbox and Board at the top of the sidebar. Automations, Stats and API are tabs under Settings.
- Settings is the gear at the sidebar's foot.
- Pi Roam's bar above Rocket is gone on desktop: Rocket draws to the top of the window, and only the account menu
  stays, in the corner.
- Dark mode follows Pi Roam's own Theme setting, not only the device: a Pi Roam switched to dark on a light device
  (or the reverse) drew Rocket in the wrong scheme.

## [2.8.2]

- Inbox (the Feed) and Board are at the top of the sidebar, by name.

## [2.8.1]

- Projects read better: in the sidebar's Projects tab a project's line counts what needs you and what is working, its
  tasks hang under it without repeating its name, and the ones that need you come first. Home's project cards say the
  same. The project's badge replaces the coloured dot everywhere.

## [2.8.0]

- The sidebar is an inbox: Threads and Projects tabs, two-line rows with the project's badge and pull request, Merge
  or Stop under the pointer, merged work at its foot, and the pages as icons along the bottom.

## [2.7.0]

- A command palette on ⌘P / Ctrl+P: tasks, pages and a new task per project. Registered as a Pi Roam command, so it
  is also in ⌘K and its key can be changed.
- A working task shows what its session is doing right now.
- Projects have a round mark with their letter and colour; a task's stand shows on it.
- Automations are cards with a switch, and the upcoming runs are listed.

## [2.6.0]

- A new look: warm neutrals in light and dark, a tinted sidebar, hairlines instead of boxes, smaller even type, pill
  buttons, and colour only for state (amber needs you, blue running, green done, red destructive).

## [2.5.0]

- The repository is picked, not typed: the field completes from the GitHub repositories the Pi can reach, in the
  composer and in a new automation.

## [2.4.0]

- Pushover: one notification on your phone when a task is ready to merge, stops, or waits on an answer, and when an
  automation could not run. Set up under the new Settings page, which also holds the browser notifications switch.

## [2.3.0]

- A task whose builder or reviewer ends its turn without handing over now shows as **Waiting on you**, with the turn's
  last words and a reply box on its Feed card and its page.
- What needs you is counted in the tab's title; browser notifications are opt-in from the status line.
- An automation whose run could not start is noted on its row and in the Feed.
- Board: every task in the column of where it stands.

## [2.2.0]

- Automations: tasks Rocket starts on a schedule (every day or weekday at a time in your time zone, or every few
  hours), with Run now, Pause and Delete. The Pi's owner sets them up.
- Stats: tasks, merges, first-review pass rate, median time to merge, and the tokens and cost of each task's sessions,
  in all and by project. A task's page shows what it spent.
- An HTTP API at `/x/rocket/v1` with `read` and `write` keys, stored as hashes and shown once.

## [2.1.0]

- A shell around the loop: Home (the composer, what is ready and working, a card per project), Feed (the tasks that
  wait for a decision, with Merge and Stop on the card) and a sidebar that sorts tasks by where they stand, with search
  and a project filter. `N` starts a task and `/` searches.
- A task's page shows its title.

## [2.0.0]

Rebuilt from first principles: one screen, one kind, three checks.

- The app is a composer ("What should be built?" and a repository), a rail of tasks, and a task's page with its chat,
  its diff and a Merge button. A task starts the moment it is made.
- A task goes Building, In review, Ready for you, Merged. The builder's `rocket__task__done` is refused by the server
  while the pull request's checks are not green; a fresh reviewer session reports with `rocket__task__review`; only a
  person merges.
- The rail groups tasks by project (their repository), each with a `+` for its next task, under a count of the tasks
  that need you.
- The Diff tab draws the pull request's diff with Diffs (`@pierre/diffs`).
- Removed: the launchpad, projects, the queue, runs, done-when checks, restatement, evidence records, risk tiers, the
  merge request in the Inbox, the CI webhook, the run log, misses, reverts and the GitHub repository suggestions.
  Things made by 1.x are not carried over.

## [1.0.0]

### Changed

- UI: composer-first home ("What should we work on?"), GitHub repository suggestions in the project form (owner-only,
  via `gh`), offered-model picker from Pi's session models, machines picker, default machine id; CI polling fallback;
  reviewer session works in the run session's folder; server tests for CI secret, reviewer folder and miss constraint.
- Rebuilt from the PRD as the software factory: the bot/thread/captain product is gone. New kinds `rocket.project`,
  `rocket.task`, `rocket.run` (and kept `rocket.miss`), the `rocket.merge` human-gate request, the `rocket.ci` entry,
  and the `rocket__run` tools with gates on `openPr` (no evidence, no PR) and `requestMerge` (parked human gate by tier).
- New minimal console: Board (kanban), Queue, Run (checks vs observed results, evidence, Chat/Changes, revert), Run log,
  Misses, Rules. The Capy-like app and the old `rocket.bot-config`, `rocket.tools` kinds and `rocket.dispatch` remote
  calls were replaced by `rocket.dispatch` carrying the run loop.

## [0.4.0]

### Changed

- Renamed the plugin and its kinds to `rocket`: the plugin is `rocket` (was `exedev.factory`), the workspace kinds
  are `rocket.launchpad` (was `exedev.factory.factory`) and `rocket.bot`, the thing kinds `rocket.bot-config` and
  `rocket.tools`, the selection `rocket.threads`, the app `rocket.app`, the dispatch object `rocket.dispatch` and the
  agent tools `rocket__tools__*` and `rocket__bot__make`.
- The 🏭 mark is now 🚀 (and the manifest icon `bolt`).
- Existing 0.3 data is migrated to the new names (kinds, owners, the app opens-with, and a launchpad named "Factory"
  becomes "Rocket").

## [0.3.0]

### Added

- A Capy-like three-pane Rocket app: the rail (bots as tinted avatar tiles and every thread below the rocket), the
  middle (home, a bot's chat with its threads and a composer that starts one, or a thread's session frame) and the
  side panel (a thread's status, model, folder and bot persona; a bot's role, stats, tools and persona).
- Images and other files in a new thread's task: the bot's composer is the transcript's own composer outside a session,
  so files attach, are held until Send makes the thread and are handed over to its first message (uploading into the
  thread's uploads folder).

### Changed

- Renamed the app and its words to Rocket (the plugin and kind names stay `rocket`).
- A thread started from a bot's composer now creates the thread empty (`BotConfig.newThread`) and hands the message
  over through the transcript's hand-over, so attachments upload with it.

## [0.2.0]

### Added

- The bot kind's tools (`rocket__bot__make`): a session's agents with Admin at a rocket make a bot there
  (name, role, emoji, tagline, persona, model, folder, private), made as they are by the app's form.

### Changed

- A bot's `make` now allows a session's agents at Admin at the rocket (was people only).

## [0.1.0]

### Added

- First version: factories, bots (persona, defaults, config, rocket tools), threads as sessions, the Rocket app and
  the captain's rocket tools (spawn, list, send, stop).
