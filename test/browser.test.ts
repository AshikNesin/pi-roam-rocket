// Rocket in a real browser, against a `gh` that answers from a script: type a goal and a repository, press Enter, and
// the task's page opens; the builder's `done` and the reviewer's pass make it ready; the Diff tab draws the pull
// request's diff; Merge merges. Runs only when asked (PI_ROAM_BROWSER_TESTS=1 with CHROMIUM_BIN).

import assert from "node:assert/strict";
import { chmod, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	type ThingId,
	ThingsList,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	owner as machineOwner,
	openPage,
	PHONE,
	person,
	SHOTS,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { MergeRequest, QuestionRequest, RocketRemote, TaskKind } from "../src/contract.ts";
import { RocketStore } from "../src/server/store.ts";
import { still } from "./harness.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PR = "https://github.com/acme/shop/pull/7";
const PATCH = `diff --git a/src/retry.ts b/src/retry.ts
index 1111111..2222222 100644
--- a/src/retry.ts
+++ b/src/retry.ts
@@ -1,4 +1,5 @@
 export async function charge(event: WebhookEvent) {
-	await ledger.charge(event.amount);
+	if (await ledger.seen(event.id)) return;
+	await ledger.charge(event.amount, { idempotencyKey: event.id });
 	return ok();
 }
`;

/** The pull request's last commit, as the scripted gh gives it. */
const HEAD = "9f2c41d07be1a4c2d8e35f60718293a4b5c6d7e8";
const BUILT = {
	pr: PR,
	checked: [
		{ what: "A repeated event charges once.", how: "npm test -- charge", saw: "48 passed" },
		{
			what: "The new test fails without the change.",
			how: "git stash -- src && npm test -- charge",
			saw: "expected 4200, received 8400",
		},
	],
	seen: [] as { id: string; caption: string }[],
	untested: "A webhook from the live payment provider.",
};
const REVIEWED = {
	pass: true,
	commit: HEAD.slice(0, 10),
	checked: [{ what: "The event's id is remembered after the charge.", how: "Read src/retry.ts:2-4", saw: "" }],
	seen: [],
	findings: "",
};

let scratch: string;
let builtIn: string;
let faux: string;
let places: string;
let merged: string;

before(async () => {
	scratch = await mkdtemp(join(tmpdir(), "rocket-"));
	const packageRoot = fileURLToPath(new URL("../node_modules/@earendil-works/pi-roam/", import.meta.url));
	builtIn = join(scratch, "plugins");
	await cp(join(packageRoot, "plugins"), builtIn, { recursive: true });
	faux = join(scratch, "faux-model-provider");
	await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
	places = join(scratch, "test-places");
	await cp(TEST_PLACES, places, { recursive: true });
	// A gh that knows one green, open pull request, its diff, and writes down a merge.
	merged = join(scratch, "merged");
	await writeFile(join(scratch, "patch"), PATCH);
	await writeFile(
		join(scratch, "gh"),
		`#!/bin/sh
case "$2" in
  view)
    state=OPEN
    if [ -f "${merged}" ]; then state=MERGED; fi
    echo '{"number":7,"title":"A retried webhook never charges twice.","url":"https://github.com/acme/shop/pull/7","state":"'"$state"'","isDraft":false,"mergeable":"MERGEABLE","headRefOid":"${HEAD}","reviewDecision":"REVIEW_REQUIRED","reviewRequests":[],"latestReviews":[],"statusCheckRollup":[{"name":"test","conclusion":"SUCCESS","status":"COMPLETED","detailsUrl":"https://github.com/acme/shop/actions/runs/1"},{"name":"lint","conclusion":"SUCCESS","status":"COMPLETED"}]}'
    ;;
  diff) cat "${join(scratch, "patch")}" ;;
  merge) echo "$@" > "${merged}" ;;
esac
case "$1" in
  api) echo '[{"full_name":"acme/shop","private":true,"description":"The storefront"},{"full_name":"acme/docs","private":false,"description":"Guides and reference"},{"full_name":"acme/shop-mobile","private":true,"description":null},{"full_name":"acme/warehouse-inventory-dashboard","private":false,"description":"Stock across stores"},{"full_name":"acme/old","archived":true}]' ;;
esac
`,
	);
	await chmod(join(scratch, "gh"), 0o755);
	process.env.PATH = `${scratch}:${process.env.PATH}`;
	delete process.env.ROCKET_OFFLINE;
	process.env.ROCKET_RELEASE_URL = "http://127.0.0.1:9/";
	// Nothing leaves this machine: the page still shows how the test went.
	process.env.ROCKET_PUSHOVER_URL = "http://127.0.0.1:9/";
});

after(() => rm(scratch, { recursive: true, force: true }));

it("builds, reviews, shows the diff and merges, from one typed goal", { skip: BROWSER_SKIP }, async () => {
	const page = await openPage(
		{ plugins: [ROOT], shipped: [faux, places], builtIn, as: machineOwner, viewport: DESKTOP },
		context,
	);
	try {
		const { browser, server } = page;
		const remote = async (session: string) => {
			const client = await server.client({ kind: "worker", session: session as SessionId }, context);
			return <T>(call: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => client.root(call, context);
		};
		const sessionOf = async (which: "session" | "reviewer") =>
			(await browser.call("Runtime.evaluate", {
				expression: `document.querySelector("[data-rocket-open]").dataset.${which === "session" ? "rocketSession" : "rocketReviewer"}`,
				returnByValue: true,
			})) as { result: { value: string } };

		const shows = (what: string) => browser.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
		if (process.env.ROCKET_MAC === "1")
			await browser.call("Emulation.setUserAgentOverride", {
				userAgent:
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
				platform: "MacIntel",
			});
		// `ROCKET_DARK=1` takes every screenshot in the dark scheme.
		const DARK = process.env.ROCKET_DARK === "1";
		if (DARK) await browser.colorScheme("dark");
		await page.open("/?app=rocket.app");
		// `ROCKET_THEME=dark|light` is the person's own choice in Pi Roam, whatever the device says.
		if (process.env.ROCKET_THEME !== undefined)
			await browser.call("Runtime.evaluate", {
				expression: `document.documentElement.dataset.colorScheme = ${JSON.stringify(process.env.ROCKET_THEME)}`,
			});
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		await browser.wait(
			`document.querySelector("[data-rocket-who]")?.textContent === ${JSON.stringify(page.as.name)}`,
		);
		await browser.screenshot(join(SHOTS, "rocket-1-composer.png"));
		// The repository is picked, not typed out: GitHub's repositories complete from a few letters.
		await browser.click("[data-rocket-repo]");
		await shows(`[data-rocket-option="acme/docs"]`);
		await browser.wait(`document.querySelector('[data-rocket-option="acme/old"]') === null`);
		await browser.type("[data-rocket-repo]", "shp");
		await browser.wait(`document.querySelector("[data-rocket-options]").dataset.rocketOptions === "2"`);
		await browser.screenshot(join(SHOTS, "rocket-1a-picker.png"));
		await browser.enter();
		await browser.wait(`document.querySelector("[data-rocket-repo]").value === "acme/shop"`);
		await browser.type(
			"[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea",
			"A retried webhook never charges twice.",
		);
		await browser.enter();
		// A pulsing dot never settles: wait for what the page says instead.
		await shows(`[data-rocket-open="working"]:not([data-rocket-session=""])`);
		await browser.screenshot(join(SHOTS, "rocket-2-working.png"));

		// The builder is told its goal once, in its prompt: on the page it stands there and in the task's title.
		await browser.wait(`document.querySelector("[data-rocket-open]").innerText.includes("How to work")`);
		await new Promise((resolve) => setTimeout(resolve, 1500));
		const told = await browser.evaluate<number>(
			`document.querySelector("[data-rocket-open]").innerText.split("A retried webhook never charges twice.").length - 1`,
		);
		assert.equal(told, 2);

		const builder = (await sessionOf("session")).result.value;
		// What the builder's model spent shows on the task.
		await (await remote(builder))(async (ctx) =>
			(await ctx.get(RocketRemote, {})).spent({ tokens: 48_200, micros: 310_000, doing: "Running npm test" }, ctx),
		);
		await shows(`[data-rocket-spent="48200"]`);
		// And what it is doing right now, on the task and beside it in the sidebar.
		await browser.wait(`document.querySelectorAll("[data-rocket-doing]").length >= 2`);
		await browser.screenshot(join(SHOTS, "rocket-2a-doing.png"));
		const answer = await (await remote(builder))(async (ctx) => (await ctx.get(RocketRemote, {})).done(BUILT, ctx));
		assert.equal(answer.ok, true, answer.message);
		await shows(`[data-rocket-open="reviewing"]:not([data-rocket-reviewer=""])`);
		const reviewer = (await sessionOf("reviewer")).result.value;
		// A verdict on a commit that is no longer the pull request's last is refused.
		const stale = await (await remote(reviewer))(async (ctx) =>
			(await ctx.get(RocketRemote, {})).review({ ...REVIEWED, commit: "0000000" }, ctx),
		);
		assert.match(stale.message, new RegExp(`is at ${HEAD} now`));
		await shows(`[data-rocket-open="reviewing"]`);
		await (await remote(reviewer))(async (ctx) => (await ctx.get(RocketRemote, {})).review(REVIEWED, ctx));
		await shows(`[data-rocket-open="ready"]`);
		// The open thread and the sidebar show GitHub's status of the pull request, beside Rocket's own Ready for you.
		await shows(`[data-rocket-pull="review"]`);
		await browser.wait(`document.querySelector("[data-rocket-pull]").innerText.includes("Waiting for review")`);
		await browser.wait(
			`document.querySelector("[data-rocket-pull]").getAttribute("title").includes("A retried webhook")`,
		);
		await shows(`[data-rocket-pull-badge="review"]`);
		await browser.wait(
			`document.querySelector("[data-rocket-pull-badge]").getAttribute("aria-label").includes("Waiting for review")`,
		);
		await browser.screenshot(join(SHOTS, "rocket-2b-pull.png"));

		await browser.click("[data-rocket-diff-tab]");
		await browser.wait(
			`document.querySelector("[data-rocket-diff] > div")?.shadowRoot?.textContent.includes("idempotencyKey")`,
		);
		await browser.screenshot(join(SHOTS, "rocket-3-ready-diff.png"));

		// The proof has its own address: what each side checked, what was not, GitHub's checks.
		await browser.click("[data-rocket-proof-tab]");
		await shows(`[data-rocket-proof="2"] [data-rocket-review="pass"]`);
		await browser.wait(`location.pathname.endsWith("/proof")`);
		await browser.wait(`document.querySelectorAll('[data-rocket-check="SUCCESS"]').length === 2`);
		await browser.wait(`document.querySelector("[data-rocket-untested]").textContent.includes("live payment")`);
		await browser.screenshot(join(SHOTS, "rocket-3a-proof.png"));

		await browser.click("[data-rocket-merge]");
		await shows(`[data-rocket-open="merged"]`);
		await shows(`[data-rocket-pull="merged"]`);
		assert.match(
			await readFile(merged, "utf8"),
			new RegExp(`pr merge 7 --repo acme/shop --squash --delete-branch --match-head-commit ${HEAD}`),
		);
		await browser.screenshot(join(SHOTS, "rocket-4-merged.png"));
		// Later tasks hand over the same scripted pull request, which must be open again.
		await rm(merged);

		// Home again: the project's card starts the next task there, which needs only its goal.
		await browser.click(`[data-rocket-nav="home"]`);
		await browser.click(`[data-rocket-project="acme/shop"]`);
		await browser.wait(`document.querySelector("[data-rocket-repo]").value === "acme/shop"`);
		await browser.type(
			"[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea",
			"Refunds reach the customer's original card.",
		);
		await browser.enter();
		await shows(`[data-rocket-open="working"]:not([data-rocket-session=""])`);
		const second = (await sessionOf("session")).result.value;
		await (await remote(second))(async (ctx) => (await ctx.get(RocketRemote, {})).done(BUILT, ctx));
		await shows(`[data-rocket-open="reviewing"]:not([data-rocket-reviewer=""])`);
		const again = (await sessionOf("reviewer")).result.value;
		await (await remote(again))(async (ctx) => (await ctx.get(RocketRemote, {})).review(REVIEWED, ctx));
		await shows(`[data-rocket-open="ready"]`);

		// A task for another repository starts another project.
		await browser.click("[data-rocket-new]");
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		await browser.click("[data-rocket-repo]");
		await browser.click(`[data-rocket-option="acme/docs"]`);
		await browser.wait(`document.querySelector("[data-rocket-repo]").value === "acme/docs"`);
		// A file attached in the composer is held until the send, then goes to the builder's session with the message.
		const spec = join(scratch, "spec.txt");
		await writeFile(spec, "The guide's links, one a line.\n");
		const page0 = (await browser.call("DOM.getDocument", {})) as { root: { nodeId: number } };
		const picker = (await browser.call("DOM.querySelector", {
			nodeId: page0.root.nodeId,
			selector: "[data-rocket-composer] input[type=file]",
		})) as { nodeId: number };
		await browser.call("DOM.setFileInputFiles", { nodeId: picker.nodeId, files: [spec] });
		await browser.wait(`document.querySelector("[data-rocket-composer]").innerText.includes("spec.txt")`);
		await browser.screenshot(join(SHOTS, "rocket-5a-attached.png"));
		await browser.type(
			"[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea",
			"Fix the broken links in the guide.",
		);
		await browser.enter();
		await shows(`[data-rocket-open="working"]`);
		// The attached file really lands in the builder's session, where the builder can read it.
		await browser.wait(
			`document.querySelector('[data-rocket-open] [data-mention-type="pi.files.file"]')?.textContent.includes("spec.txt") === true`,
		);

		// The sidebar sorts by where a task stands; merged work is folded away.
		await shows(`[data-rocket-section="ready"] [data-rocket-task="ready"]`);
		await shows(`[data-rocket-section="ready"] [data-rocket-task="working"]`);
		await browser.wait(`document.querySelector('[data-rocket-section="merged"] [data-rocket-task]') === null`);
		// The Projects tab holds the same tasks by repository.
		await browser.click(`[data-rocket-tab="projects"]`);
		await shows(`[data-rocket-tree="acme/shop"] [data-rocket-task]`);
		await shows(`[data-rocket-tree="acme/docs"] [data-rocket-task="working"]`);
		await browser.screenshot(join(SHOTS, "rocket-4a-projects-tab.png"));
		// A project's own page: its composer, its grouped threads at the side, a thread's chat beside them, its instructions.
		await browser.click(`[data-rocket-open-project="acme/shop"]`);
		await shows(`[data-rocket-project-page="acme/shop"] [data-rocket-composer]`);
		await shows(
			`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-group="ready"] [data-rocket-task="ready"]`,
		);
		await shows(
			`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-group="ready"] [data-rocket-thread-pr="7"]`,
		);
		await shows(
			`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-group="resolved"] [data-rocket-task="merged"]`,
		);
		await browser.wait(
			`document.querySelector('[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-group="resolved"] [data-rocket-thread-pr]') === null`,
		);
		await browser.screenshot(join(SHOTS, "rocket-4b-project.png"));
		// Collapsible status groups toggle cleanly.
		await browser.click(`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-toggle="resolved"]`);
		await shows(
			`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-toggle="resolved"][aria-expanded="false"]`,
		);
		await browser.wait(
			`document.querySelector('[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-group="resolved"] [data-rocket-task]') === null`,
		);
		await browser.click(`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-toggle="resolved"]`);
		await shows(
			`[data-rocket-project-page="acme/shop"] aside [data-rocket-thread-group="resolved"] [data-rocket-task="merged"]`,
		);
		await browser.click(`[data-rocket-project-page="acme/shop"] aside [data-rocket-task]`);
		await shows(`[data-rocket-project-page="acme/shop"] [data-rocket-open]`);
		await browser.wait(`location.pathname.includes("/p/acme/shop/t/")`);
		await browser.screenshot(join(SHOTS, "rocket-4c-project-thread.png"));
		await browser.click(`[data-rocket-project-tab="about"]`);
		await shows(`[data-rocket-project-page="acme/shop"] aside [data-rocket-instructions="acme/shop"] textarea`);
		const instructionsResize = await browser.evaluate<string>(
			`getComputedStyle(document.querySelector('[data-rocket-project-page="acme/shop"] aside [data-rocket-instructions="acme/shop"] textarea')).resize`,
		);
		assert.equal(instructionsResize, "none");
		await browser.click(`[data-rocket-project-new]`);
		await shows(`[data-rocket-project-page="acme/shop"] [data-rocket-composer]`);
		await browser.click(`[data-rocket-open-project="acme/docs"]`);
		await shows(
			`[data-rocket-project-page="acme/docs"] aside [data-rocket-thread-group="idle"] [data-rocket-session-badge]`,
		);
		await browser.click(`[role="tab"]:first-child`);
		await shows(`[data-rocket-section="ready"] [data-rocket-quick="merge"]`);
		await browser.click(`[data-rocket-nav="home"]`);
		await shows(`[data-rocket-project="acme/docs"]`);
		await shows(`[data-rocket-need="2"]`);
		await browser.screenshot(join(SHOTS, "rocket-5-home.png"));

		// The docs builder ends its turn with a question: the task waits on the person, everywhere they look.
		await browser.click(`[data-rocket-task="working"]`);
		await shows(`[data-rocket-open="working"]:not([data-rocket-session=""])`);
		const asking = (await sessionOf("session")).result.value;
		await (await remote(asking))(async (ctx) =>
			(await ctx.get(RocketRemote, {})).idle(
				{
					said: "The guide links to two domains, see [the list](https://example.com/list):\n\n- `docs.acme.io`\n- `docs.acme.dev`\n\nWhich one is current?",
				},
				ctx,
			),
		);
		await browser.wait(`document.querySelector("[data-rocket-waiting]")?.textContent.includes("Which one")`);
		// Drawn as its chat draws it: a link, a list and code, with none of Markdown's marks.
		await shows(`[data-rocket-waiting] a[href="https://example.com/list"]`);
		await browser.wait(`document.querySelectorAll("[data-rocket-waiting] li code").length === 2`);
		await browser.wait(`!/[*\`]|\\]\\(/.test(document.querySelector("[data-rocket-said]").innerText)`);
		await shows(`[data-rocket-need="2"]`);
		await browser.wait(`document.title.startsWith("(2) ")`);
		await browser.wait(`document.querySelector("[data-rocket-open]").innerText.includes("spec.txt")`);
		await browser.screenshot(join(SHOTS, "rocket-6a-waiting-task.png"));

		// Board: every task in the column of where it stands.
		await browser.click(`[data-rocket-nav="board"]`);
		await shows(`[data-rocket-column="waiting"] [data-rocket-ticket="waiting"]`);
		await shows(`[data-rocket-column="ready"] [data-rocket-ticket="ready"]`);
		await shows(`[data-rocket-column="merged"] [data-rocket-ticket="merged"]`);
		await browser.screenshot(join(SHOTS, "rocket-6b-board.png"));
		// The same screens in the dark scheme.
		await browser.colorScheme("dark");
		await browser.screenshot(join(SHOTS, "rocket-6c-board-dark.png"));
		await browser.click(`[data-rocket-nav="home"]`);
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		await browser.screenshot(join(SHOTS, "rocket-6d-home-dark.png"));
		if (!DARK) await browser.colorScheme("light");

		// Inbox: Pi Roam's requests directly, with Waiting for you and Closed tabs; selecting one opens RequestSheet beside it.
		await browser.click(`[data-rocket-nav="feed"]`);
		await shows(`[data-rocket-inbox] [data-rocket-inbox-type="${MergeRequest.name}"]`);
		await shows(`[data-rocket-inbox] [data-rocket-inbox-type="${QuestionRequest.name}"]`);
		await browser.click(`[data-rocket-inbox-type="${QuestionRequest.name}"]`);
		await shows(`[data-rocket-inbox-detail] [data-rocket-request-form="question"] [data-rocket-reply]`);
		await browser.screenshot(join(SHOTS, "rocket-6-feed.png"));
		// The reply box has no resize grip: a large paste grows it smoothly up to its cap, and clearing it shrinks back.
		const reply = await browser.evaluate<{
			readonly resize: string;
			readonly before: number;
			readonly after: number;
			readonly animation: number;
			readonly cleared: number;
		}>(
			`(async () => {
				const area = document.querySelector("[data-rocket-reply]");
				const resize = getComputedStyle(area).resize;
				const before = area.getBoundingClientRect().height;
				const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
				set.call(area, Array.from({ length: 60 }, (_, at) => "line " + at).join("\\n"));
				area.dispatchEvent(new Event("input", { bubbles: true }));
				await new Promise((done) => requestAnimationFrame(done));
				const animation = area.getAnimations().length;
				await new Promise((done) => setTimeout(done, 240));
				const after = area.getBoundingClientRect().height;
				set.call(area, "");
				area.dispatchEvent(new Event("input", { bubbles: true }));
				await new Promise((done) => setTimeout(done, 240));
				const cleared = area.getBoundingClientRect().height;
				return { resize, before, after, animation, cleared };
			})()`,
		);
		assert.equal(reply.resize, "none");
		assert.ok(reply.after > reply.before + 40, `reply grew from ${reply.before} to ${reply.after}`);
		assert.equal(reply.animation, 1, "the growth is animated");
		assert.ok(reply.cleared < reply.after - 40, `reply shrank back to ${reply.cleared}`);
		const qBefore = await browser.evaluate<string>(
			`document.querySelector('[data-rocket-inbox-type="${QuestionRequest.name}"]')?.dataset.rocketInboxRow ?? ""`,
		);
		await browser.type("[data-rocket-reply]", "docs.acme.dev is the current one.");
		await browser.enter();
		// The answer reaches the builder. This Pi has no model, so its turn fails, raising a new question request with that text.
		await browser.wait(
			`(() => { const el = document.querySelector('[data-rocket-inbox-type="${QuestionRequest.name}"]'); return el !== null && el.dataset.rocketInboxRow !== ${JSON.stringify(qBefore)}; })()`,
		);
		await browser.click(`[data-rocket-inbox-type="${QuestionRequest.name}"]`);
		await browser.wait(
			`document.querySelector('[data-rocket-request-form="question"]')?.textContent.includes("No model is configured")`,
		);
		// Open the MergeRequest beside the list and merge it right from Rocket's Inbox.
		await browser.click(`[data-rocket-inbox-type="${MergeRequest.name}"]`);
		await shows(
			`[data-rocket-inbox-detail] [data-rocket-request-form="merge"] [data-rocket-request-merge]:not(:disabled)`,
		);
		await browser.screenshot(join(SHOTS, "rocket-6e-inbox-merge.png"));
		await browser.click(`[data-rocket-request-merge]`);
		await browser.wait(`document.querySelector('[data-rocket-inbox-type="${MergeRequest.name}"]') === null`);
		await shows(`[data-rocket-need="1"]`);
		// Closed tab shows the settled requests.
		await browser.click(`[data-rocket-inbox-tab="closed"]`);
		await shows(`[data-rocket-inbox-list] [data-rocket-inbox-type="${MergeRequest.name}"]`);

		// Stats counts the tasks; Automations adds a schedule and runs it; API makes a key that works.
		await browser.click(`[data-rocket-nav="settings"]`);
		await shows(`[data-rocket-settings]`);
		await shows(`[data-rocket-settings-back]`);
		await browser.wait(`document.querySelector("[data-rocket-nav='home']") === null`);
		await browser.click(`[data-rocket-nav="stats"]`);
		await shows(`[data-rocket-stats="3"]`);
		await browser.screenshot(join(SHOTS, "rocket-7-stats.png"));

		await browser.click(`[data-rocket-nav="automations"]`);
		await browser.settled("[data-rocket-automation-goal]");
		await browser.type("[data-rocket-automation-goal]", "Update the dependencies and fix what breaks.");
		await browser.click("[data-rocket-automation-add]");
		await shows(`[data-rocket-automation="on"]`);
		await browser.screenshot(join(SHOTS, "rocket-8-automations.png"));
		// Its card has a switch, and the runs to come are listed.
		await shows("[data-rocket-upcoming]");
		await browser.click("[data-rocket-automation-switch]");
		await shows(`[data-rocket-automation="off"]`);
		await browser.wait(`document.querySelector("[data-rocket-upcoming]") === null`);
		await browser.click("[data-rocket-automation-switch]");
		await shows(`[data-rocket-automation="on"]`);
		await shows("[data-rocket-upcoming]");
		await browser.screenshot(join(SHOTS, "rocket-8-automations.png"));
		await browser.click(`[data-rocket-automation="on"] footer button`);
		await shows(`[data-rocket-open]`);
		await browser.wait(
			`document.querySelector("[data-rocket-open] h1").textContent.includes("Update the dependencies")`,
		);

		await browser.click(`[data-rocket-nav="settings"]`);
		await browser.click(`[data-rocket-nav="api"]`);
		await browser.settled("[data-rocket-key-name]");
		await browser.type("[data-rocket-key-name]", "CI");
		await browser.click("[data-rocket-key-add]");
		await shows(`[data-rocket-token] code`);
		await shows(`[data-rocket-key="read"]`);
		await browser.screenshot(join(SHOTS, "rocket-9-api.png"));
		const read = (await browser.call("Runtime.evaluate", {
			expression: `fetch(document.querySelector("[data-rocket-api-url]").textContent.match(/https?:\\S+/)[0], { headers: { authorization: "Bearer " + document.querySelector("[data-rocket-token] code").textContent } }).then((answer) => answer.json()).then((json) => json.data.length)`,
			awaitPromise: true,
			returnByValue: true,
		})) as { result: { value: number } };
		assert.equal(read.result.value, 4);

		// The command palette: mod+K from anywhere, a few letters, Enter.
		const chord = async (key: string, code: number) => {
			for (const type of ["keyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", {
					type,
					key,
					code: `Key${key.toUpperCase()}`,
					windowsVirtualKeyCode: code,
					modifiers: process.env.ROCKET_MAC === "1" ? 4 : 2,
				});
		};
		await chord("k", 75);
		await shows("[data-rocket-palette]");
		await shows(`[data-rocket-command="page:board"]`);
		await browser.screenshot(join(SHOTS, "rocket-12-palette.png"));
		await browser.type("[data-rocket-palette-input]", "brd");
		await browser.wait(`document.querySelector('[aria-selected="true"][data-rocket-command="page:board"]') !== null`);
		await browser.enter();
		await shows("[data-rocket-board]");
		await browser.wait(`document.querySelector("[data-rocket-palette]") === null`);
		await chord("k", 75);
		await shows("[data-rocket-palette]");
		await browser.type("[data-rocket-palette-input]", "refunds");
		await browser.wait(`document.querySelector('[aria-selected="true"][data-rocket-command^="task:"]') !== null`);
		await browser.enter();
		await shows("[data-rocket-open]");
		// The same key closes it.
		await chord("k", 75);
		await shows("[data-rocket-palette]");
		await chord("k", 75);
		await browser.wait(`document.querySelector("[data-rocket-palette]") === null`);
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "/",
			code: "Slash",
			windowsVirtualKeyCode: 191,
		});
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyUp",
			key: "/",
			code: "Slash",
			windowsVirtualKeyCode: 191,
		});
		await shows("[data-rocket-palette]");
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyUp",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await browser.wait(`document.querySelector("[data-rocket-palette]") === null`);
		await browser.wait(`document.querySelector('[aria-label="Search tasks"]') === null`);
		await browser.click("[data-rocket-search]");
		await shows("[data-rocket-palette]");
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyUp",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await browser.wait(`document.querySelector("[data-rocket-palette]") === null`);

		// Settings: General, Notifications and Login are sections of their own.
		await browser.click(`[data-rocket-nav="settings"]`);
		await browser.settled("[data-rocket-theme]");
		await shows(`[data-rocket-nav="notifications"]`);
		await shows(`[data-rocket-nav="login"]`);

		// A Pi Roam sign-in link for another browser or device, made on Login.
		await browser.click(`[data-rocket-nav="login"]`);
		await shows("[data-rocket-device-link] [data-device-link-make]");
		// Lines about remote access load in above it.
		await still(browser, "[data-device-link-make]");
		await browser.click("[data-device-link-make]");
		await shows("[data-device-link-url]");
		const deviceLink = await browser.evaluate<string>(`document.querySelector("[data-device-link-url]").value`);
		assert.match(deviceLink, /\/_pi-roam\/sign-in\/link\/#/);
		await browser.screenshot(join(SHOTS, "rocket-10c-device-link.png"));

		// Light or dark: a press changes the page at once, and the choice is still there on a fresh load.
		await browser.click(`[data-rocket-nav="settings-general"]`);
		const looks = (theme: string) =>
			browser.wait(
				`document.documentElement.dataset.colorScheme === ${JSON.stringify(theme)} && document.querySelector('[data-rocket-theme="${theme}"]').getAttribute("aria-pressed") === "true"`,
			);
		await browser.click(`[data-rocket-theme="dark"]`);
		await looks("dark");
		await browser.screenshot(join(SHOTS, "rocket-10b-dark.png"));
		await browser.click(`[data-rocket-nav="notifications"]`);
		await browser.settled("[data-rocket-pushover-user]");
		await browser.screenshot(join(SHOTS, "rocket-10e-notifications-dark.png"));
		await browser.click(`[data-rocket-nav="login"]`);
		await shows("[data-rocket-device-link]");
		await browser.screenshot(join(SHOTS, "rocket-10f-login-dark.png"));
		await browser.click(`[data-rocket-nav="settings-general"]`);
		await browser.settled("[data-rocket-theme]");
		await browser.call("Page.reload", {});
		await browser.settled("[data-rocket-theme]");
		await looks("dark");
		await browser.click(`[data-rocket-theme="light"]`);
		await looks("light");
		await browser.click(`[data-rocket-theme="system"]`);
		await browser.wait(`document.documentElement.dataset.colorScheme === undefined`);
		await browser.settled("[data-rocket-theme]");

		// A newer Rocket: Check for updates finds it, Settings says how this Pi gets it, and the status line says it is
		// out, in a narrow window too.
		const releases = createServer((_request, response) => response.end('{"version":"99.0.0"}'));
		await new Promise<void>((resolve) => releases.listen(0, "127.0.0.1", resolve));
		process.env.ROCKET_RELEASE_URL = `http://127.0.0.1:${(releases.address() as { port: number }).port}`;
		assert.equal(await browser.evaluate(`document.querySelector("[data-rocket-update]") === null`), true);
		await browser.click("[data-rocket-check]");
		await shows("[data-rocket-update-how]");
		await browser.wait(`document.querySelector("[data-rocket-update]").innerText.includes("99.0.0")`);
		await browser.screenshot(join(SHOTS, "rocket-10a-update.png"));
		await new Promise((resolve) => releases.close(resolve));
		await browser.screenshot(join(SHOTS, "rocket-10-settings.png"));

		// Notifications: Pushover is set up from two keys, tested at once, and the keys are not shown again.
		await browser.click(`[data-rocket-nav="notifications"]`);
		await browser.settled("[data-rocket-pushover-user]");
		await browser.type("[data-rocket-pushover-user]", "user-key");
		await browser.type("[data-rocket-pushover-token]", "app-token");
		await browser.screenshot(join(SHOTS, "rocket-10d-notifications.png"));
		await browser.click("[data-rocket-pushover-save]");
		await shows(`[data-rocket-pushover="on"]`);
		await shows("[data-rocket-pushover-tested]");
		await browser.wait(`document.querySelector("[data-rocket-pushover-user]") === null`);
		await browser.screenshot(join(SHOTS, "rocket-11-pushover.png"));

		// Settings on a phone: the sections stay reachable, and Back leaves them.
		await browser.size(PHONE);
		await shows(`[data-rocket-nav="settings-general"]`);
		await shows(`[data-rocket-nav="notifications"]`);
		await shows(`[data-rocket-nav="login"]`);
		await shows(`[data-rocket-nav="automations"]`);
		const sectionsFit = await browser.evaluate<boolean>(
			`[...document.querySelectorAll("[data-rocket-settings] [data-rocket-nav]")].every((one) => { const box = one.getBoundingClientRect(); return box.width > 0 && box.left >= 0 && box.right <= innerWidth; })`,
		);
		assert.equal(sectionsFit, true, "every Settings section stays on the phone screen");
		await browser.click(`[data-rocket-nav="login"]`);
		await shows("[data-rocket-device-link] [data-device-link-make]");
		await browser.evaluate(`document.querySelector("[data-rocket-device-link]").scrollIntoView({ block: "center" })`);
		await browser.screenshot(join(SHOTS, "rocket-11b-device-link-phone.png"));
		await browser.click(`[data-rocket-nav="stats"]`);
		await shows("[data-rocket-stats]");
		await browser.screenshot(join(SHOTS, "rocket-11a-settings-phone.png"));
		await browser.click(`[data-rocket-settings-back]`);
		await shows(`[data-rocket-nav="home"]`);
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		const composerFits = await browser.evaluate<boolean>(
			`(() => {
				const field = document.querySelector("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
				const repo = document.querySelector("[data-rocket-repo]");
				if (!(field instanceof HTMLElement) || !(repo instanceof HTMLInputElement)) return false;
				const placeholder =
					field.getAttribute("placeholder") ??
					field.getAttribute("aria-placeholder") ??
					field.getAttribute("data-placeholder") ??
					"";
				const measure = document.createElement("canvas").getContext("2d");
				if (measure === null) return false;
				measure.font = getComputedStyle(repo).font;
				const repoText = repo.value === "" ? repo.placeholder : repo.value;
				return (
					repo.placeholder === "Pick a repository" &&
					placeholder === "Describe the change." &&
					measure.measureText(repoText).width <= repo.clientWidth + 1
				);
			})()`,
		);
		assert.equal(composerFits, true, "the phone composer and repository field stay fully readable");
		await browser.screenshot(join(SHOTS, "rocket-11c-home-phone.png"));
		await browser.size(DESKTOP);
		await browser.click(`[data-rocket-nav="settings"]`);
		await browser.settled("[data-rocket-theme]");

		// Home: a picked repository's full name shows in the field, however long it is.
		await browser.click(`[data-rocket-settings-back]`);
		await browser.click(`[data-rocket-nav="home"]`);
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		await browser.click("[data-rocket-repo]");
		await browser.click(`[data-rocket-option="acme/warehouse-inventory-dashboard"]`);
		await browser.wait(`document.querySelector("[data-rocket-repo]").value === "acme/warehouse-inventory-dashboard"`);
		const fits = (await browser.call("Runtime.evaluate", {
			expression: `(() => { const el = document.querySelector("[data-rocket-repo]"); return el.scrollWidth <= el.clientWidth; })()`,
			returnByValue: true,
		})) as { result: { value: boolean } };
		assert.equal(fits.result.value, true, "the picked repository's full name fits in the field");

		// Projects: a project's standing instructions are written once and saved.
		await browser.click(`[data-rocket-nav="settings"]`);
		await browser.click(`[data-rocket-nav="repositories"]`);
		await browser.settled(`[data-rocket-instructions="acme/shop"] textarea`);
		await browser.type(`[data-rocket-instructions="acme/shop"] textarea`, "Run npm test before a pull request.");
		await browser.settled(`[data-rocket-instructions="acme/shop"] textarea`);
		await browser.click(`[data-rocket-instructions="acme/shop"] [data-rocket-instructions-save]`);
		await browser.wait(
			`document.querySelector('[data-rocket-instructions="acme/shop"]').innerText.includes("Saved")`,
		);
		// The project's own page has them, and says so when they are saved there.
		await browser.click(`[data-rocket-settings-back]`);
		await browser.click(`[data-rocket-tab="projects"]`);
		await browser.click(`[data-rocket-open-project="acme/shop"]`);
		await browser.click(`[data-rocket-project-tab="about"]`);
		const rules = `[data-rocket-project-page] [data-rocket-instructions="acme/shop"]`;
		await browser.settled(`${rules} textarea`);
		await browser.type(`${rules} textarea`, " Keep it small.");
		await browser.settled(`${rules} textarea`);
		await browser.click(`${rules} [data-rocket-instructions-save]`);
		await browser.wait(`document.querySelector(${JSON.stringify(rules)}).innerText.includes("Saved")`);
		await browser.click(`[role="tab"]:first-child`);
		await browser.screenshot(join(SHOTS, "rocket-12a-projects.png"));
		await browser.click(`[data-rocket-nav="home"]`);
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");

		// Quick: a small thing, asked in the same composer. It is done and comes back; its person closes it.
		await browser.click("[data-rocket-quick-mode]");
		await shows(`[data-rocket-quick-mode][aria-pressed="true"]`);
		await browser.screenshot(join(SHOTS, "rocket-13-quick-composer.png"));
		await browser.type(
			"[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea",
			"Which file holds the stock levels?",
		);
		await browser.enter();
		await shows(`[data-rocket-open]:not([data-rocket-session=""])`);
		await shows("[data-rocket-done]");
		await browser.wait(`document.querySelector("[data-rocket-status]").textContent.includes("Your turn")`);
		await browser.screenshot(join(SHOTS, "rocket-14-quick-task.png"));
		await browser.click("[data-rocket-done]");
		await shows(`[data-rocket-open="merged"]`);
		await browser.wait(`document.querySelector("[data-rocket-status]").textContent.includes("Done")`);

		// The model picker at Pi's own place lists the providers there (`""` is Pi's alias; SessionModels wants its id).
		await browser.click(`[data-rocket-nav="home"]`);
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await testModelProvider(page.server, { workspace: pi, by: page.as, script: ["Ok."] }, context);
		await browser.click("[data-providers-model-trigger]");
		await shows(`[data-providers-model="faux-1"]`);
		await browser.wait(`document.querySelector("[data-rocket-model-note]") === null`);

		const errors = browser.errors.filter((line) => !line.includes("reads "));
		assert.equal(errors.length, 0, `the page logged errors: ${errors.join(" | ")}`);
	} finally {
		await page.close(context);
	}
});

it(
	"shows Rocket requests in Pi Roam's own Inbox without Rocket open, and merges from there (light, dark, phone)",
	{ skip: BROWSER_SKIP },
	async () => {
		await rm(merged, { force: true });
		const page = await openPage(
			{ plugins: [ROOT], shipped: [faux, places], builtIn, as: machineOwner, viewport: DESKTOP },
			context,
		);
		try {
			const { browser, server } = page;
			const shows = (what: string) => browser.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
			const remote = async (session: string) => {
				const client = await server.client({ kind: "worker", session: session as SessionId }, context);
				return <T>(call: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => client.root(call, context);
			};

			// Create a task and move it to ready entirely on the server, without Rocket ever being opened.
			const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
			const { makeThing } = await import("@earendil-works/pi-roam/v1/server");
			const { TaskKind } = await import("../src/contract.ts");
			const { withTicks } = await import("@earendil-works/pi-roam/v1");
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: ["Ok."] }, context);
			const model = {
				provider,
				model: (await import("@earendil-works/pi-roam/v1/testing")).ids.model("faux-1"),
				thinking: "off",
			} as const;
			const task = await server.host.root(async (ctx) => {
				const made = await makeThing(
					await ctx.get(Things, {}),
					TaskKind,
					{
						workspace: pi,
						name: "Safe string slicing",
						input: { goal: "Keep safe strings safe when slicing and indexing.", repository: "acme/shop", model },
						by: { kind: "person", person: page.as.person },
					},
					ctx,
				);
				return made.thing;
			}, context);

			const readField = (field: "session" | "reviewer" | "status") =>
				server.host.root(async (ctx) => {
					const ref = await ctx.get(TaskKind.contract, { workspace: pi, thing: task });
					try {
						return withTicks(ref, "read")?.[field].value as string;
					} finally {
						ref.release();
					}
				}, context);

			let builder = "";
			for (let i = 0; i < 100 && builder === ""; i++) {
				builder = await readField("session");
				if (builder === "") await new Promise((r) => setTimeout(r, 50));
			}
			assert.notEqual(builder, "");
			await (await remote(builder))(async (ctx) => (await ctx.get(RocketRemote, {})).done(BUILT, ctx));
			let reviewer = "";
			for (let i = 0; i < 100 && reviewer === ""; i++) {
				reviewer = await readField("reviewer");
				if (reviewer === "") await new Promise((r) => setTimeout(r, 50));
			}
			assert.notEqual(reviewer, "");
			await (await remote(reviewer))(async (ctx) => (await ctx.get(RocketRemote, {})).review(REVIEWED, ctx));
			for (let i = 0; i < 100 && (await readField("status")) !== "ready"; i++)
				await new Promise((r) => setTimeout(r, 50));

			// Open Pi Roam's own Coding app (NOT Rocket!) and open its Inbox.
			await page.open("/?app=pi.coding.app");
			await browser.colorScheme("light");
			await shows(`button[aria-label*="Inbox"]`);
			await browser.click(`button[aria-label*="Inbox"]`);
			await shows(`[data-coding-inbox-list] [data-coding-inbox-row]`);
			await browser.click(`[data-coding-inbox-list] [data-coding-inbox-row]`);
			await shows(`[data-rocket-request-form="merge"] [data-rocket-request-merge]`);
			await browser.screenshot(join(SHOTS, "pi-roam-inbox-light.png"));
			await browser.colorScheme("dark");
			await browser.screenshot(join(SHOTS, "pi-roam-inbox-dark.png"));
			await browser.colorScheme("light");

			// Open Rocket's own Inbox in light, dark, and phone widths.
			await page.open("/?app=rocket.app");
			await shows(`[data-rocket-nav="feed"]`);
			await browser.click(`[data-rocket-nav="feed"]`);
			await shows(`[data-rocket-inbox] [data-rocket-inbox-type="${MergeRequest.name}"]`);
			await shows(`[data-rocket-need="1"]`);
			await browser.click(`[data-rocket-inbox-type="${MergeRequest.name}"]`);
			await shows(`[data-rocket-inbox-detail] [data-rocket-request-form="merge"]`);
			// Rocket's own Inbox uses Rocket's native header (status + repository + PR), never Pi Roam's "Plugin · Root".
			await shows(`[data-rocket-inbox-head]`);
			await browser.wait(
				`!document.querySelector("[data-rocket-inbox-detail]").textContent.includes("Plugin · Root")`,
			);
			await browser.wait(
				`document.querySelector("[data-rocket-inbox-head]").textContent.includes("Ready for you") && document.querySelector("[data-rocket-inbox-head]").textContent.includes("acme/shop")`,
			);
			await browser.screenshot(join(SHOTS, "rocket-inbox-light.png"));
			await browser.colorScheme("dark");
			await browser.screenshot(join(SHOTS, "rocket-inbox-dark.png"));
			await browser.colorScheme("light");

			// Phone width: detail shows full width with back button, back shows list.
			await browser.size(PHONE);
			await shows(`[data-rocket-inbox-detail] [data-rocket-inbox-back]`);
			await browser.screenshot(join(SHOTS, "rocket-inbox-phone-detail.png"));
			await browser.click(`[data-rocket-inbox-back]`);
			await shows(`[data-rocket-inbox-list] [data-rocket-inbox-type="${MergeRequest.name}"]`);
			await browser.screenshot(join(SHOTS, "rocket-inbox-phone-list.png"));
			await browser.size(DESKTOP);

			// An automation that cannot start (it names no repository) has no task to ask with: Rocket's Inbox says so and counts it.
			await server.host.root(async (ctx) => {
				const store = await ctx.get((await import("../src/server/store.ts")).RocketStore, {});
				const when = { every: "day", hours: 1, at: "09:00", zone: "UTC" } as const;
				const lost = { id: "lost", workspace: PI_WORKSPACE, goal: "Tidy the changelog.", repository: "", model };
				const never = { enabled: false, nextAt: 0, lastAt: 0, lastTask: "", runs: 0 };
				await store.putAutomation({ ...lost, ...when, ...never, owner: page.as.person }, ctx);
				await assert.rejects(store.run({ id: "lost" }, ctx));
			}, context);
			await shows(`[data-rocket-need="2"]`);
			await browser.wait(
				`document.querySelector('[data-rocket-inbox-failed="lost"]').textContent.includes("Tidy the changelog.")`,
			);
			await browser.screenshot(join(SHOTS, "rocket-inbox-failed.png"));
			await browser.click(`[data-rocket-inbox-failed="lost"]`);
			await shows("[data-rocket-automation-failed]");

			// Go back to Pi Roam's own Inbox and merge from there!
			await page.open("/?app=pi.coding.app");
			await shows(`button[aria-label*="Inbox"]`);
			await browser.click(`button[aria-label*="Inbox"]`);
			await shows(`[data-coding-inbox-list] [data-coding-inbox-row]`);
			await browser.click(`[data-coding-inbox-list] [data-coding-inbox-row]`);
			await shows(`[data-rocket-request-form="merge"] [data-rocket-request-merge]`);
			await browser.click(`[data-rocket-request-merge]`);
			for (let i = 0; i < 100 && (await readField("status")) !== "merged"; i++)
				await new Promise((r) => setTimeout(r, 50));
			assert.equal(await readField("status"), "merged");
		} finally {
			await page.close(context);
		}
	},
);

it(
	"handles a fresh place with no projects: the add-project picker stays in view and a typed project opens and stays",
	{ skip: BROWSER_SKIP },
	async () => {
		const page = await openPage(
			{ plugins: [ROOT], shipped: [faux, places], builtIn, as: machineOwner, viewport: DESKTOP },
			context,
		);
		try {
			const { browser } = page;
			const shows = (what: string) => browser.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
			await page.open("/?app=rocket.app");
			await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
			await browser.click(`[data-rocket-tab="projects"]`);
			await browser.wait(`document.querySelector("[data-rocket-projects]").dataset.rocketProjects === "0"`);
			await browser.wait(`document.querySelector("nav").innerText.includes("No repositories yet.")`);
			await browser.screenshot(join(SHOTS, "rocket-0a-no-projects.png"));

			// With no projects, adding one still shows its whole list inside the window.
			await browser.click("[data-rocket-add-project]");
			await shows(`[data-rocket-option="acme/shop"]`);
			const fits = await browser.evaluate<boolean>(
				`(() => {
					const list = document.querySelector("[data-rocket-options]").getBoundingClientRect();
					const option = document.querySelector('[data-rocket-option="acme/shop"]');
					const box = option.getBoundingClientRect();
					const y = box.top + box.height / 2;
					return (
						list.left >= 0 &&
						list.right <= innerWidth &&
						list.top >= 0 &&
						list.bottom <= innerHeight &&
						option.contains(document.elementFromPoint(box.left + 8, y)) &&
						option.contains(document.elementFromPoint(box.right - 8, y))
					);
				})()`,
			);
			assert.equal(fits, true, "the add-project list stays inside the window");
			await browser.screenshot(join(SHOTS, "rocket-0b-no-projects-picker.png"));

			// A project typed by owner/name opens on Enter, even when GitHub's list has no match.
			await browser.type("[data-rocket-add-project]", "acme/new-project");
			await browser.wait(`document.querySelector("[data-rocket-options]").dataset.rocketOptions === "0"`);
			await browser.enter();
			await shows(`[data-rocket-project-page="acme/new-project"]`);
			await browser.wait(`document.querySelector("[data-rocket-options]") === null`);
			await shows(`[data-rocket-tree="acme/new-project"]`);
			await browser.wait(`!document.querySelector("nav").innerText.includes("No repositories yet.")`);
			await browser.screenshot(join(SHOTS, "rocket-0c-new-project-page.png"));

			// Its instructions keep it listed after leaving its page, with no threads yet.
			const rules = `[data-rocket-project-page="acme/new-project"] [data-rocket-instructions="acme/new-project"]`;
			await browser.click(`[data-rocket-project-page="acme/new-project"] [data-rocket-project-tab="about"]`);
			await browser.settled(`${rules} textarea`);
			await browser.type(`${rules} textarea`, "Run npm test.");
			await browser.settled(`${rules} textarea`);
			await browser.click(`${rules} [data-rocket-instructions-save]`);
			await browser.wait(`document.querySelector(${JSON.stringify(rules)}).innerText.includes("Saved")`);
			await browser.click(`[data-rocket-nav="home"]`);
			await shows(`[data-rocket-project="acme/new-project"]`);
			const card = await browser.evaluate<string>(
				`document.querySelector('[data-rocket-project="acme/new-project"]').innerText`,
			);
			assert.ok(card.includes("No threads yet"), card);
			assert.ok(!/NaN|Infinity/.test(card), card);
			await browser.screenshot(join(SHOTS, "rocket-0d-first-project-home.png"));

			// On a phone the add-project list still fits the screen.
			await browser.click(`[data-rocket-tab="projects"]`);
			await browser.click("[data-rocket-add-project]");
			await shows(`[data-rocket-option="acme/docs"]`);
			await browser.size(PHONE);
			const phoneFits = await browser.evaluate<boolean>(
				`(() => {
					const list = document.querySelector("[data-rocket-options]").getBoundingClientRect();
					const option = document.querySelector('[data-rocket-option="acme/docs"]');
					const box = option.getBoundingClientRect();
					const y = box.top + box.height / 2;
					return (
						list.left >= 0 &&
						list.right <= innerWidth &&
						list.top >= 0 &&
						list.bottom <= innerHeight &&
						option.contains(document.elementFromPoint(box.left + 8, y)) &&
						option.contains(document.elementFromPoint(box.right - 8, y))
					);
				})()`,
			);
			assert.equal(phoneFits, true, "the add-project list stays inside a phone screen");
			await browser.screenshot(join(SHOTS, "rocket-0e-no-projects-picker-phone.png"));
		} finally {
			await page.close(context);
		}
	},
);

it("shows the signed-in person's name in the sidebar, however long it is", { skip: BROWSER_SKIP }, async () => {
	const long = "Alexandria Montgomery-Washington of the Northern Workshop";
	const page = await openPage(
		{
			plugins: [ROOT],
			shipped: [faux, places],
			builtIn,
			as: async (server, ctx) => {
				const pi = await server.host.root(async (inner) => (await inner.get(Things, {})).pi({}, inner), ctx);
				return person(server, { name: long, in: [pi], role: "editor" }, ctx);
			},
			viewport: DESKTOP,
		},
		context,
	);
	try {
		const { browser } = page;
		await page.open("/?app=rocket.app");
		await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");
		await browser.wait(`document.querySelector("[data-rocket-who]")?.textContent === ${JSON.stringify(long)}`);
		const clipped = (await browser.call("Runtime.evaluate", {
			expression: `(() => { const el = document.querySelector("[data-rocket-who]"); return el !== null && el.scrollWidth > el.clientWidth; })()`,
			returnByValue: true,
		})) as { result: { value: boolean } };
		assert.equal(clipped.result.value, true, "a long name is truncated in the sidebar");
		await browser.screenshot(join(SHOTS, "rocket-who-long.png"));
		await browser.click(`[data-rocket-nav="settings"]`);
		await browser.wait(`document.querySelector("[data-rocket-settings-back]") !== null`);
		await browser.click(`[data-rocket-nav="stats"]`);
		await browser.wait(`document.querySelector("[data-rocket-stats]") !== null`);
		await browser.click(`[data-rocket-settings-back]`);
		await browser.wait(`document.querySelector("[data-rocket-who]")?.textContent === ${JSON.stringify(long)}`);
	} finally {
		await page.close(context);
	}
});

it(
	"supports Reviewer tab, Request changes in TaskView, Resume on stopped tasks, Automation editing, and RepoPicker refresh",
	{ skip: BROWSER_SKIP },
	async () => {
		await rm(merged, { force: true });
		const page = await openPage(
			{ plugins: [ROOT], shipped: [faux, places], builtIn, as: machineOwner, viewport: DESKTOP },
			context,
		);
		try {
			const { browser, server } = page;
			const shows = (what: string) => browser.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
			const remote = async (session: string) => {
				const client = await server.client({ kind: "worker", session: session as SessionId }, context);
				return <T>(call: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => client.root(call, context);
			};

			await page.open("/?app=rocket.app");
			await browser.settled("[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea");

			// 1. RepoPicker offers a live Refresh GitHub list action.
			await browser.click("[data-rocket-repo]");
			await shows("[data-rocket-repo-refresh]");
			await browser.click("[data-rocket-repo-refresh]");
			await shows(`[data-rocket-option="acme/shop"]`);
			await browser.click(`[data-rocket-option="acme/shop"]`);
			await browser.type(
				"[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea",
				"Verify end-to-end UX flows.",
			);
			await browser.enter();
			await shows(`[data-rocket-open="working"]:not([data-rocket-session=""])`);

			const builder = await browser.evaluate<string>(
				`document.querySelector("[data-rocket-open]").dataset.rocketSession`,
			);

			// 2. While reviewing, the Reviewer tab opens the reviewer's live session.
			await (await remote(builder))(async (ctx) => (await ctx.get(RocketRemote, {})).done(BUILT, ctx));
			await shows(`[data-rocket-open="reviewing"]:not([data-rocket-reviewer=""])`);
			await shows("[data-rocket-reviewer-tab]");
			await browser.click("[data-rocket-reviewer-tab]");
			await browser.wait(`location.pathname.endsWith("/reviewer")`);
			await browser.wait(`document.querySelector("[data-rocket-open]").innerText.includes("You are reviewing")`);

			const reviewer = await browser.evaluate<string>(
				`document.querySelector("[data-rocket-open]").dataset.rocketReviewer`,
			);
			await (await remote(reviewer))(async (ctx) => (await ctx.get(RocketRemote, {})).review(REVIEWED, ctx));
			await shows(`[data-rocket-open="ready"]`);

			// 3. Request changes directly on the ready task page (without leaving for Inbox).
			await shows("[data-rocket-task-changes]");
			await browser.click("[data-rocket-task-changes]");
			await shows("[data-rocket-task-changes-input]");
			await browser.type("[data-rocket-task-changes-input]", "Please handle empty payloads.");
			await browser.click("[data-rocket-task-changes-send]");
			await shows(`[data-rocket-open="working"]`);
			await browser.wait(
				`document.querySelector("[data-rocket-open]").innerText.includes("Please handle empty payloads.")`,
			);

			// 4. Stop the task, then resume directly from the stopped task's inline reply box.
			await browser.click("[data-rocket-stop]");
			await shows(`[data-rocket-open="stopped"]`);
			await shows(`[data-rocket-note] [data-rocket-reply]`);
			await browser.type(`[data-rocket-note] [data-rocket-reply]`, "Continue with the fix.");
			await browser.enter();
			await shows(`[data-rocket-open="working"]`);

			// 5. Automations: create and then edit an existing automation in place.
			await browser.click(`[data-rocket-nav="settings"]`);
			await browser.click(`[data-rocket-nav="automations"]`);
			await browser.settled("[data-rocket-automation-goal]");
			await browser.type("[data-rocket-automation-goal]", "Check outdated deps.");
			await browser.click("[data-rocket-automation-add]");
			await shows(`[data-rocket-automations="1"] [data-rocket-automation-edit]`);
			await browser.click("[data-rocket-automation-edit]");
			await browser.wait(`document.querySelector("[data-rocket-automation-add]").textContent.trim() === "Save"`);
			await browser.type("[data-rocket-automation-goal]", " Also check lockfile.");
			await browser.click("[data-rocket-automation-add]");
			await browser.wait(
				`document.querySelector("[data-rocket-automations]").textContent.includes("Also check lockfile.")`,
			);
			await shows(`[data-rocket-automations="1"]`);

			// 6. Switch back to Pi Roam's default Coding app via the subtle Rocket header dropdown (and verify Palette lists it).
			await browser.click("[data-rocket-settings-back]");
			await shows("[data-rocket-search]");
			await browser.click("[data-rocket-search]");
			await shows(`[data-rocket-command="app:pi.coding.app"]`);
			await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
			await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
			await browser.wait(`document.querySelector("[data-rocket-palette]") === null`);

			await shows("[data-rocket-app-switcher]");
			await browser.click("[data-rocket-app-switcher]");
			await shows(`[data-rocket-app-menu] [data-rocket-switch-app="pi.coding.app"]`);
			await shows(`[data-rocket-app-menu] [data-rocket-switch-app="rocket.app"]`);
			await browser.click(`[data-rocket-switch-app="pi.coding.app"]`);
			await browser.wait(`new URLSearchParams(location.search).get("app") === "pi.coding.app"`);
			await browser.wait(`document.querySelector("[data-rocket-app]") === null`);

			const errors = browser.errors.filter((line) => !line.includes("reads "));
			assert.equal(errors.length, 0, `the page logged errors: ${errors.join(" | ")}`);
		} finally {
			await page.close(context);
		}
	},
);

it(
	"selects the default model in the composer's picker, else the model picked last time, else the first offered",
	{ skip: BROWSER_SKIP },
	async () => {
		const page = await openPage(
			{ plugins: [ROOT], shipped: [faux, places], builtIn, as: machineOwner, viewport: DESKTOP },
			context,
		);
		try {
			const { browser, server } = page;
			const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: ["Ok."] }, context);
			const first: ModelChoice = { provider, model: ids.model("faux-1"), thinking: "medium" };
			const chosen: ModelChoice = { provider, model: ids.model("faux-thinking"), thinking: "low" };
			// A project in the place, so the automation form has a repository to save.
			await server.host.root(async (ctx) => {
				await makeThing(
					await ctx.get(Things, {}),
					TaskKind,
					{
						workspace: pi,
						name: "Seed project",
						input: { goal: "Seed a project.", repository: "acme/shop", model: chosen },
						by: { kind: "person", person: page.as.person },
					},
					ctx,
				);
			}, context);
			// Pi Roam's session defaults' model, changed in place on its one Session defaults thing (null clears it).
			const setDefault = (model: ModelChoice | null) =>
				server.host.root(async (ctx) => {
					const one = await ctx.get(OneThing, { kind: SessionDefaultsKind.name });
					const thing = one.thing.value as ThingId;
					assert.notEqual(thing, "");
					const ref = await ctx.get(SessionDefaultsKind.contract, { workspace: pi, thing });
					try {
						const edit = withTicks(ref, "edit");
						assert.notEqual(edit, undefined);
						await edit?.setFields({ model }, ctx);
					} finally {
						ref.release();
					}
				}, context);
			// Every task of the place with the model it stored.
			const tasks = () =>
				server.host.root(async (ctx) => {
					const listed = await ctx.get(ThingsList, { workspace: pi, kind: TaskKind.name, from: "" });
					const list = await listed.list.watch(ctx);
					try {
						const found: { goal: string; model: ModelChoice | null }[] = [];
						for (const row of list.value.rows) {
							const ref = await ctx.get(TaskKind.contract, { workspace: pi, thing: row.thing });
							try {
								const state = withTicks(ref, "read");
								if (state === undefined) continue;
								found.push({
									goal: state.goal.value as string,
									model: state.model.value as ModelChoice | null,
								});
							} finally {
								ref.release();
							}
						}
						return found;
					} finally {
						await list.stop();
					}
				}, context);
			const waitTask = async (goal: string) => {
				for (let i = 0; i < 200; i++) {
					const one = (await tasks()).find((each) => each.goal === goal);
					if (one !== undefined) return one;
					await new Promise((resolve) => setTimeout(resolve, 50));
				}
				throw new Error(`no task named ${goal}`);
			};
			const field = "[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea";
			const composerOpens = () => browser.settled(field);
			const shows = (what: string) => browser.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
			const pickerShows = (text: string) =>
				browser.wait(
					`document.querySelector("[data-providers-model-trigger]").textContent.includes(${JSON.stringify(text)})`,
				);
			const quickTask = async (goal: string) => {
				await composerOpens();
				if (
					await browser.evaluate<boolean>(
						`document.querySelector("[data-rocket-quick-mode]").ariaPressed !== "true"`,
					)
				)
					await browser.click("[data-rocket-quick-mode]");
				await browser.type(field, goal);
				await browser.enter();
				await shows(`[data-rocket-open]:not([data-rocket-session=""])`);
				return waitTask(goal);
			};

			// Neither a default nor a last pick: the picker shows the first offered model (faux-1), and sends it.
			await page.open("/?app=rocket.app");
			await composerOpens();
			await pickerShows("faux-1");
			await browser.screenshot(join(SHOTS, "rocket-model-first-offered.png"));
			assert.deepEqual(await quickTask("First task."), { goal: "First task.", model: first });

			// Pi Roam's session defaults' model is the default the picker shows, with its thinking level, and sends.
			await setDefault(chosen);
			await page.open("/?app=rocket.app");
			await composerOpens();
			await pickerShows("faux-thinking");
			await browser.wait(`document.querySelector("[data-providers-thinking]").textContent.includes("low")`);
			await browser.screenshot(join(SHOTS, "rocket-model-default.png"));
			assert.deepEqual(await quickTask("Default task."), { goal: "Default task.", model: chosen });

			// A pick in the picker is remembered on this device.
			await browser.click("[data-rocket-nav='home']");
			await composerOpens();
			await browser.click("[data-providers-model-trigger]");
			await shows(`[data-providers-model="faux-1"]`);
			await browser.click(`[data-providers-model="faux-1"]`);
			await pickerShows("faux-1");
			await browser.wait(
				`JSON.parse(localStorage.getItem("rocket.model")).provider === ${JSON.stringify(provider)} && JSON.parse(localStorage.getItem("rocket.model")).model === "faux-1"`,
			);

			// With no default, the picker shows the model picked last time (with its thinking level) and sends it.
			await setDefault(null);
			await page.open("/?app=rocket.app");
			await composerOpens();
			await pickerShows("faux-1");
			await browser.wait(`document.querySelector("[data-providers-thinking]") === null`);
			await browser.screenshot(join(SHOTS, "rocket-model-last-picked.png"));
			assert.deepEqual(await quickTask("Last task."), {
				goal: "Last task.",
				model: { ...chosen, model: ids.model("faux-1") },
			});

			// The automation form: it starts on the last picked model (no default is set), and a pick followed by Add
			// resets the form to that just-picked model, not to the one read when the page opened.
			await browser.click(`[data-rocket-nav="settings"]`);
			await browser.click(`[data-rocket-nav="automations"]`);
			await browser.settled("[data-rocket-automation-goal]");
			await pickerShows("faux-1");
			await browser.click("[data-providers-model-trigger]");
			await shows(`[data-providers-model="faux-thinking"]`);
			await browser.click(`[data-providers-model="faux-thinking"]`);
			await pickerShows("faux-thinking");
			await browser.type("[data-rocket-automation-goal]", "Check deps.");
			await browser.click("[data-rocket-automation-add]");
			await shows(`[data-rocket-automations="1"]`);
			await browser.wait(`document.querySelector("[data-rocket-automation-goal]").value === ""`);
			await pickerShows("faux-thinking");
			await browser.screenshot(join(SHOTS, "rocket-model-automation-after-add.png"));
			assert.deepEqual(
				await server.host.root(async (ctx) => {
					const store = await ctx.get(RocketStore, {});
					return store.automations.value.map((one) => ({ goal: one.goal, model: one.model }));
				}, context),
				[{ goal: "Check deps.", model: chosen }],
			);
			// Editing starts from the automation's model; a pick then Cancel resets to that pick too.
			await browser.click("[data-rocket-automation-edit]");
			await browser.wait(`document.querySelector("[data-rocket-automation-add]").textContent.trim() === "Save"`);
			await pickerShows("faux-thinking");
			await browser.click("[data-providers-model-trigger]");
			await shows(`[data-providers-model="faux-1"]`);
			await browser.click(`[data-providers-model="faux-1"]`);
			await pickerShows("faux-1");
			await browser.evaluate(
				`[...document.querySelectorAll("button")].find((each) => each.textContent.trim() === "Cancel").click()`,
			);
			await browser.wait(`document.querySelector("[data-rocket-automation-add]").textContent.trim() === "Add"`);
			await pickerShows("faux-1");

			const errors = browser.errors.filter((line) => !line.includes("reads "));
			assert.equal(errors.length, 0, `the page logged errors: ${errors.join(" | ")}`);
		} finally {
			await page.close(context);
		}
	},
);
