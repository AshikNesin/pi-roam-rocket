// A project's page in a real browser, with scripted models: its person asks in the real composer, a thread does it, its
// chip and its report show in the chat, a suggestion is pressed, the thread opens with its changes, a reviewed one is
// merged on what its proof says, and what the project is told and remembers is saved. Runs only when asked (PI_ROAM_BROWSER_TESTS=1 with CHROMIUM_BIN).

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type ThingId,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	owner as machineOwner,
	openPage,
	PHONE,
	person,
	SHOTS,
} from "@earendil-works/pi-roam/v1/testing";
import { WORKFLOWS } from "../src/domain/project.ts";
import {
	type Note,
	type ProjectHow,
	type ProjectId,
	ProjectKind,
	ProjectSpace,
	type ThreadHow,
	type ThreadId,
	ThreadKind,
	type ThreadProof,
} from "../src/project-contract.ts";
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
	await shows("[data-rocket-report] [data-selectable]");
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
	await browser.wait(
		`document.activeElement?.tagName === "H3" && document.activeElement?.textContent.includes("Repositories")`,
	);
	// The instructions and note bodies are read-only selectable regions.
	await shows("[data-rocket-instructions][data-selectable]");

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
	assert.equal(
		await browser.evaluate(
			`/search-module_input__/.test(document.querySelector("[data-rocket-thread-search]").className)`,
		),
		true,
	);
	await browser.click('[aria-label="Clear search"]');
	await browser.wait(`document.querySelector("[data-rocket-thread-search]").value === ""`);
	await browser.wait(`document.querySelectorAll("[data-rocket-thread-row]").length === 4`);

	// The board shows the same threads in columns by where they stand.
	assert.equal(
		await browser.evaluate(`document.querySelector('[aria-label="View mode"]')?.getAttribute("role")`),
		"group",
	);
	await browser.click(`[data-rocket-threads-mode="board"]`);
	await shows("[data-rocket-threads-board]");
	assert.equal(
		await browser.evaluate(
			`document.querySelector('[data-rocket-threads-mode="board"]')?.getAttribute("aria-pressed")`,
		),
		"true",
	);
	await browser.wait(`document.querySelectorAll("[data-rocket-board-col]").length === 4`);
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll("[data-rocket-board-col]")].map((one) => ({ name: one.dataset.rocketBoardCol, count: one.querySelectorAll("[data-rocket-thread]").length, head: one.querySelector("header").innerText.replace(/\\s+/g, " ").trim() }))`,
		),
		[
			{ name: "needs", count: 1, head: "Needs you 1" },
			{ name: "working", count: 1, head: "Working 1" },
			{ name: "done", count: 2, head: "Done 2" },
			{ name: "resolved", count: 1, head: "Resolved 1" },
		],
	);
	await shot("8a-board-dark");
	await theme("light");
	await shot("8a-board-light");
	await theme("dark");
	await browser.type("[data-rocket-thread-search]", "setting");
	await browser.wait(`document.querySelectorAll("[data-rocket-board-col]").length === 1`);
	await browser.wait(`document.querySelectorAll("[data-rocket-board-col] [data-rocket-thread]").length === 1`);
	await browser.escape();
	await browser.wait(`document.querySelectorAll("[data-rocket-board-col]").length === 4`);
	await browser.click(`[data-rocket-threads-mode="list"]`);
	await shows("[data-rocket-threads]");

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
	await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length === 0`);
	await shot("10-phone-chat");
	await browser.click("[data-rocket-side-toggle]");
	await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length > 0`);
	await shows('#rocket-side-more [data-rocket-side-name="Small Agents"]');
	assert.equal(
		await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
		true,
		"the open sidebar fits a phone",
	);
	await shot("10a-phone-menu");
	await browser.click("[data-rocket-side-toggle]");
	await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length === 0`);
	await browser.click("[data-rocket-pane-show]");
	await shows(PANE);
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	await shot("11-phone-threads");
	await browser.click(`[data-rocket-threads-mode="board"]`);
	await shows("[data-rocket-threads-board]");
	assert.equal(
		await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
		true,
		"the board scrolls inside the pane, not the page",
	);
	await shot("11a-phone-board");
	await browser.click(`[data-rocket-threads-mode="list"]`);
	await browser.click(`[data-rocket-thread-row="done"] [data-rocket-thread]`);
	await shows("[data-rocket-thread-open]");
	await shot("12-phone-thread");
	await browser.click("[data-rocket-pane-hide]");
	await gone(PANE);
	await browser.size(DESKTOP);

	await browser.click("[data-rocket-project-menu]");
	await browser.click(`[data-rocket-project-do="archive"]`);
	await browser.wait(
		`document.querySelector("[data-things-confirm-popover]")?.getAttribute("data-rocket-project-archive-ask") === ""`,
	);
	// The host popover takes Rocket's dense look, Escape keeps the project, and the menu stays open.
	const popover = await browser.evaluate<{
		readonly font: string;
		readonly radius: string;
		readonly background: string;
		readonly border: string;
	}>(`(() => {
		const el = document.querySelector("[data-things-confirm-popover]");
		const c = getComputedStyle(el);
		return { font: c.fontSize, radius: c.borderTopLeftRadius, background: c.backgroundColor, border: c.borderTopWidth };
	})()`);
	assert.equal(popover.font, "13px");
	assert.equal(popover.radius, "10px");
	assert.equal(popover.border, "1px");
	assert.notEqual(popover.background, "rgba(0, 0, 0, 0)");
	await browser.escape();
	await gone("[data-things-confirm-popover]");
	assert.equal(await browser.evaluate(`document.activeElement?.getAttribute("data-rocket-project-do")`), "archive");
	await browser.click(`[data-rocket-project-do="archive"]`);
	await browser.wait(
		`document.querySelector("[data-things-confirm-popover]")?.getAttribute("data-rocket-project-archive-ask") === ""`,
	);
	await browser.click("[data-rocket-project-archive-ask] [data-things-confirm-go]");
	await browser.wait(`location.pathname.endsWith("/projects")`);
	assert.equal(browser.errors.join("\n"), "");
});

const PULL = "https://github.com/acme/shop/pull/7";
const CHECKED = [{ what: "Names with spaces log in.", how: "npm test -- login", saw: "48 passed" }];
const handsOver = (args: object) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__report(${JSON.stringify({ needsAnswer: false, pr: PULL, checked: CHECKED, untested: "Windows.", ...args })});`,
	});
const judges = (args: object) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__review(${JSON.stringify({ commit: "0123456789", checked: [{ what: "The trim is covered.", how: "Read src/login.test.ts", saw: "It fails without the change." }], findings: "", ...args })});`,
	});
const remembers = (title: string, body: string) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__remember(${JSON.stringify({ title, body })});`,
	});
/** Merges the project's newest thread, whichever it is. */
const MERGES = callAnswer("codemode", {
	code: "const { threads } = await tools.rocket__project__threads({}); return await tools.rocket__project__merge_thread({ thread: threads[0].id });",
});

/** Changes how a project works, as its person would. */
const tune = (space: WorkspaceId, change: Partial<Pick<ProjectHow, "workflow" | "reviewerModel">>) =>
	rocket.server.host.root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: ProjectKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const thing = listed.value.rows[0]!.thing as ProjectId;
		await listed.stop();
		list.release();
		const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing });
		await withTicks(ref, "edit")!.tune(change, ctx);
		ref.release();
		return thing;
	}, context);
/** Writes what Rocket alone writes: a thread's review, its proof, or a project's note. */
const track = (
	space: WorkspaceId,
	thread: ThingId,
	change: Partial<Pick<ThreadHow, "stage" | "reviewer" | "round" | "merged">> & { proof?: ThreadProof },
) =>
	rocket.server.host.root(async (ctx) => {
		const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing: thread as ThreadId });
		await withTicks(ref, "ops")!.track(change, ctx);
		ref.release();
	}, context);
const note = (space: WorkspaceId, thing: ProjectId, given: Note) =>
	rocket.server.host.root(async (ctx) => {
		const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing });
		await withTicks(ref, "ops")!.track({ note: given }, ctx);
		ref.release();
	}, context);

const OPTIONS = { skip: BROWSER_SKIP, timeout: 60_000 } as const;

it("renders Markdown emphasis in a thread's verification note", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Emphasis", { color: "teal" });
	const thread = await rocket.thread(
		space,
		{ title: "Bold the note", brief: "Bold it." },
		{ status: "done", report: "Done." },
	);
	await track(space, thread, {
		proof: {
			by: "reviewer",
			at: Date.now(),
			round: 1,
			pass: true,
			commit: "0123456789",
			checked: CHECKED,
			note: "**Global instructions** is merged with `src/login.ts:2`.",
		},
	});
	await rocket.open(`space/${space}`);
	await browser.click(`[data-rocket-thread="${thread}"]`);
	await browser.click(`[data-rocket-thread-tab="proof"]`);
	await browser.wait(
		`document.querySelector("[data-rocket-proof-note] strong")?.textContent === "Global instructions"`,
	);
	const said = await browser.text("[data-rocket-proof-note]");
	assert.match(said, /Global instructions is merged with src\/login\.ts:2/);
	assert.ok(!said.includes("**"), "emphasis shows as bold, not literal asterisks");
	assert.equal(browser.errors.join("\n"), "");
});

it("reviews a thread, shows its proof, and merges it from its view", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Reviewed", {
		icon: "flask",
		color: "green",
		repositories: ["acme/shop"],
		coordinatorModel: await rocket.model("Reviewing boss", [
			startsThread({ title: "Trim names at login", brief: "Trim them." }),
			"Started.",
			"It asks whether two spaces count.",
			"It passed its review: merge it when you like.",
		]),
		threadModel: await rocket.model("Reviewed hand", [
			handsOver({ summary: "Login trims the name." }),
			"Reported.",
			// Sent back, it asks; answered, it hands over again.
			reports({ summary: "Should two spaces count as one?", needsAnswer: true }),
			"Asked.",
			handsOver({ summary: "Login trims the name, and a test covers it.", untested: "" }),
			"Reported again.",
		]),
	});
	const strict = await rocket.model("Strict judge", [
		judges({ pass: false, findings: "`src/login.ts:2` has no test for a name with two spaces." }),
		"Sent back.",
	]);
	const kind = await rocket.model("Kind judge", [judges({ pass: true }), "Passed."]);
	await tune(space, { workflow: WORKFLOWS.reviewed, reviewerModel: strict });
	await rocket.open(`space/${space}`);
	await browser.settled(`${CHAT} [contenteditable]`);
	await browser.type(`${CHAT} [contenteditable]`, "Names with spaces can't log in.");
	await browser.enter();
	await browser.click(`${CHAT} [data-rocket-chip-open]`);
	await shows(`${PANE} [data-rocket-thread-open="needs"]`);
	await says(`[data-rocket-thread-tab="proof"]`, "Verification");
	assert.equal(
		await browser.evaluate(`document.querySelector('[aria-label="Thread view"]')?.getAttribute("role")`),
		"group",
	);
	assert.equal(
		await browser.evaluate(`document.querySelector('[data-rocket-thread-tab="chat"]')?.getAttribute("aria-pressed")`),
		"true",
	);
	assert.equal(
		await browser.evaluate(
			`/segmented-control-module_item__/.test(document.querySelector('[data-rocket-thread-tab="proof"]').className)`,
		),
		true,
	);
	await browser.click(`[data-rocket-thread-tab="proof"]`);
	assert.equal(
		await browser.evaluate(
			`document.querySelector('[data-rocket-thread-tab="proof"]')?.getAttribute("aria-pressed")`,
		),
		"true",
	);
	await says(`[data-rocket-proof="reviewer"][data-rocket-proof-pass="false"]`, "Sent back");
	await says(`[data-rocket-proof="reviewer"] [data-rocket-proof-note]`, "src/login.ts:2");
	await says(`[data-rocket-proof="thread"]`, "Not checked: Windows.");
	await says(`[data-rocket-proof="thread"]`, "npm test -- login");
	const entries = () =>
		browser.evaluate<string>(
			`[...document.querySelectorAll("[data-rocket-proof]")].map((one) => one.dataset.rocketProof + one.dataset.rocketProofPass).join()`,
		);
	assert.equal(await entries(), "reviewerfalse,threadtrue", "the newest stands first");
	await shot("14-proof");
	await browser.click(`[data-rocket-thread-tab="reviewer"]`);
	await says("[data-rocket-thread-reviewer-chat]", "Sent back.");
	await shot("15-reviewer");
	await browser.click(`[data-rocket-thread-tab="diff"]`);
	await browser.wait(`location.pathname.endsWith("/diff")`);
	await browser.click(`[data-rocket-thread-tab="proof"]`);
	await shows("[data-rocket-proofs]");
	await browser.wait(`location.pathname.endsWith("/proof")`);

	// Its reviewer objects: merging takes a second word.
	await shows(`${PANE} [data-rocket-pull-status="open"]`);
	await browser.click("[data-rocket-thread-merge]");
	await says("[data-rocket-thread-merge-asking]", "Its review hasn't passed. Merge anyway?");
	await browser.settled("[data-rocket-thread-merge-asking]");
	await shot("16-merge-anyway");
	await browser.escape();
	await gone("[data-rocket-thread-merge-asking]");

	// Answered in its own chat, it is reviewed again, and passes.
	await tune(space, { reviewerModel: kind });
	await browser.click(`[data-rocket-thread-tab="chat"]`);
	await browser.settled(`${PANE} [contenteditable]`);
	await browser.type(`${PANE} [contenteditable]`, "Yes, one.");
	await browser.enter();
	await shows(`${PANE} [data-rocket-thread-open="done"]`);
	await browser.click(`[data-rocket-thread-tab="proof"]`);
	await shows(`[data-rocket-proof="reviewer"][data-rocket-proof-pass="true"]`);
	assert.equal(await entries(), "reviewertrue,threadtrue,reviewerfalse,threadtrue");
	await says(CHAT, "merge it when you like");
	await browser.click("[data-rocket-thread-merge]");
	await shows(`${PANE} [data-rocket-thread-open="resolved"][data-rocket-thread-stand="merged"]`);
	assert.equal(await browser.text("[data-rocket-thread-state]"), "Merged");
	await shows(`${PANE} [data-rocket-pull-status="merged"]`);
	await gone("[data-rocket-thread-merge]");
	await shows(`${CHAT} [data-rocket-chip="merged"]`);
	await gone(`[data-rocket-suggestion^="Merge"]`);
	await shot("17-merged");
	await browser.click("[data-rocket-thread-expand]");
	await theme("light");
	await shot("17-merged-wide-light");
	await browser.click("[data-rocket-thread-expand]");
	await theme("dark");
	assert.equal(browser.errors.join("\n"), "");
});

it("says how each thread's review and pull request stand, and merges a passed one at once", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Stands", { color: "blue", repositories: ["acme/shop"] });
	await tune(space, { workflow: WORKFLOWS.reviewed });
	const thread = (title: string, then: Parameters<typeof rocket.thread>[2]) =>
		rocket.thread(space, { title, brief: title }, then);
	const changes = { files: 3, added: 41, removed: 7 };
	const passed = (commit: string): ThreadProof => ({
		by: "reviewer",
		at: Date.now(),
		round: 1,
		pass: true,
		commit,
		checked: CHECKED,
		note: "",
	});
	const reading = await thread("Cache the search index between runs", {
		status: "working",
		doing: "Reading src/index.ts",
		pr: PULL,
		changes,
	});
	await track(space, reading, { stage: "reviewing", round: 2 });
	const ready = await thread("Show the build's size on every pull request", {
		status: "done",
		report: "It shows now.",
		pr: PULL,
		changes,
	});
	await track(space, ready, { proof: passed("0123456789abcdef") });
	const odd = await thread("Moved elsewhere", { status: "done", report: "Moved.", pr: "https://example.com/pull/9" });
	await track(space, odd, { proof: passed("") });
	const over = await thread("Drop the old setting", { status: "resolved", report: "Gone.", pr: PULL, changes });
	await track(space, over, { merged: true });

	await rocket.open(`space/${space}`);
	await shows(`[data-rocket-thread-stand="reviewing"]`);
	await browser.click(`[data-rocket-thread-toggle="resolved"]`);
	await says(`[data-rocket-thread-stand="reviewing"]`, "In review · round 2");
	await says(`[data-rocket-thread-stand="merged"]`, "Merged");
	// A list asks GitHub nothing: only what the thread itself knows shows there.
	assert.equal(await browser.evaluate(`document.querySelectorAll('${PANE} [data-rocket-pull-status]').length`), 1);
	await shows(`${CHAT} [data-rocket-chip="reviewing"]`);
	await shows(`${CHAT} [data-rocket-chip="merged"]`);
	await shot("18-stands");
	await theme("light");
	await shot("18-stands-light");
	await theme("dark");

	await browser.click(`[data-rocket-thread="${reading}"]`);
	assert.equal(await browser.text("[data-rocket-thread-state]"), "In review · round 2");
	await gone("[data-rocket-thread-merge]");
	await browser.click("[data-rocket-thread-back]");

	// What is refused is said, and nothing looks merged.
	await browser.click(`[data-rocket-thread="${odd}"]`);
	await browser.click("[data-rocket-thread-merge]");
	await says("[data-rocket-refused]", "The thread has no pull request to merge");
	await gone(`[data-rocket-thread-stand="merged"]`);
	await shot("19-refused");
	await browser.click("[data-rocket-thread-back]");

	await browser.click(`[data-rocket-thread="${ready}"]`);
	await shows(`${PANE} [data-rocket-pull-status="open"]`);
	await browser.settled("[data-rocket-thread-merge]");
	await shot("20-ready");
	await browser.size(PHONE);
	await browser.settled("[data-rocket-thread-merge]");
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	await shot("21-phone-ready");
	await browser.size(DESKTOP);
	await browser.click("[data-rocket-thread-merge]");
	await shows(`[data-rocket-thread-stand="merged"]`);
	assert.equal(browser.errors.join("\n"), "");
});

it("draws what the coordinator merged, and never a refusal as a merge", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Merging", {
		color: "purple",
		repositories: ["acme/shop"],
		coordinatorModel: await rocket.model("Merging boss", [
			startsThread({ title: "Fix the login", brief: "Fix it.", workflow: "pull-request" }),
			"Started.",
			// Woken by the thread's report, no person asked: refused.
			MERGES,
			"It is ready to merge.",
			MERGES,
			"Merged.",
		]),
		threadModel: await rocket.model("Merging hand", [handsOver({ summary: "Fixed." }), "Reported."]),
	});
	await rocket.open(`space/${space}`);
	await browser.settled(`${CHAT} [contenteditable]`);
	await browser.type(`${CHAT} [contenteditable]`, "Fix the login.");
	await browser.enter();
	await says(CHAT, "It is ready to merge.");
	await says(CHAT, "Not merged:");
	await gone(`${CHAT} [data-rocket-chip="merged"]`);
	await shot("22-refused-in-chat");
	await browser.type(`${CHAT} [contenteditable]`, "Merge it.");
	await browser.enter();
	await shows(`${CHAT} [data-rocket-chip="merged"]`);
	await says(CHAT, "Merged.");
	// Each call says what came of it: the first was refused, and stays so.
	await browser.wait(
		`[...document.querySelectorAll("${CHAT} [data-rocket-chip]")].map((one) => one.innerText.split(/[:\\s]/)[0]).filter((one) => one === "Not" || one === "Merged").slice(-2).join() === "Not,Merged"`,
	);
	await shot("23-merged-in-chat");
	assert.equal(browser.errors.join("\n"), "");
});

it("keeps notes: a person's, and those its agents write", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Memory", {
		icon: "book",
		color: "yellow",
		coordinatorModel: await rocket.model("Noting boss", [
			remembers("Deploys are on Fridays", "Never on Monday."),
			"I'll remember that.",
		]),
	});
	await rocket.open(`space/${space}`);
	await browser.click(`[data-rocket-pane-tab="context"]`);
	await shows("[data-rocket-memory-empty]");
	await shot("24-memory-empty");
	await browser.click("[data-rocket-note-add]");
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll("[data-rocket-note-form] label")].map((one) => one.textContent.trim())`,
		),
		["Title", "Details"],
	);
	assert.equal(
		await browser.evaluate(`document.querySelector("[data-rocket-note-title]").labels[0]?.textContent.trim()`),
		"Title",
	);
	assert.equal(
		await browser.evaluate(`document.querySelector("[data-rocket-note-body]").labels[0]?.textContent.trim()`),
		"Details",
	);
	assert.equal(
		await browser.evaluate(
			`/button-module_root__/.test(document.querySelector("[data-rocket-note-save]").className)`,
		),
		true,
	);
	await browser.type("[data-rocket-note-title]", "Use pnpm");
	await browser.type("[data-rocket-note-body]", "Not npm.\nThe lockfile is pnpm's.");
	await browser.click("[data-rocket-note-save]");
	const about = (words: string) =>
		browser.wait(`document.querySelector("[data-rocket-note-about]")?.textContent === ${JSON.stringify(words)}`);
	await about("You · now");
	await browser.click("[data-rocket-note-open]");
	await says("[data-rocket-note-text]", "The lockfile is pnpm's.");
	await shows("[data-rocket-note-text][data-selectable]");
	await browser.click("[data-rocket-note-edit]");
	await browser.wait(`document.activeElement?.hasAttribute("data-rocket-note-title")`);
	await browser.evaluate(`document.querySelector("[data-rocket-note-title]").select()`);
	await browser.call("Input.insertText", { text: "Use pnpm 12" });
	await shot("25-note-edit");
	await browser.click("[data-rocket-note-save]");
	await says("[data-rocket-note]", "Use pnpm 12");

	// The coordinator's own note is one small line in the chat, which opens it.
	await browser.type(`${CHAT} [contenteditable]`, "We deploy on Fridays, remember that.");
	await browser.enter();
	await says(`${CHAT} [data-rocket-noted]`, "Noted: Deploys are on Fridays");
	await browser.click(`[data-rocket-pane-tab="threads"]`);
	await browser.click(`${CHAT} [data-rocket-noted-open]`);
	await says("[data-rocket-note-text]", "Never on Monday.");
	await about("Coordinator · now");
	await says(CHAT, "I'll remember that.");
	await browser.settled("[data-rocket-note]");
	await shot("26-memory");
	await theme("light");
	await shot("26-memory-light");
	await theme("dark");

	// Deleting asks once, in place.
	await browser.click("[data-rocket-note-delete]");
	await shows("[data-rocket-note-delete-sure]");
	assert.equal(
		await browser.evaluate(
			`/button-module_root__/.test(document.querySelector("[data-rocket-note-delete-sure]").className)`,
		),
		true,
	);
	await browser.escape();
	await gone("[data-rocket-note-delete-sure]");
	await browser.click("[data-rocket-note-delete]");
	await shot("27-note-delete");
	await browser.click("[data-rocket-note-delete-sure]");
	await browser.wait(`document.querySelectorAll("[data-rocket-note]").length === 1`);
	await says(`${CHAT} [data-rocket-noted="gone"]`, "not in memory");
	// Focus moves to the next note row, not to the body.
	await browser.wait(
		`document.activeElement?.hasAttribute("data-rocket-note-open") && document.activeElement?.textContent.includes("Use pnpm 12")`,
	);

	await browser.click(`[data-rocket-switch="autoMemory"]`);
	await says(`[data-rocket-context="memory"]`, "Only you write notes.");
	await browser.wait(`document.querySelector('[data-rocket-switch="autoMemory"][aria-checked="false"]') !== null`);

	// What a thread learned stands under its report, and its name on the note opens it.
	const ask = { title: "Run the tests", brief: "Run them." };
	const hand = await rocket.model("Noting hand", [
		remembers("Tests need Postgres", "Start it with `make db`."),
		"They pass.",
	]);
	await browser.click(`[data-rocket-switch="autoMemory"]`);
	await browser.wait(`document.querySelector('${`[data-rocket-context="memory"]`}').innerText.includes("They keep")`);
	await rocket.thread(space, { ...ask, model: hand });
	await says(`${CHAT} [data-rocket-report]`, "Noted: Tests need Postgres");
	await browser.click(`${CHAT} [data-rocket-report] [data-rocket-noted-open]`);
	await says("[data-rocket-note-text]", "make db");
	await shot("28-learned");
	await browser.click("[data-rocket-note-thread]");
	await shows(`${PANE} [data-rocket-thread-open="done"]`);
	await browser.click("[data-rocket-thread-back]");
	await browser.click(`[data-rocket-switch="autoMemory"]`);
	await browser.wait(`document.querySelector('[data-rocket-switch="autoMemory"][aria-checked="false"]') !== null`);

	// With many notes there is a field to find one, and a note outlives its thread's name.
	const thing = await tune(space, {});
	for (let at = 0; at < 9; at++)
		await note(space, thing, {
			id: `n${at}`,
			title: `Fact number ${at} about how this project is built, run and tested on every machine`,
			body: "",
			by: "thread",
			from: "gone",
			at: Date.now() - at * 3_600_000,
		});
	await browser.reload();
	await browser.click(`[data-rocket-pane-tab="context"]`);
	await browser.wait(`document.querySelectorAll("[data-rocket-note]").length === 11`);
	await shows(`[data-rocket-switch="autoMemory"][aria-checked="false"]`);
	await about("A thread · 8h");
	await shot("29-many-notes");
	await browser.type("[data-rocket-note-search]", "lockfile");
	await browser.wait(`document.querySelectorAll("[data-rocket-note]").length === 1`);
	await says("[data-rocket-note]", "Use pnpm 12");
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
		await browser.wait(
			`document.querySelector("[data-rocket-conversation-closed] [data-things-not-available]")?.getClientRects().length > 0`,
		);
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
				`["project-name] button", "instructions-edit]", "repository-add]", "repository-remove]", "thread-resolve]", "thread-merge]", "note-add]", "switch]", "pane-tab=settings]"]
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
