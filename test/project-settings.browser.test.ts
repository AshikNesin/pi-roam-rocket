// A project's Settings tab in a real browser: every control saves itself and is there after a reload, the coordinator
// answers on the model picked for it, a workflow stays one that can be followed, and a project is deleted only by its
// name. Runs only when asked (PI_ROAM_BROWSER_TESTS=1 with CHROMIUM_BIN).

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, ThingsList, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { type ProjectId, ProjectKind } from "../src/project-contract.ts";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 60_000 } as const;

let rocket: Awaited<ReturnType<typeof openRocket>>;
before(async () => {
	if (BROWSER_SKIP) return;
	rocket = await openRocket();
	rocket.browser.allowWarnings("Rocket's older hooks hold more than each page uses");
});
after(() => rocket?.close());

const shot = (name: string) => rocket.browser.screenshot(join(SHOTS, `settings-${name}.png`));
const shows = (selector: string) =>
	rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0`);
const gone = (selector: string) => rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
const says = (selector: string, text: string) =>
	rocket.browser.wait(
		`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`,
	);
const theme = (to: "dark" | "light") =>
	rocket.browser.evaluate(
		`document.documentElement.dataset.colorScheme = ${JSON.stringify(to)}; new Promise((done) => setTimeout(done, 400))`,
	);

/** The project as the server keeps it. */
const kept = (space: WorkspaceId) =>
	rocket.server.host.root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: ProjectKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const thing = listed.value.rows[0]!.thing as ProjectId;
		await listed.stop();
		list.release();
		const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing });
		const read = withTicks(ref, "read")!;
		const now = {
			icon: read.icon.value,
			color: read.color.value,
			workflow: read.workflow.value,
			coordinator: read.coordinatorModel.value?.model,
			threads: read.threadModel.value?.model,
			reviewer: read.reviewerModel.value?.model,
		};
		ref.release();
		return now;
	}, context);

const SETTINGS = "[data-rocket-project-settings]";
const part = (name: string) => `[data-rocket-settings-part="${name}"]`;
/** Waits until what a part was given is saved. */
const saved = (name: string) =>
	rocket.browser.wait(`document.querySelector('${part(name)}').dataset.state !== "saving"`);
const card = (choices: string, choice: string) => `[data-rocket-choices="${choices}"] [data-rocket-choice="${choice}"]`;
const chosen = (choices: string) =>
	rocket.browser.evaluate<string | null>(
		`document.querySelector('[data-rocket-choices="${choices}"] :checked')?.closest("[data-rocket-choice]").dataset.rocketChoice ?? null`,
	);
const on = (name: string) =>
	rocket.browser.evaluate<string>(
		`document.querySelector('[data-rocket-switch="${name}"]').getAttribute("aria-checked")`,
	);
const pickModel = async (who: string, model: string) => {
	await rocket.browser.click(`[data-rocket-project-model="${who}"] [data-providers-model-trigger]`);
	await rocket.browser.click(`[data-providers-model="${model}"]`);
	await says(`[data-rocket-project-model="${who}"]`, model);
};

it("saves its name, look and models as they are picked, and has them after a reload", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Shop", {
		icon: "box",
		color: "blue",
		repositories: ["acme/shop"],
		coordinatorModel: await rocket.model("Boss", ["Hello."]),
	});
	await rocket.open(`space/${space}`);
	// Two ways in: the tab, and the project's menu.
	await browser.click("[data-rocket-project-menu]");
	await browser.click(`[data-rocket-project-do="settings"]`);
	await shows(SETTINGS);
	assert.equal(
		await browser.evaluate(`document.querySelector('[aria-label="Project pane"]')?.getAttribute("role")`),
		"group",
	);
	assert.equal(
		await browser.evaluate(
			`document.querySelector('[data-rocket-pane-tab="settings"]')?.getAttribute("aria-pressed")`,
		),
		"true",
	);
	assert.equal(
		await browser.evaluate(
			`/segmented-control-module_item__/.test(document.querySelector('[data-rocket-pane-tab="threads"]').className)`,
		),
		true,
	);
	await browser.click(`[data-rocket-pane-tab="threads"]`);
	await gone(SETTINGS);
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await browser.settled("[data-rocket-settings-name]");
	await says(`[data-rocket-project-model="reviewer"]`, "It uses the thread's own model.");
	await says(`[data-rocket-project-model="threads"]`, "They use Pi Roam's default model.");

	await browser.click("[data-rocket-settings-name]");
	await browser.evaluate(`document.querySelector("[data-rocket-settings-name]").select()`);
	await browser.call("Input.insertText", { text: "Storefront" });
	await browser.enter();
	await says("[data-rocket-project-name]", "Storefront");
	await browser.evaluate(`document.querySelector('${SETTINGS} [data-rocket-project-icon="flask"]').click()`);
	await browser.evaluate(`document.querySelector('${SETTINGS} [data-rocket-project-color="green"]').click()`);
	await saved("look");

	await pickModel("coordinator", "faux-thinking");
	await pickModel("threads", "faux-1");
	await pickModel("reviewer", "faux-1");
	await saved("models");
	// The coordinator's own composer is on it at once.
	await says("[data-rocket-coordinator] [data-providers-model-trigger]", "faux-thinking");
	await shot("1-models");

	await browser.reload();
	await says("[data-rocket-project-name]", "Storefront");
	await says("[data-rocket-coordinator] [data-providers-model-trigger]", "faux-thinking");
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await browser.settled("[data-rocket-settings-name]");
	assert.deepEqual(
		await browser.evaluate(
			`[document.querySelector("[data-rocket-settings-name]").value, document.querySelector("${SETTINGS} [data-rocket-project-icon]:checked").dataset.rocketProjectIcon, document.querySelector("${SETTINGS} [data-rocket-project-color]:checked").dataset.rocketProjectColor]`,
		),
		["Storefront", "flask", "green"],
	);
	await says(`[data-rocket-project-model="coordinator"]`, "faux-thinking");
	await says(`[data-rocket-project-model="threads"]`, "faux-1");
	await says(`[data-rocket-project-model="reviewer"]`, "faux-1");

	// Back on the defaults.
	await browser.click(`[data-rocket-model-default="reviewer"]`);
	await browser.click(`[data-rocket-model-default="threads"]`);
	await says(`[data-rocket-project-model="reviewer"]`, "It uses the thread's own model.");
	await says(`[data-rocket-project-model="threads"]`, "They use Pi Roam's default model.");
	await saved("models");
	const now = await kept(space);
	assert.deepEqual(
		[now.icon, now.color, now.coordinator, now.threads, now.reviewer],
		["flask", "green", "faux-thinking", undefined, undefined],
	);

	// What the server refuses is said there, and the name it had is back.
	await browser.evaluate(`{
		const field = document.querySelector("[data-rocket-settings-name]");
		field.focus();
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "long ".repeat(60));
		field.dispatchEvent(new Event("input", { bubbles: true }));
	}`);
	await browser.enter();
	await shows(`${part("look")} [data-rocket-refused]`);
	await browser.wait(`document.querySelector("[data-rocket-settings-name]").value === "Storefront"`);
	await shot("1a-refused");

	// Escape keeps the name it had.
	await browser.click("[data-rocket-settings-name]");
	await browser.call("Input.insertText", { text: "zzz" });
	await browser.escape();
	assert.equal(await browser.evaluate(`document.querySelector("[data-rocket-settings-name]").value`), "Storefront");
	assert.equal(browser.errors.join("\n"), "");
});

it("keeps the workflow picked, fine-tuned or not, and never one that can't be followed", OPTIONS, async () => {
	const { browser } = rocket;
	const space = await rocket.project("Flow", { icon: "bolt", color: "orange", repositories: ["acme/flow"] });
	await rocket.open(`space/${space}`);
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await browser.settled(card("workflow", "direct"));
	assert.equal(await chosen("workflow"), "direct");
	assert.equal(await browser.evaluate(`document.querySelector('${card("merge", "auto")} input').disabled`), true);

	// Each preset applies its own merge rule: Reviewed asks, YOLO merges by itself.
	await browser.click(card("workflow", "reviewed"));
	await saved("workflow");
	assert.deepEqual((await kept(space)).workflow, { pullRequest: true, review: true, proof: true, merge: "ask" });
	assert.equal(await chosen("merge"), "ask");
	await browser.click(card("workflow", "yolo"));
	await saved("workflow");
	assert.equal(await chosen("workflow"), "yolo");
	assert.equal(await chosen("merge"), "auto");
	await says(card("merge", "auto"), "its checks and the review have passed");
	await shot("2-workflow");
	assert.deepEqual((await kept(space)).workflow, { pullRequest: true, review: true, proof: true, merge: "auto" });
	await browser.click(card("workflow", "pull-request"));
	await saved("workflow");
	assert.equal(await chosen("merge"), "ask");
	assert.deepEqual((await kept(space)).workflow, { pullRequest: true, review: false, proof: false, merge: "ask" });
	await browser.click(card("merge", "auto"));
	await saved("workflow");
	await says(card("merge", "auto"), "Nobody reads it first.");
	assert.deepEqual((await kept(space)).workflow, { pullRequest: true, review: false, proof: false, merge: "auto" });

	await browser.click(`[data-rocket-project-fold="fine-tune"]`);
	await browser.click(`[data-rocket-switch="review"]`);
	await browser.wait(`document.querySelector('[data-rocket-choices="workflow"] :checked') === null`);
	await shot("3-fine-tune");
	await saved("workflow");
	await browser.reload();
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	// Unfolded by itself: none of the names says what is set.
	await shows(`[data-rocket-switch="review"][aria-checked="true"]`);
	assert.deepEqual(
		[await chosen("workflow"), await chosen("merge"), await on("pullRequest"), await on("proof")],
		[null, "auto", "true", "false"],
	);

	// Without the pull request there is nothing to review or to merge.
	await browser.click(`[data-rocket-switch="proof"]`);
	await browser.click(`[data-rocket-switch="pullRequest"]`);
	await shows(`[data-rocket-switch="review"][aria-checked="false"]:disabled`);
	await says(part("workflow"), "without one there is nothing to read");
	assert.equal(await chosen("merge"), "ask");
	await saved("workflow");
	await shot("4-without-pull-request");
	await browser.reload();
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await shows(`[data-rocket-switch="proof"][aria-checked="true"]`);
	assert.deepEqual((await kept(space)).workflow, { pullRequest: false, review: false, proof: true, merge: "ask" });
	await browser.click(card("workflow", "reviewed"));
	await saved("workflow");

	await theme("light");
	await shot("5-light");
	await theme("dark");
	await browser.size(PHONE);
	await browser.click("[data-rocket-project-menu]");
	await browser.click(`[data-rocket-project-do="settings"]`);
	await browser.settled("[data-rocket-settings-name]");
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	await shot("6-phone");
	await browser.size(DESKTOP);
	assert.equal(browser.errors.join("\n"), "");
});

it("archives, and deletes only by the project's name", OPTIONS, async () => {
	const { browser } = rocket;
	const kept = await rocket.project("Keep me", {});
	const doomed = await rocket.project("Old shop", { color: "red" });
	await rocket.thread(doomed, { title: "Look", brief: "Look." }, { status: "done", report: "Looked." });
	await rocket.open(`space/${doomed}`);
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await browser.click("[data-rocket-settings-delete]");
	await browser.settled("[data-rocket-settings-sure]");
	assert.equal(await browser.evaluate(`document.querySelector("[data-rocket-settings-delete-sure]").disabled`), true);
	await browser.type("[data-rocket-settings-typed]", "Old");
	await browser.enter();
	assert.equal(await browser.evaluate(`document.querySelector("[data-rocket-settings-delete-sure]").disabled`), true);
	// Escape is a way out, and what was typed is gone.
	await browser.escape();
	await gone("[data-rocket-settings-sure]");
	await browser.click("[data-rocket-settings-delete]");
	await browser.type("[data-rocket-settings-typed]", "Old shop");
	await browser.wait(`document.querySelector("[data-rocket-settings-delete-sure]").disabled === false`);
	await shot("7-delete");
	assert.equal(
		await browser.evaluate(
			`/button-module_root__/.test(document.querySelector("[data-rocket-settings-delete-sure]").className)`,
		),
		true,
	);
	await browser.click("[data-rocket-settings-delete-sure]");
	await browser.wait(`location.pathname.endsWith("/projects")`);
	await shows(`[data-rocket-project-name="Keep me"]`);
	await gone(`[data-rocket-project-name="Old shop"]`);
	await rocket.open(`space/${doomed}`);
	await shows("[data-rocket-project-missing]");

	await rocket.open(`space/${kept}`);
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await browser.click("[data-rocket-settings-archive]");
	await browser.wait(`location.pathname.endsWith("/projects")`);
	await gone(`[data-rocket-project-name="Keep me"]`);
	assert.equal(browser.errors.join("\n"), "");
});

it("makes a project that works the way picked in the sheet", OPTIONS, async () => {
	const { browser } = rocket;
	await rocket.open("projects");
	await browser.click("[data-rocket-side-new], [data-rocket-make-project]");
	await browser.settled("[data-rocket-new-project]");
	await browser.type("[data-rocket-project-name-field]", "Careful");
	await browser.click(`[data-rocket-project-fold="workflow"]`);
	assert.equal(await chosen("workflow"), "direct");
	assert.equal(
		await browser.evaluate(
			`document.querySelectorAll('[data-rocket-choices="workflow"] [data-rocket-choice]').length`,
		),
		4,
	);
	await browser.click(card("workflow", "reviewed"));
	await shot("8-new-project");
	await browser.click("[data-rocket-project-create]");
	await gone("[data-rocket-new-project]");
	await shows("[data-rocket-project-view]");
	const space = await browser.evaluate<WorkspaceId>(`location.pathname.split("/space/")[1]`);
	assert.deepEqual((await kept(space)).workflow, { pullRequest: true, review: true, proof: true, merge: "ask" });
	assert.equal(browser.errors.join("\n"), "");
});

it("makes a YOLO project from the sheet", OPTIONS, async () => {
	const { browser } = rocket;
	await rocket.open("projects");
	await browser.click("[data-rocket-side-new], [data-rocket-make-project]");
	await browser.settled("[data-rocket-new-project]");
	await browser.type("[data-rocket-project-name-field]", "Auto ship");
	await browser.click(`[data-rocket-project-fold="workflow"]`);
	await says(card("workflow", "yolo"), "YOLO");
	await browser.click(card("workflow", "yolo"));
	await shot("9-new-project-yolo");
	await browser.click("[data-rocket-project-create]");
	await gone("[data-rocket-new-project]");
	await shows("[data-rocket-project-view]");
	const space = await browser.evaluate<WorkspaceId>(`location.pathname.split("/space/")[1]`);
	assert.deepEqual((await kept(space)).workflow, { pullRequest: true, review: true, proof: true, merge: "auto" });
	assert.equal(browser.errors.join("\n"), "");
});
