// Steps views in a real browser: on a project's page they open in the right pane (from the coordinator or from an
// open thread) without splitting chat, support toggle/swap/Escape/Expand/hidden-pane/narrow/phone flows, and on the
// task page a solo steps tab stays visible and closable.

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, callAnswer, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { TaskKind } from "../src/contract.ts";
import { still } from "./harness.ts";
import { openRocket, reports, startsThread } from "./projects-fixture.ts";

let rocket: Awaited<ReturnType<typeof openRocket>>;
before(async () => {
	if (BROWSER_SKIP) return;
	rocket = await openRocket();
	rocket.browser.allowWarnings("Rocket's older hooks hold more than each page uses");
});
after(() => rocket?.close());

const shot = (name: string) => rocket.browser.screenshot(join(SHOTS, `steps-${name}.png`));
const shows = (selector: string) =>
	rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0`);
const gone = (selector: string) => rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
const hidden = (selector: string) =>
	rocket.browser.wait(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0 !== true`);
const says = (selector: string, text: string) =>
	rocket.browser.wait(
		`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`,
	);
const theme = (to: "dark" | "light") =>
	rocket.browser.evaluate(
		`document.documentElement.dataset.colorScheme = ${JSON.stringify(to)}; new Promise((done) => setTimeout(done, 400))`,
	);

const CHAT = "[data-rocket-coordinator]";
const PANE = "[data-rocket-project-pane]";
const ACTIVITY = "[data-transcript-activity]";

it(
	"opens steps in the right pane from coordinator and threads without splitting chat",
	{ skip: BROWSER_SKIP },
	async () => {
		const { browser } = rocket;
		const folder = await rocket.changedRepository();
		const space = await rocket.project("Tiny Agents", {
			icon: "bolt",
			color: "green",
			repositories: ["AshikNesin/tiny-agents"],
			coordinatorModel: await rocket.model("Coordinator", [
				startsThread({ title: "Rewrite README.md", brief: "Make README.md shorter and clearer." }),
				"Started the README rewrite thread.",
				"The README rewrite is done and looks much cleaner.",
				callAnswer("codemode", { code: 'return "checked";' }),
				"Everything in the repository looks good.",
			]),
			threadModel: await rocket.model("Thread", [
				reports({ summary: "Rewrote README.md to be concise and easy to skim.", folder }),
				"Reported back.",
			]),
		});

		await rocket.open(`space/${space}`);
		await browser.settled(`${CHAT} [contenteditable]`);

		// First coordinator turn runs a script (startsThread) and waits for the thread report.
		await browser.type(`${CHAT} [contenteditable]`, "Update the README so it is clear.");
		await browser.enter();
		await shows(`${CHAT} [data-rocket-chip="done"]`);
		await says(CHAT, "much cleaner");

		// Second coordinator turn runs another script, giving a second steps line to test swapping in place.
		await browser.type(`${CHAT} [contenteditable]`, "Double check the repo.");
		await browser.enter();
		await says(CHAT, "looks good");
		await browser.wait(`document.querySelectorAll(${JSON.stringify(`${CHAT} ${ACTIVITY}`)}).length >= 2`);

		// Compare chat width before and after opening steps from the coordinator.
		const chatBefore = await browser.box(CHAT);
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await shows(`${PANE} [data-transcript-steps]`);
		await shows(`${PANE} [data-rocket-side-close]`);
		assert.equal((await browser.text(`${PANE} [data-rocket-side-title]`)).trim(), "Steps");

		const chatAfter = await browser.box(CHAT);
		assert.ok(
			Math.abs(chatAfter.width - chatBefore.width) <= 1,
			`chat width stayed steady (${chatBefore.width} -> ${chatAfter.width})`,
		);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll(${JSON.stringify(`${CHAT} [data-pane-group]`)}).length`),
			0,
			"no split pane group inside chat",
		);
		assert.equal(
			await browser.evaluate(
				`document.querySelectorAll(${JSON.stringify(`${CHAT} ${ACTIVITY}`)}).item(0)?.getAttribute("aria-expanded")`,
			),
			"true",
			"pressed steps line stays marked while its steps are open",
		);

		// Expand the step so we can inspect its code block and nested details at the 26rem pane width.
		await browser.click(`${PANE} [data-transcript-steps] [data-step] button`);
		await new Promise((resolve) => setTimeout(resolve, 600));
		assert.equal(
			await browser.evaluate<boolean>(
				`(() => { const el = document.querySelector("${PANE} [data-rocket-side]"); return el !== null && el.scrollWidth <= el.clientWidth + 1; })()`,
			),
			true,
			"steps pane has no horizontal overflow at 26rem width",
		);
		await shot("1-coordinator-dark");
		await theme("light");
		await shot("2-coordinator-light");
		await theme("dark");

		// Pressing another run's line swaps in place (different run id, still one side view, marker moves).
		const firstRun = await browser.evaluate<string>(
			`document.querySelector("${PANE} [data-transcript-steps]")?.dataset.transcriptSteps ?? ""`,
		);
		await browser.evaluate(`document.querySelectorAll(${JSON.stringify(`${CHAT} ${ACTIVITY}`)}).item(1).click()`);
		await browser.wait(
			`(() => { const el = document.querySelector("${PANE} [data-transcript-steps]"); return el !== null && el.dataset.transcriptSteps !== "" && el.dataset.transcriptSteps !== ${JSON.stringify(firstRun)}; })()`,
		);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll("[data-rocket-side]").length`),
			1,
			"swapping runs replaces in place without piling up views",
		);
		assert.equal(
			await browser.evaluate(
				`document.querySelectorAll(${JSON.stringify(`${CHAT} ${ACTIVITY}`)}).item(1)?.getAttribute("aria-expanded")`,
			),
			"true",
		);

		// Pressing the same steps line again closes the side view and returns to the thread list.
		await browser.evaluate(`document.querySelectorAll(${JSON.stringify(`${CHAT} ${ACTIVITY}`)}).item(1).click()`);
		await gone(`${PANE} [data-rocket-side]`);
		await shows(`${PANE} [data-rocket-thread-row]`);

		// Open again, then Close button brings the thread list back.
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await browser.click(`${PANE} [data-rocket-side-close]`);
		await gone(`${PANE} [data-rocket-side]`);
		await shows(`${PANE} [data-rocket-thread-row]`);

		// Open again, then Escape closes it when focus is in the pane.
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await browser.escape();
		await gone(`${PANE} [data-rocket-side]`);
		await shows(`${PANE} [data-rocket-thread-row]`);

		// Escape with focus in the coordinator's composer does not close the side pane.
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await browser.click(`${CHAT} [contenteditable]`);
		await browser.escape();
		await shows(`${PANE} [data-rocket-side]`);

		// Expand works for steps too: hides chat, gives steps the full width, then collapses back.
		await browser.click(`${PANE} [data-rocket-thread-expand]`);
		await hidden(CHAT);
		await browser.click(`${PANE} [data-rocket-thread-expand]`);
		await shows(CHAT);
		await browser.click(`${PANE} [data-rocket-side-close]`);
		await gone(`${PANE} [data-rocket-side]`);

		// Open the thread in the right pane, then open its steps: steps replace the thread at full pane width.
		await browser.click(`${CHAT} [data-rocket-chip-open]`);
		await shows(`${PANE} [data-rocket-thread-open="done"]`);
		await shows(`${PANE} ${ACTIVITY}`);
		const paneBox = await browser.box(PANE);
		await browser.click(`${PANE} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await shows(`${PANE} [data-transcript-steps]`);
		await hidden(`${PANE} [data-rocket-thread-open]`);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll(${JSON.stringify(`${PANE} [data-pane-group]`)}).length`),
			0,
			"no split pane group inside the right pane",
		);
		const sideBox = await browser.box(`${PANE} [data-rocket-side]`);
		assert.ok(
			sideBox.width >= paneBox.width - 2,
			`steps take full pane width (${sideBox.width} vs ${paneBox.width})`,
		);
		await shot("3-thread");

		// Back returns to the thread.
		await browser.click(`${PANE} [data-rocket-side-back]`);
		await gone(`${PANE} [data-rocket-side]`);
		await shows(`${PANE} [data-rocket-thread-open="done"]`);
		await browser.click("[data-rocket-thread-back]");
		await shows(`${PANE} [data-rocket-thread-row]`);

		// With the pane hidden: opening steps shows it, and closing hides it again.
		await browser.click("[data-rocket-pane-hide]");
		await gone(PANE);
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await browser.click(`${PANE} [data-rocket-side-close]`);
		await gone(PANE);
		await shows("[data-rocket-pane-show]");

		// Narrow project page (pane covers chat while viewport is still >= 48rem): opening covers, Close returns.
		await browser.size({ width: 820, height: 760, phone: false });
		await gone(PANE);
		await still(browser, `${CHAT} ${ACTIVITY}`);
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows(`${PANE} [data-rocket-side]`);
		await hidden(CHAT);
		await browser.click(`${PANE} [data-rocket-side-close]`);
		await gone(PANE);
		await shows(CHAT);

		// At phone width (PHONE): opening covers, Close returns to chat.
		await browser.size(PHONE);
		await still(browser, `${CHAT} ${ACTIVITY}`);
		await browser.click(`${CHAT} ${ACTIVITY}`);
		await shows("[data-transcript-steps]");
		await shot("4-phone");
		await browser.click("[data-sheet-close], [data-rocket-side-close]");
		await gone("[data-transcript-steps]");
		await shows(CHAT);
		await browser.size(DESKTOP);

		assert.equal(browser.errors.join("\n"), "");
	},
);

it("shows a visible title and close button for steps opened on the task page", { skip: BROWSER_SKIP }, async () => {
	const { browser, server, pi, who } = rocket;
	const model = await rocket.model("TaskBuilder", [
		callAnswer("codemode", { code: 'return "ok";' }),
		"Checked the build and everything passed.",
	]);
	const task = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeThing(
			things,
			TaskKind,
			{
				workspace: pi,
				name: "Check the build",
				input: { goal: "Check the build.", repository: "acme/shop", quick: true, model },
				by: { kind: "person", person: who.person },
			},
			ctx,
		);
		return made.thing;
	}, context);

	await rocket.open(`t/${task}`);
	await shows("[data-rocket-open]");
	await says("[data-rocket-open]", "everything passed");
	await shows(`[data-rocket-open] ${ACTIVITY}`);

	// With only Chat open, its lone tab is hidden while its + button stays reachable.
	await browser.wait(`document.querySelector('[data-pane-tabs][data-pane-solo="transcript"]') !== null`);

	await browser.click(`[data-rocket-open] ${ACTIVITY}`);
	await shows("[data-rocket-open] [data-transcript-steps]");
	await shows('[data-pane-tab="side:pi.transcript.steps"] [data-pane-title]');
	assert.equal((await browser.text('[data-pane-tab="side:pi.transcript.steps"] [data-pane-title]')).trim(), "Steps");

	// The close button on the solo steps tab is visible and clickable.
	const closeState = await browser.evaluate<{
		readonly width: number;
		readonly height: number;
		readonly opacity: string;
		readonly pointerEvents: string;
	}>(`(() => {
		const btn = document.querySelector('[data-pane-close="side:pi.transcript.steps"]');
		if (!(btn instanceof HTMLElement)) return { width: 0, height: 0, opacity: "0", pointerEvents: "none" };
		const box = btn.getBoundingClientRect();
		const style = getComputedStyle(btn);
		return { width: box.width, height: box.height, opacity: style.opacity, pointerEvents: style.pointerEvents };
	})()`);
	assert.ok(closeState.width > 0 && closeState.height > 0, "steps close button has non-zero size");
	assert.notEqual(closeState.opacity, "0", "steps close button is visible");
	assert.notEqual(closeState.pointerEvents, "none", "steps close button is clickable");

	await new Promise((resolve) => setTimeout(resolve, 600));
	await shot("5-task");

	await browser.click('[data-pane-close="side:pi.transcript.steps"]');
	await gone("[data-rocket-open] [data-transcript-steps]");
	assert.equal(browser.errors.join("\n"), "");
});
