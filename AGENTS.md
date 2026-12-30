# AGENTS.md: working in this repository

## Iterate fast on Rocket

- Install dependencies once: `npm install --ignore-scripts` (`npm` hoists Pi Roam's `react` for the page tests).
- While developing, run `npm run check` (TypeScript, Biome, `pi-roam plugin check`) and **only** the test file and
  test names you touched:

  ```sh
  node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
    --test --test-timeout=120000 --test-name-pattern="runs a thread" test/projects.test.ts
  ```

  `test/domain.test.ts` is pure and instant. `test/server.test.ts`, `test/projects.test.ts` and
  `test/upgrade.test.ts` boot real Pi Roam servers and session workers: one test takes a few seconds and a file tens
  of seconds.
- Run the full `npm test` **once** before opening a pull request (domain, server, projects, upgrade, then page tests;
  about 1.5–2 minutes on this 2-core machine). Do not repeat it while iterating, and do not run heavy suites in
  parallel in several sessions.
- Never poll a long test command with a `sleep` loop: run it with a bounded timeout and wait for its result.
- Browser tests (`*.browser.test.ts`) are separate and need Chromium (`CHROMIUM_BIN`); run only the relevant file
  when changing the web UI, or `npm run test:browser` for all of them:

  ```sh
  PI_ROAM_BROWSER_TESTS=1 node --disable-warning=ExperimentalWarning \
    --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=120000 \
    test/project-view.browser.test.ts
  ```

## Pull requests show the change visually

Every pull request here (a person's or a Rocket thread's) makes its change understandable at a glance:

- The description says what changed, why, and how it was checked (the commands and what came out, plus what was not checked).
- For UI or any visible change, include **screenshots in the description** — before/after where meaningful — and, **when interaction, motion or layout flow matters, a short video/recording**. Include only media that makes sense for the change; not every PR needs a video.
- Use show-me style for the description where useful: brief prose, with the smallest visual next to the text it supports — a `diff` sketch of a changed component, call tree or file tree, pseudocode for logic, Mermaid for flows, before/after for UI. Keep real labels and paths; don't overwhelm.

Rocket enforces this for every thread's pull request in every project (default-on for all projects): at hand-over it reads the pull request body and changed files; if UI/visible files changed (`.tsx`, `.jsx`, `.vue`, `.svelte`, `.html`, `.css`, `.scss`, `.less`, and frontend component/page TS/JS — heuristics in `src/domain/pr-visual.ts`) and the description embeds no screenshot or video, the report is refused with an actionable message to add before/after screenshots (and a short video if interaction or motion matters) with `gh pr edit <url> --attach <file>` or `uploads.sh <file>`, then report again. Non-UI PRs aren't blocked; when GitHub is offline or unreadable Rocket logs it and fails open. Reviewers also fail a UI PR with no visual proof or a description missing what changed/how it was checked.

Capture screenshots from the browser tests (the reliable headless way) with `PI_ROAM_SHOTS`:

```sh
PI_ROAM_BROWSER_TESTS=1 PI_ROAM_SHOTS=$PWD/.pr   node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register   --test --test-timeout=120000 test/project-view.browser.test.ts
```

Every `browser.screenshot(join(SHOTS, "...png"))` in the test writes into that folder (add a shot at the state you changed when the test has none; `SHOTS` defaults to `/tmp/pi-roam-shots/`). For a running app, capture the same states with your OS/browser screenshot tool; `scripts/demo/stage.ts` writes the scripted demo app's stills to `SHOTS`.

Browser tests don't record video themselves: record a short clip as PNG frames while the test performs the interaction, then encode with `ffmpeg` (installed here):

```ts
// In the browser test, around the interaction.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
const dir = join(SHOTS, "clip-frames");
await mkdir(dir, { recursive: true });
let frame = 0;
let recording = true;
const recorder = (async () => {
  while (recording) {
    await browser.screenshot(join(dir, `${String(frame++).padStart(4, "0")}.png`));
    await new Promise((done) => setTimeout(done, 100));
  }
})();
// ... click, type or drag the thing that moves ...
recording = false;
await recorder;
```

```sh
ffmpeg -v error -y -framerate 8 -pattern_type glob -i '.pr/clip-frames/*.png'   -vf "scale=1280:-2:flags=lanczos,format=yuv420p" -c:v libx264 -crf 23 -movflags +faststart .pr/clip.mp4
```

Stop the recorder before the test ends and keep the clip a few seconds long. A still is enough when nothing moves.

Attach media to the pull request with `gh` 2.108+ (`--attach`, up to 50 files):

```sh
gh pr create --body-file .pr/pr.md --attach .pr/before.png --attach .pr/after.png --attach .pr/clip.mp4
gh pr edit --attach .pr/after.png
```

In `.pr/pr.md`, reference the files you attach (`![before](./before.png)`, `![clip](./clip.mp4)`; paths are relative to the body file) and `gh` rewrites them to the uploaded URLs. Alt text for images can be given with `--attach './after.png#Projects page after'`. Without `--attach`, paste the media into the PR editor, or upload with your environment's uploader (such as `uploads.sh`) and embed its URL. Check the rendered PR description. Keep working media under `.pr/` (gitignored); don't commit it.

## Keep tests fast and real

- `test/harness.ts` leaves unused built-in plugins out of server test servers (`leaveOut`) and keeps session workers
  warm (`idleMs`); `test/projects.test.ts` shares one server across the file and isolates each test by making fresh
  projects under `h.pi`. Keep new tests isolated the same way (no reliance on cross-test state or order).
- Do not weaken assertions or skip the real server/sessions/workers to gain speed. If a test needs Rocket's production
  10 s report sweep / 15 s grace sooner, set `ROCKET_SWEEP_MS` / `ROCKET_GRACE_MS` for the server under test instead
  of sleeping; production keeps the defaults.
- See [docs/develop.md](docs/develop.md) for the layout, options and commands.
