// A project's page in a real browser, with scripted models: its person asks in the real composer, a thread does it, its
// chip and its report show in the chat, a suggestion is pressed, the thread opens with its changes, and what the
// project is told is saved. Runs only when asked (PI_ROAM_BROWSER_TESTS=1 with CHROMIUM_BIN).

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	owner as machineOwner,
	openPage,
	PHONE,
	person,
	SHOTS,
} from "@earendil-works/pi-roam/v1/testing";
import { ProjectSpace, ThreadKind } from "../src/project-contract.ts";
import { cleanFixtures, prepareFixtures, ROOT } from "./harness.ts";
import { openRocket, reports, startsThread } from "./projects-fixture.ts";

let rocket: Awaited<ReturnType<typeof openRocket>>;
before(async () => {
	if (BROWSER_SKIP) return;
	rocket = await openRocket();
	rocket.browser.allowWarnings("Rocket's older hooks hold more than each page uses");
});
after(() => rocket?.close());

const shot = (name: string) => rocket.browser.screenshot(join(SHOTS, `project-${name}.png`));
const shows = (selector: string) =>
	rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0`);
const gone = (selector: string) => rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
const says = (selector: string, text: string) =>
	rocket.browser.wait(
		`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`,
	);
/** Switches the scheme, and waits for the colours that fade over. */
const theme = (to: "dark" | "light") =>
	rocket.browser.evaluate(
		`document.documentElement.dataset.colorScheme = ${JSON.stringify(to)}; new Promise((done) => setTimeout(done, 400))`,
	);

const CHAT = "[data-rocket-coordinator]";
const PANE = "[data-rocket-project-pane]";

it("asks, follows the thread, presses what is offered, and reads what changed", { skip: BROWSER_SKIP }, async () => {
	const { browser } = rocket;
	const folder = await rocket.changedRepository();
	// Longer than a settled script keeps of its calls: the chip finds its thread all the same.
	const brief = "Trim the name at login. ".repeat(60).trim();
	const space = await rocket.project("Shop", {
		icon: "rocket",
		color: "orange",
		repositories: ["acme/shop"],
		coordinatorModel: await rocket.model("Boss", [
			startsThread({ title: "Fix login for names with spaces", brief }),
			"I am starting the login fix now. It trims the name before the lookup, and adds a test for it.",
			"Names with spaces around them log in again, and a new test covers it. Nothing is pushed yet: say the word and I open a pull request.",
			"Opening it.",
		]),
		threadModel: await rocket.model("Hand", [
			reports({ summary: "Login **trims** the name now.\n\nI ran `npm test`: 48 passed.", folder }),
			"Reported.",
		]),
	});
	await rocket.open(`space/${space}`);
	await shows("[data-rocket-greeting]");
	await browser.settled(`${CHAT} [contenteditable]`);
	await shot("1-greeting");

	await browser.type(`${CHAT} [contenteditable]`, "People with a space in their name can't log in. Fix that.");
	await browser.enter();
	// The thread's own line in the chat, live until it is done.
	await shows(`${CHAT} [data-rocket-chip] [data-rocket-chip-open]`);
	await browser.wait(`document.querySelector("[data-rocket-greeting]")?.getClientRects().length > 0 !== true`);
	await shows(`${CHAT} [data-rocket-chip="done"]`);
	assert.match(await browser.text(`${CHAT} [data-rocket-chip-open]`), /^Fix login for names with spaces/);

	await shows("[data-rocket-report]");
	await says("[data-rocket-report]", "Login trims the name now.");
	assert.match(await browser.text("[data-rocket-report] [data-rocket-changes]"), /2 files\+2−1/);
	await browser.wait(`document.querySelector(${JSON.stringify(CHAT)}).innerText.includes("say the word")`);

	await browser.wait(`document.querySelectorAll("[data-rocket-suggestion]").length === 3`);
	await browser.settled("[data-rocket-suggestions]");
	const row = await browser.box("[data-rocket-suggestions]");
	const field = await browser.box(`${CHAT} [data-composer-field]`);
	assert.ok(row.y + row.height <= field.y, "the suggestions stand over the composer");
	await shot("2-suggestions-dark");
	await theme("light");
	await shot("2-suggestions-light");
	await theme("dark");

	// A press sends the prompt as the person, and the row is gone.
	await browser.click(`[data-rocket-suggestion="Open a pull request"]`);
	await gone("[data-rocket-suggestions]");
	await browser.wait(`document.querySelector(${JSON.stringify(CHAT)}).innerText.includes("Opening it.")`);
	assert.equal(await browser.evaluate(`document.querySelectorAll('[data-transcript-user="own"]').length`), 2);

	// The chip opens the thread beside the chat, its changes behind its Diff tab.
	await browser.click(`${CHAT} [data-rocket-chip-open]`);
	await shows(`${PANE} [data-rocket-thread-open="done"]`);
	await browser.wait(`/\\/t\\/[^/]+$/.test(location.pathname)`);
	await says(`${PANE} [data-rocket-conversation]`, "Trim the name at login.");
	await shot("3-thread");
	await browser.click("[data-rocket-thread-diff]");
	await browser.wait(`document.querySelector("[data-rocket-diff]")?.dataset.rocketDiff === "2"`);
	await browser.wait(`location.pathname.endsWith("/diff")`);
	await shot("4-diff");
	await browser.click("[data-rocket-thread-expand]");
	await browser.wait(`document.querySelector(${JSON.stringify(CHAT)}).getClientRects().length === 0`);
	await shot("5-diff-wide");
	await browser.click("[data-rocket-thread-expand]");

	// Put away, it says so and stands under Resolved.
	await browser.click("[data-rocket-thread-chat]");
	await browser.click("[data-rocket-thread-resolve]");
	await says("[data-rocket-thread-state]", "Write to pick it up again.");
	await shot("6-put-away");
	await browser.click("[data-rocket-thread-back]");
	await shows(`${PANE} [data-rocket-thread-toggle="resolved"][aria-expanded="false"]`);

	// Pi Roam's own coding app draws the same conversation, with no project around it: the lines are words, not doors.
	const session = await browser.evaluate<string>(
		`document.querySelector(${JSON.stringify(CHAT)}).dataset.rocketCoordinator`,
	);
	await rocket.page.open(`/at/w/${session}?app=pi.coding.app`);
	await says("[data-rocket-report]", "Login trims the name now.");
	await shows("[data-rocket-chip]");
	assert.equal(
		await browser.evaluate(`document.querySelector("[data-rocket-chip-open], [data-rocket-suggestions]")`),
		null,
	);
	await shot("6a-coding-app");
	assert.equal(browser.errors.join("\n"), "");
});

it("opens each of two threads of one title from its own line", { skip: BROWSER_SKIP }, async () => {
	const { browser } = rocket;
	const twice = { title: "Look again", brief: "Look." };
	const space = await rocket.project("Twins", {
		coordinatorModel: await rocket.model("Twin boss", [startsThread(twice), startsThread(twice), "Both started."]),
		threadModel: await rocket.model("Twin hand", ["Looked."]),
	});
	await rocket.open(`space/${space}`);
	await browser.settled(`${CHAT} [contenteditable]`);
	await browser.type(`${CHAT} [contenteditable]`, "Look twice.");
	await browser.enter();
	await says(CHAT, "Both started.");
	const started = `[...document.querySelectorAll("${CHAT} [data-rocket-chip-open]")].filter((one) => one.closest("[data-rocket-report]") === null).map((one) => one.dataset.rocketChipOpen)`;
	await browser.wait(`${started}.length === 2`);
	assert.equal(await browser.evaluate(`new Set(${started}).size`), 2, "each line knows its own thread");
	// Also after a reload, when only what was stored is there to tell them apart.
	await rocket.open(`space/${space}`);
	await browser.wait(`${started}.length === 2`);
	assert.equal(await browser.evaluate(`new Set(${started}).size`), 2, "and still does after a reload");
});

it("keeps what the project is told, and its repositories", { skip: BROWSER_SKIP }, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Docs", { icon: "book", color: "teal", repositories: ["acme/docs"] });
	await rocket.thread(
		space,
		{ title: "Compare search engines", brief: "Compare them.", type: "research" },
		{ status: "done", report: "Use **Pagefind**: it needs no server.\n\nMore below." },
	);
	await rocket.open(`space/${space}`);
	await browser.click(`[data-rocket-pane-tab="context"]`);
	await browser.click("[data-rocket-instructions-edit]");
	await browser.type("[data-rocket-instructions-text]", "Write plain English.\nRun `npm test` before you report.");
	await browser.click("[data-rocket-instructions-save]");
	await says("[data-rocket-instructions]", "Run `npm test` before you report.");

	await browser.click("[data-rocket-repository-add]");
	await browser.type("[data-rocket-repository-pick]", "nothing");
	await browser.enter();
	await browser.wait(`document.body.innerText.includes("Write it as owner/name.")`);
	await browser.evaluate(`document.querySelector("[data-rocket-repository-pick]").select()`);
	await browser.call("Input.insertText", { text: "acme/site" });
	await browser.enter();
	await shows(`[data-rocket-project-repository="acme/site"]`);
	await shot("7-context");
	await browser.click(`[data-rocket-repository-primary="acme/site"]`);
	await browser.wait(`document.querySelector("[data-rocket-project-repository]").innerText.includes("acme/site")`);
	await browser.click(`[data-rocket-repository-remove="acme/docs"]`);
	await gone(`[data-rocket-project-repository="acme/docs"]`);

	// A report opens its thread; Back is to Context again.
	await says("[data-rocket-report-open]", "Use Pagefind: it needs no server.");
	await browser.click("[data-rocket-report-open]");
	await shows("[data-rocket-thread-open]");
	await browser.click("[data-rocket-thread-back]");
	await shows("[data-rocket-instructions]");

	// What was saved is there after a reload.
	await browser.reload();
	await browser.click(`[data-rocket-pane-tab="context"]`);
	await says("[data-rocket-instructions]", "Write plain English.");
	assert.equal(await browser.evaluate(`document.querySelectorAll("[data-rocket-project-repository]").length`), 1);
	assert.equal(browser.errors.join("\n"), "");
});

it("renames, pins and hides from its head, groups its threads, and fits a phone", { skip: BROWSER_SKIP }, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Tiny Agents", {
		icon: "orbit",
		color: "purple",
		repositories: ["AshikNesin/tiny-agents"],
	});
	const seeds = [
		[
			"Choose the default search provider",
			{ status: "needs", report: "Which provider should be the default: **Exa** or Brave? Both have a key set." },
		],
		[
			"Auto-discover the gateway on the tailnet",
			{ status: "working", doing: "Running the tests in packages/gateway" },
		],
		[
			"Sync with the latest boilerplate",
			{
				status: "done",
				report: "The boilerplate's last four commits are in, with one conflict in the lockfile settled.",
				changes: { files: 12, added: 340, removed: 92 },
				pr: "https://github.com/AshikNesin/tiny-agents/pull/1013",
			},
		],
		["Trim the logs", { status: "stopped", report: "" }],
		[
			"Find the missing setting",
			{ status: "resolved", report: "It is under Settings, Bots.", pr: "https://github.com/a/b/pull/885" },
		],
	] as const;
	for (const [title, then] of seeds) await rocket.thread(space, { title, brief: title }, then);
	await rocket.open(`space/${space}`);
	await browser.wait(`document.querySelectorAll("[data-rocket-thread-group]").length === 4`);
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll("[data-rocket-thread-toggle]")].map((one) => one.innerText.trim())`,
		),
		["Needs you · 1", "Working · 1", "Done · 2", "Resolved · 1"],
	);
	await gone(`[data-rocket-thread-row="resolved"]`);
	// A line in the chat follows its thread: each of these reported a failed turn, and stands elsewhere since.
	for (const status of ["needs", "working", "done", "stopped", "resolved"])
		await shows(`${CHAT} [data-rocket-chip="${status}"]`);
	await shot("8-threads-dark");
	await theme("light");
	await shot("8-threads-light");
	await theme("dark");
	await browser.type("[data-rocket-thread-search]", "setting");
	await browser.wait(`document.querySelectorAll("[data-rocket-thread-row]").length === 1`);
	await browser.escape();
	await browser.wait(`document.querySelectorAll("[data-rocket-thread-row]").length === 4`);

	// Stopped at the side, it is stopped in the chat.
	await browser.click(`[data-rocket-thread-row="working"] [data-rocket-thread]`);
	await browser.click("[data-rocket-thread-stop]");
	await gone(`${CHAT} [data-rocket-chip="working"]`);
	await says("[data-rocket-thread-state]", "Stopped");
	await browser.click("[data-rocket-thread-back]");

	await browser.click("[data-rocket-project-name] button");
	await browser.call("Input.insertText", { text: "Small Agents" });
	await browser.enter();
	await says("[data-rocket-project-name]", "Small Agents");
	await browser.click("[data-rocket-project-pin]");
	await shows(`[data-rocket-project-pin][aria-pressed="true"]`);
	await browser.click("[data-rocket-project-menu]");
	await shows(`[data-rocket-project-do="archive"]`);
	await shot("9-menu");
	await browser.escape();
	await gone(`[data-rocket-project-do]`);

	// Hidden, the pane stays so after a reload.
	await browser.click("[data-rocket-pane-hide]");
	await gone(PANE);
	await browser.reload();
	await shows("[data-rocket-pane-show]");
	await gone(PANE);
	await browser.click("[data-rocket-pane-show]");
	await shows(PANE);

	await browser.size(PHONE);
	await gone(PANE);
	await shot("10-phone-chat");
	await browser.click("[data-rocket-pane-show]");
	await shows(PANE);
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	await shot("11-phone-threads");
	await browser.click(`[data-rocket-thread-row="done"] [data-rocket-thread]`);
	await shows("[data-rocket-thread-open]");
	await shot("12-phone-thread");
	await browser.click("[data-rocket-pane-hide]");
	await gone(PANE);
	await browser.size(DESKTOP);

	await browser.click("[data-rocket-project-menu]");
	await browser.click(`[data-rocket-project-do="archive"]`);
	await browser.wait(`location.pathname.endsWith("/projects")`);
	assert.equal(browser.errors.join("\n"), "");
});

it("shows one who may only read the project, and offers nothing they may not do", { skip: BROWSER_SKIP }, async () => {
	const fixtures = await prepareFixtures();
	const { faux, places, builtIn } = fixtures;
	let pi: WorkspaceId | undefined;
	const page = await openPage(
		{
			plugins: [ROOT],
			shipped: [faux, places],
			builtIn,
			viewport: DESKTOP,
			as: async (server, ctx) => {
				pi = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
				return person(server, { name: "Vera", in: [pi], role: "viewer" }, ctx);
			},
		},
		context,
	);
	try {
		const { browser, server } = page;
		browser.allowWarnings("Rocket's older hooks hold more than each page uses");
		const by = { kind: "person", person: (await machineOwner(server, context)).person } as const;
		const space = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = { repositories: ["acme/shop"], instructions: "Write plain English." };
			const { workspace } = await makeWorkspace(
				things,
				ProjectSpace,
				{ workspace: pi!, name: "Shop", input, by },
				ctx,
			);
			const brief = { title: "Look around", brief: "Look around." };
			await makeThing(things, ThreadKind, { workspace, name: brief.title, input: brief, by }, ctx);
			return workspace;
		}, context);
		await page.open(`/-/space/${space}?app=rocket.app`);
		await browser.evaluate(`document.documentElement.dataset.colorScheme = "dark"`);
		// A session is its owner's own until they share it.
		await browser.wait(`document.querySelector("[data-rocket-conversation-closed]")?.innerText.includes("private")`);
		await browser.wait(`document.querySelector("[data-rocket-thread-row]") !== null`);
		await browser.screenshot(join(SHOTS, "project-13-viewer.png"));
		await browser.click("[data-rocket-thread]");
		await browser.wait(`document.querySelector("[data-rocket-thread-open]") !== null`);
		await browser.click(`[data-rocket-pane-tab="context"]`);
		await browser.wait(
			`document.querySelector("[data-rocket-instructions]")?.innerText.includes("Write plain English.")`,
		);
		assert.deepEqual(
			await browser.evaluate(
				`["project-name] button", "instructions-edit]", "repository-add]", "repository-remove]", "thread-resolve]"]
					.filter((one) => document.querySelector("[data-rocket-" + one) !== null)`,
			),
			[],
		);
		assert.equal(browser.errors.join("\n"), "");
	} finally {
		await page.close(context);
		await cleanFixtures(fixtures);
	}
});
