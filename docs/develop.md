# Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test               # the server on a real Pi Roam test server with a scripted model; GitHub is not called
npm run test:browser   # the app in Chromium against a scripted gh (set CHROMIUM_BIN)
```

The pictures and the film in `docs` are made by [`scripts/demo`](../scripts/demo/README.md).

## Options for the browser test

| Variable | Effect |
| --- | --- |
| `PI_ROAM_SHOTS=<folder>` | Saves screenshots there. |
| `ROCKET_THEME=dark` or `light` | Sets Pi Roam's theme choice. |
| `ROCKET_DARK=1` | Runs on a device that prefers dark. |
| `ROCKET_MAC=1` | Runs as a Mac, pressing ⌘P instead of Ctrl+P. |

`ROCKET_OFFLINE=1` makes a server leave GitHub alone: checks read as passed and a merge is only recorded. `npm test`
sets it.

## Files

| File | What it holds |
| --- | --- |
| `contract.ts` | The task kind and the remote contracts. |
| `server.ts` | The build and review loop, the agents' prompts, and the HTTP API. |
| `worker.ts` | The two tools the agents call. |
| `factory.ts`, `schedule.ts` | Automations and when they run, API keys, project instructions, Pushover. |
| `github.ts`, `status.ts` | Every call to `gh`, and a pull request's status. |
| `evidence.ts` | The screenshots and recordings kept for each task. |
| `mcp.ts` | The MCP tools. |
| `update.ts`, `update-notice.tsx` | Whether a newer Rocket is out, and how this Pi gets it. |
| `draw-diff.mjs` | Draws a diff with [Diffs](https://diffs.com) (`@pierre/diffs`). |
| `app.tsx`, `views.tsx`, `proof.tsx`, `project-threads.tsx`, `palette.tsx` | The app's pages. |
| `requests.ts` | A Pi Roam request for each task that waits for a person, and what its answer does. |
| `inbox.tsx`, `inbox-filter.ts`, `request-forms.tsx` | The Inbox, and how a request is shown and answered. |
| `logo.tsx` | Rocket's mark; `docs/logo` has it as files. |
| `app.module.css` | Its styles. |
