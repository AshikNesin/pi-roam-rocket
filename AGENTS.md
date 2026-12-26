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

## Keep tests fast and real

- `test/harness.ts` leaves unused built-in plugins out of server test servers (`leaveOut`) and keeps session workers
  warm (`idleMs`); `test/projects.test.ts` shares one server across the file and isolates each test by making fresh
  projects under `h.pi`. Keep new tests isolated the same way (no reliance on cross-test state or order).
- Do not weaken assertions or skip the real server/sessions/workers to gain speed. If a test needs Rocket's production
  10 s report sweep / 15 s grace sooner, set `ROCKET_SWEEP_MS` / `ROCKET_GRACE_MS` for the server under test instead
  of sleeping; production keeps the defaults.
- See [docs/develop.md](docs/develop.md) for the layout, options and commands.
