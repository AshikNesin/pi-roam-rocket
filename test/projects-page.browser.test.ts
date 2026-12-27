// The projects page, the New project sheet and the sidebar's projects in a real browser: the first project made with
// two repositories, pins kept and reordered, search and sort, and a thread that needs its person. Runs only when asked
// (PI_ROAM_BROWSER_TESTS=1 with CHROMIUM_BIN).

import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, ThingsList, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { type ProjectId, ProjectKind } from "../src/project-contract.ts";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 60_000 } as const;
type Rocket = Awaited<ReturnType<typeof openRocket>>;

const card = (name: string) => `[data-rocket-project-name="${name}"]`;
const side = (name: string) => `[data-rocket-side-name="${name}"]`;
const PINNED = "[data-rocket-side-pinned]";

/** Sets a field's text at once, as a paste over all of it does. */
const setText = (selector: string, text: string) => `{
	const field = document.querySelector(${JSON.stringify(selector)});
	Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(text)});
	field.dispatchEvent(new Event("input", { bubbles: true }));
}`;

/** What a test asks of the page, in one place. */
function on({ browser }: Rocket) {
	const shows = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
	const gone = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
	const names = (attribute: string, within = "body") =>
		`[...document.querySelectorAll(${JSON.stringify(`${within} [${attribute}]`)})].map((one) => one.getAttribute("${attribute}")).join()`;
	return {
		shows,
		gone,
		cards: (order: string, within?: string) =>
			browser.wait(`${names("data-rocket-project-name", within)} === ${JSON.stringify(order)}`),
		sides: (order: string, within?: string) =>
			browser.wait(`${names("data-rocket-side-name", within)} === ${JSON.stringify(order)}`),
		async press(key: string, modifiers = 0) {
			for (const type of ["rawKeyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", { type, key, code: key, modifiers });
		},
		async hover(selector: string) {
			const box = await browser.box(selector);
			await browser.call("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: box.x + box.width / 2,
				y: box.y + box.height / 2,
			});
		},
		clear: (selector: string) => browser.evaluate(setText(selector, "")),
		/** A picture once every transition ended (the endless pulse aside). */
		async shot(name: string) {
			await browser.wait(
				`document.getAnimations().every((one) => one.playState !== "running" || one.effect.getTiming().iterations === Infinity)`,
			);
			await browser.screenshot(join(SHOTS, `projects-page-${name}.png`));
		},
		/** What the page logged as errors, the warnings about members read and not drawn aside. */
		errors: () => browser.errors.filter((line) => !line.includes("reads ")),
	};
}

const ALT = 1;
const META = 4;

it("makes the first project through the sheet, with two repositories, and lands on it", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, gone, press, clear, shot, errors } = on(rocket);
	try {
		await rocket.open("projects");
		await shows("[data-rocket-projects-empty][data-rocket-empty-state]");
		await shows("[data-rocket-side-projects] [data-rocket-side-new]");
		await shot("empty");

		// Escape closes a sheet nothing was written in, and gives the focus back.
		await browser.click("[data-rocket-make-project]");
		await shows("[data-rocket-new-project]");
		await browser.escape();
		await gone("[data-rocket-new-project]");
		await browser.wait(`document.activeElement?.hasAttribute("data-rocket-make-project")`);

		await browser.click("[data-rocket-make-project]");
		await browser.settled("[data-rocket-new-project]");
		await browser.wait(`document.activeElement?.hasAttribute("data-rocket-project-name-field")`);
		assert.equal(await browser.evaluate(`document.querySelector("[data-rocket-project-create]").disabled`), true);
		await shot("sheet");

		// The first repository offers its name; what is typed afterwards stands.
		await browser.type("[data-rocket-project-repository]", "acme/shop");
		await shot("sheet-picking");
		await browser.enter();
		await shows(`[data-rocket-project-chip="acme/shop"]`);
		await browser.wait(`document.querySelector("[data-rocket-project-name-field]").value === "shop"`);
		await browser.type("[data-rocket-project-repository]", "nonsense");
		await browser.enter();
		await browser.wait(`document.querySelector("[data-rocket-new-project]").textContent.includes("owner/name")`);
		await clear("[data-rocket-project-repository]");
		await browser.type("[data-rocket-project-repository]", "https://github.com/acme/docs");
		await browser.enter();
		await shows(`[data-rocket-project-chip="acme/docs"]`);
		await clear("[data-rocket-project-name-field]");
		await browser.type("[data-rocket-project-name-field]", "Storefront");
		await browser.evaluate(`document.querySelector('[data-rocket-project-icon="flask"]').click()`);
		await browser.evaluate(`document.querySelector('[data-rocket-project-color="green"]').click()`);
		await browser.click(`[data-rocket-project-fold="models"]`);
		await shows(`[data-rocket-project-model="threads"]`);
		await browser.click(`[data-rocket-project-fold="instructions"]`);
		await browser.type("[data-rocket-project-instructions]", "Run the tests before you say you are done.");
		await shot("sheet-filled");

		// Instructions are worth a question before they go.
		await browser.escape();
		await shows("[data-rocket-project-discard]");
		await shot("sheet-discard");
		await browser.escape();
		await gone("[data-rocket-project-discard]");

		// What the server refuses is said in the sheet, which stays as it was.
		await browser.evaluate(setText("[data-rocket-project-name-field]", "long ".repeat(60)));
		await browser.click("[data-rocket-project-create]");
		await shows("[data-rocket-new-project] footer [role=alert]");
		await shot("sheet-refused");
		await browser.evaluate(setText("[data-rocket-project-name-field]", "Storefront"));

		await browser.click("[data-rocket-project-name-field]");
		await press("Enter", META);
		await browser.wait(`location.pathname.includes("/space/")`);
		await gone("[data-rocket-new-project]");
		await shows(`${side("Storefront")}[data-open]`);
		await browser.click(`[data-rocket-nav="projects"]`);
		await shows(card("Storefront"));
		await browser.wait(
			`document.querySelector(${JSON.stringify(card("Storefront"))}).textContent.includes("acme/shop") && document.querySelector(${JSON.stringify(card("Storefront"))}).textContent.includes("Active now")`,
		);
		assert.equal(
			await browser.evaluate(`document.querySelector("[title='acme/shop, acme/docs']") !== null`),
			true,
			"the project has both repositories, the first one primary",
		);
		await shows(`${card("Storefront")} [data-color="green"]`);
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("pins and unpins from the page, keeps it after a reload, and reorders pins with the keyboard", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, gone, cards, sides, press, hover, shot, errors } = on(rocket);
	try {
		for (const [name, icon, color] of [
			["Tiny Agents", "orbit", "orange"],
			["Rocket", "rocket", "purple"],
			["Distill", "flask", "blue"],
		] as const)
			await rocket.project(name, { icon, color, repositories: [`acme/${name.toLowerCase().replace(" ", "-")}`] });
		await rocket.open("projects");
		await cards("Distill,Rocket,Tiny Agents");
		await gone(PINNED);

		await hover(card("Tiny Agents"));
		await browser.click(`${card("Tiny Agents")} [data-rocket-project-pin]`);
		await sides("Tiny Agents", PINNED);
		// The menu pins too.
		await browser.click(`${card("Rocket")} [data-rocket-project-more]`);
		await browser.settled("[data-rocket-project-menu]");
		await browser.wait(`document.activeElement?.getAttribute("data-rocket-menu-item") === "open"`);
		await shot("card-menu");
		await browser.escape();
		await gone("[data-rocket-project-menu]");
		await browser.wait(`document.activeElement?.hasAttribute("data-rocket-project-more")`);
		await browser.click(`${card("Rocket")} [data-rocket-project-more]`);
		await browser.click(`[data-rocket-menu-item="pin"]`);
		await sides("Tiny Agents,Rocket", PINNED);
		await cards("Tiny Agents,Rocket", "[data-rocket-projects-pinned]");
		await cards("Distill", "[data-rocket-projects-all]");

		await browser.reload();
		await sides("Tiny Agents,Rocket", PINNED);
		await sides("Distill", "[data-rocket-side-recent]");

		// Alt and an arrow move the row, which keeps the focus.
		await browser.evaluate(`document.querySelector(${JSON.stringify(`${side("Tiny Agents")} button`)}).focus()`);
		await press("ArrowDown", ALT);
		await sides("Rocket,Tiny Agents", PINNED);
		await cards("Rocket,Tiny Agents", "[data-rocket-projects-pinned]");
		await browser.wait(`document.activeElement?.closest(${JSON.stringify(side("Tiny Agents"))}) !== null`);
		await press("ArrowUp", ALT);
		await sides("Tiny Agents,Rocket", PINNED);

		// And so does the mouse, without opening the project it dropped.
		const target = await browser.box(side("Rocket"));
		await browser.drag(`${side("Tiny Agents")} button`, target.x + 60, target.y + target.height / 2 + 4, () =>
			shot("side-drag"),
		);
		await sides("Rocket,Tiny Agents", PINNED);
		assert.equal(await browser.evaluate(`location.pathname.includes("/space/")`), false);
		await browser.reload();
		await sides("Rocket,Tiny Agents", PINNED);

		await browser.click(`${card("Rocket")} [data-rocket-project-pin]`);
		await sides("Tiny Agents", PINNED);
		await browser.click(`${card("Tiny Agents")} [data-rocket-project-pin]`);
		await gone(PINNED);
		await gone("[data-rocket-projects-pinned]");

		// Archived is one press away from being back.
		await browser.click(`${card("Distill")} [data-rocket-project-more]`);
		await browser.click(`[data-rocket-menu-item="archive"]`);
		await gone(card("Distill"));
		await gone(side("Distill"));
		await browser.click("[data-rocket-project-archived] button");
		await shows(card("Distill"));
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("finds and sorts projects, and remembers the order", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, gone, cards, shot, errors } = on(rocket);
	const sort = async (by: string) => {
		await browser.click("[data-rocket-projects-sort]");
		await browser.click(`[data-rocket-menu-item="${by}"]`);
		await shows(`[data-rocket-projects-sort="${by}"]`);
	};
	try {
		const banana = await rocket.project("Banana", { repositories: ["acme/fruit"] });
		await rocket.project("Cherry", { repositories: ["acme/stone"] });
		await rocket.project("Apple");
		await rocket.open("projects");
		await cards("Apple,Cherry,Banana");
		await sort("name");
		await cards("Apple,Banana,Cherry");
		await sort("created");
		await cards("Apple,Cherry,Banana");
		// A thread's news is activity: it brings its project to the front.
		await rocket.thread(banana, { title: "Peel it", brief: "Peel it." }, { status: "done", report: "Peeled." });
		await sort("activity");
		await cards("Banana,Apple,Cherry");
		await sort("name");
		await browser.reload();
		await cards("Apple,Banana,Cherry");
		await shows(`[data-rocket-projects-sort="name"]`);

		await browser.click("[data-rocket-projects-search]");
		await browser.type("[data-rocket-projects-query]", "stone");
		await cards("Cherry");
		await browser.type("[data-rocket-projects-query]", "zz");
		await shows("[data-rocket-projects-none]");
		await shot("no-match");
		await browser.escape();
		await cards("Apple,Banana,Cherry");
		await gone("[data-rocket-projects-query]");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("says which projects need their person and which work, on the page and in the sidebar", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, shot, hover, errors } = on(rocket);
	try {
		const seeded = [
			["Tiny Agents", "orbit", "orange", ["pi-labs/tiny-agents"]],
			["Rocket", "rocket", "purple", ["ashiknesin/pi-roam-rocket", "ashiknesin/site"]],
			["Nesin's Finance", "chart", "pink", []],
			["Distill", "flask", "blue", ["ashiknesin/distill"]],
			["AshikNesinCom", "pen", "red", ["ashiknesin/ashiknesin.com"]],
			[
				"A project with quite a long name that has to be cut somewhere sensible",
				"book",
				"yellow",
				["an-organisation-with-a-long-name/and-a-repository-with-a-long-name-too"],
			],
			["Release Hub", "box", "gray", ["ashiknesin/release-hub"]],
			["Books Organizer", "book", "teal", ["ashiknesin/books"]],
		] as const;
		const spaces: string[] = [];
		for (const [name, icon, color, repositories] of seeded)
			spaces.push(await rocket.project(name, { icon, color, repositories: [...repositories] }));
		const [tiny, tool, , distill] = spaces as [string, string, string, string];
		const ask = { brief: "Do it.", repository: "" };
		await rocket.thread(tiny as never, { title: "Merge PR 896?", ...ask }, { status: "needs", report: "May I?" });
		await rocket.thread(tiny as never, { title: "Which port?", ...ask }, { status: "needs", report: "8080?" });
		await rocket.thread(tool as never, { title: "Draw it", ...ask }, { status: "working", doing: "Drawing" });
		await rocket.thread(distill as never, { title: "Two", ...ask }, { status: "working", doing: "Reading" });
		await rocket.thread(distill as never, { title: "One", ...ask }, { status: "needs", report: "Really?" });

		await rocket.open("projects");
		await shows(`${side("Tiny Agents")} [data-rocket-side-needs="2"]`);
		await shows(`${side("Rocket")} [data-rocket-side-working]`);
		const line = (name: string) =>
			browser.text(`${card(name)} [data-rocket-project-line]`).then((text) => text.trim());
		await shows(`${card("Tiny Agents")} [data-tone="warning"]`);
		assert.equal(await line("Tiny Agents"), "2 need you");
		await shows(`${card("Distill")} [data-tone="warning"]`);
		assert.equal(await line("Distill"), "1 working · 1 needs you");
		const amber = await browser.evaluate(
			`getComputedStyle(document.querySelector('${side("Tiny Agents")} [data-rocket-side-needs]')).color === getComputedStyle(document.querySelector("[data-rocket-project-line] [data-tone=warning]")).color`,
		);
		assert.equal(amber, true, "the count is in the same amber as the card's words");
		// The status line and the tab's title count the threads of every project, the Inbox's own badge does not.
		await shows(`[data-rocket-need="3"]`);
		await browser.wait(`document.title.startsWith("(3) ")`);

		for (const name of ["Tiny Agents", "Rocket"]) {
			await hover(card(name));
			await browser.click(`${card(name)} [data-rocket-project-pin]`);
			await shows(`${PINNED} ${side(name)}`);
		}
		await shot("dark");
		await hover(side("Tiny Agents"));
		await shot("side-hover");
		await browser.evaluate(`document.documentElement.dataset.colorScheme = "light"`);
		await shot("light");
		await browser.click("[data-rocket-side-new]");
		await browser.settled("[data-rocket-new-project]");
		await browser.type("[data-rocket-project-name-field]", "Release notes");
		await shot("sheet-light");
		await browser.escape();
		await browser.evaluate(`document.documentElement.dataset.colorScheme = "dark"`);
		await browser.size(PHONE);
		await shot("phone");
		assert.equal(
			await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
			true,
			"nothing reaches past a phone's edge",
		);
		await browser.click("[data-rocket-make-project]");
		await browser.settled("[data-rocket-new-project]");
		await shot("sheet-phone");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("points Home at the first project when there are none", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, shot, errors } = on(rocket);
	try {
		await rocket.open("home");
		await shows("[data-rocket-home-projects-empty]");
		await shot("home-empty");
		await browser.click("[data-rocket-home-new-project]");
		await shows("[data-rocket-projects-empty]");
		await shows("[data-rocket-make-project]");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("starts a project from Home and folds the sidebar on a phone", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, shot, errors } = on(rocket);
	try {
		await rocket.project("Alpha", { icon: "orbit", color: "orange" });
		const beta = await rocket.project("Beta", { icon: "flask", color: "blue" });
		await rocket.open("home");
		await shows("[data-rocket-home-projects]");
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll("[data-rocket-home-project]")].map((one) => one.textContent.trim())`,
			),
			["Alpha", "Beta"],
		);
		await shot("home-projects");

		// A chip opens the project, and its empty pane says how threads arrive.
		await browser.click(`[data-rocket-home-project="${beta}"]`);
		await shows("[data-rocket-project-view]");
		await shows("[data-rocket-threads-empty][data-rocket-empty-state]");
		assert.equal(await browser.evaluate(`document.querySelector("[data-rocket-threads-mode]")`), null);

		// On a phone the nav stays, the lists fold behind the toggle, and picking a project folds them again.
		await browser.size(PHONE);
		await browser.click(`[data-rocket-nav="home"]`);
		await shows("[data-rocket-home-projects]");
		await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length === 0`);
		await browser.click("[data-rocket-side-toggle]");
		await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length > 0`);
		await shows(`#rocket-side-more ${side("Beta")}`);
		assert.equal(
			await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
			true,
			"the open sidebar fits a phone",
		);
		await shot("phone-menu");
		await browser.click(`#rocket-side-more ${side("Beta")}`);
		await shows("[data-rocket-project-view]");
		await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length === 0`);
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("quick-starts into the project picked on Home", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, shot, errors } = on(rocket);
	try {
		await rocket.project("Alpha", { coordinatorModel: await rocket.model("Alpha guide", ["Not that one."]) });
		const beta = await rocket.project("Beta", {
			coordinatorModel: await rocket.model("Beta guide", ["Here for Beta."]),
		});
		await rocket.open("home");
		await shows("[data-rocket-home-project-pick]");
		await browser.evaluate(
			`(() => { const one = document.querySelector("[data-rocket-home-project-pick]"); one.value = ${JSON.stringify(beta)}; one.dispatchEvent(new Event("change", { bubbles: true })); })()`,
		);
		await browser.wait(
			`document.querySelector("[data-rocket-home-quick]")?.dataset.rocketHomeQuick === ${JSON.stringify(beta)}`,
		);
		await browser.settled("[data-rocket-home-composer] [contenteditable]");
		await shot("home-quick");
		await browser.type("[data-rocket-home-composer] [contenteditable]", "Plan the launch.");
		await browser.enter();
		await shows("[data-rocket-project-view]");
		await browser.wait(`location.pathname.includes("/space/${beta}")`);
		await browser.wait(
			`document.querySelector("[data-rocket-coordinator]")?.innerText.includes("Plan the launch.") === true`,
		);
		await browser.wait(
			`document.querySelector("[data-rocket-coordinator]")?.innerText.includes("Here for Beta.") === true`,
		);
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("starts a thread of its own from Home with no project, and lists what waits", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, shot, errors } = on(rocket);
	try {
		// A project with a thread that needs its person: Home lists it under the composer.
		const distill = await rocket.project("Distill", {
			icon: "flask",
			color: "blue",
			repositories: ["ashiknesin/distill"],
		});
		await rocket.thread(
			distill as never,
			{ title: "Which port?", brief: "Do it.", repository: "" },
			{ status: "needs", report: "8080?" },
		);
		await rocket.open("home");
		await shows('[data-rocket-home-waiting="1"]');
		await shows("[data-rocket-home-wait] ");
		assert.match(
			await browser.evaluate(`document.querySelector("[data-rocket-home-wait]").innerText`),
			/Waiting\s*Which port\?\s*Distill/,
		);

		// No project picked (the first option once a project exists is that project; pick "No project"), a repository,
		// and the text starts a thread of its own in the quick project, opened where it lives.
		await shows("[data-rocket-home-project-pick]");
		await browser.evaluate(
			`(() => { const one = document.querySelector("[data-rocket-home-project-pick]"); one.value = ""; one.dispatchEvent(new Event("change", { bubbles: true })); })()`,
		);
		await browser.wait(`document.querySelector("[data-rocket-home-quick]")?.dataset.rocketHomeQuick === ""`);
		await shows("[data-rocket-home-repository]");
		await browser.settled("[data-rocket-home-composer] [contenteditable]");
		await shot("home-no-project");
		await browser.type("[data-rocket-home-composer] [contenteditable]", "Tidy the README.");
		await browser.type("[data-rocket-home-repository]", "acme/tidy");
		// Enter in the picker, with no option to pick, hands back to the composer; Enter there sends.
		await browser.enter();
		await browser.wait(`document.activeElement?.matches("[data-rocket-home-composer] [contenteditable]") === true`);
		await browser.enter();
		await shows("[data-rocket-project-view]");
		await shows(`${side("Quick tasks")}`);
		// The thread is open beside its project, with the repository picked.
		await browser.wait(
			`document.querySelector("[data-rocket-project-pane]")?.innerText.includes("Tidy the README.") === true`,
		);
		await browser.wait(
			`document.querySelector("[data-rocket-project-pane]")?.innerText.includes("acme/tidy") === true`,
		);
		await shot("home-no-project-thread");

		// The waiting row opens its thread in its project.
		await rocket.open("home");
		await browser.click("[data-rocket-home-wait]");
		await browser.wait(`location.pathname.includes("/space/${distill}")`);
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it("makes a project with the models picked for its coordinator and its threads", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, gone } = on(rocket);
	try {
		await rocket.model("Boss", ["Hello from the coordinator."]);
		await rocket.open("projects");
		await browser.click("[data-rocket-make-project]");
		await browser.settled("[data-rocket-new-project]");
		await browser.type("[data-rocket-project-name-field]", "Shop");
		await browser.click(`[data-rocket-project-fold="models"]`);
		for (const [who, model] of [
			["coordinator", "faux-1"],
			["threads", "faux-thinking"],
		]) {
			await browser.click(`[data-rocket-project-model="${who}"] [data-providers-model-trigger]`);
			await browser.click(`[data-providers-model="${model}"]`);
			await browser.wait(
				`document.querySelector('[data-rocket-project-model="${who}"]').innerText.includes("${model}")`,
			);
		}
		await browser.click("[data-rocket-project-create]");
		await gone("[data-rocket-new-project]");
		await shows("[data-rocket-project-view]");
		const space = await browser.evaluate<string>(`location.pathname.split("/space/")[1]`);
		const kept = await rocket.server.host.root(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: space as WorkspaceId, kind: ProjectKind.name, from: "" });
			const listed = await list.list.watch(ctx);
			const thing = listed.value.rows[0]!.thing as ProjectId;
			await listed.stop();
			const ref = await ctx.get(ProjectKind.contract, { workspace: space as WorkspaceId, thing });
			const read = withTicks(ref, "read")!;
			return [read.coordinatorModel.value?.model, read.threadModel.value?.model];
		}, context);
		assert.deepEqual(kept, ["faux-1", "faux-thinking"]);
	} finally {
		await rocket.close();
	}
});
