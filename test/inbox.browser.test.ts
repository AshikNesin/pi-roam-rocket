// The Inbox in a real browser: its All tab shows every thread of every project grouped by repository, the ones
// waiting for their person first; a search, a repository and a status narrow it; a row opens the thread in its project.

import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;
type Rocket = Awaited<ReturnType<typeof openRocket>>;

function on({ browser }: Rocket) {
	const shows = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
	const gone = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
	const text = (selector: string) =>
		browser.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ""`);
	const texts = async (selector: string): Promise<string[]> =>
		(await browser.evaluate(
			`[...document.querySelectorAll(${JSON.stringify(selector)})].map((one) => one.textContent.trim())`,
		)) as string[];
	const theme = (to: "dark" | "light") =>
		browser.evaluate(
			`document.documentElement.dataset.colorScheme = ${JSON.stringify(to)}; new Promise((done) => setTimeout(done, 400))`,
		);
	return {
		shows,
		gone,
		text,
		texts,
		theme,
		/** A picture once every transition ended. */
		async shot(name: string) {
			await browser.wait(
				`document.getAnimations().every((one) => one.playState !== "running" || one.effect.getTiming().iterations === Infinity)`,
			);
			await browser.screenshot(join(SHOTS, `inbox-${name}.png`));
		},
		errors: () => browser.errors.filter((line) => !line.includes("reads ")),
	};
}

/** Picks `option` in the select `selector`, as a person choosing it does. */
const pick = (selector: string, option: string) => `{
	const field = document.querySelector(${JSON.stringify(selector)});
	field.value = [...field.options].find((one) => one.textContent.trim() === ${JSON.stringify(option)}).value;
	field.dispatchEvent(new Event("change", { bubbles: true }));
}`;

const ROWS = "[data-rocket-inbox-all] [data-rocket-inbox-row]";
const GROUPS = "[data-rocket-inbox-repo]";

it(
	"groups every thread by repository with what waits first, narrows by search, repository and status, and opens a row",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, gone, text, texts, theme, shot, errors } = on(rocket);
		try {
			const tiny = await rocket.project("Tiny Agents", {
				icon: "orbit",
				color: "orange",
				repositories: ["ashiknesin/tiny-agents"],
			});
			const distill = await rocket.project("Distill", {
				icon: "flask",
				color: "blue",
				repositories: ["ashiknesin/distill"],
			});
			const bare = await rocket.project("Scratch", { icon: "box", color: "gray", repositories: [] });
			const inTiny = { brief: "Do it.", repository: "ashiknesin/tiny-agents" };
			const inDistill = { brief: "Do it.", repository: "ashiknesin/distill" };
			const port = await rocket.thread(
				tiny as never,
				{ title: "Which port?", ...inTiny },
				{ status: "needs", report: "8080?" },
			);
			await rocket.thread(tiny as never, { title: "Draw it", ...inTiny }, { status: "working", doing: "Drawing" });
			await rocket.thread(
				tiny as never,
				{ title: "Sync boilerplate", ...inTiny },
				{ status: "resolved", report: "Merged PR 1013." },
			);
			await rocket.thread(
				distill as never,
				{ title: "Index the notes", ...inDistill },
				{ status: "needs", report: "Which folder?" },
			);
			await rocket.thread(distill as never, { title: "Two", ...inDistill }, { status: "working", doing: "Reading" });
			await rocket.thread(
				bare as never,
				{ title: "Scratch one", brief: "Do it.", repository: "" },
				{ status: "working", doing: "Thinking" },
			);
			await rocket.thread(
				bare as never,
				{ title: "Stopped one", brief: "Do it.", repository: "" },
				{ status: "stopped", report: "No more." },
			);

			await rocket.open("inbox/all");
			await shows(GROUPS);
			// The active sidebar item says so to assistive technology.
			await browser.wait(
				`document.querySelector('[data-rocket-nav="inbox"]')?.getAttribute("aria-current") === "page"`,
			);
			assert.equal(
				await browser.evaluate(`document.querySelector('[data-rocket-nav="home"]')?.getAttribute("aria-current")`),
				null,
			);
			// The All tab is in the address; the tabs are the host SegmentedControl and count what each one holds.
			await shows('[data-rocket-inbox-tab="all"][aria-pressed="true"]');
			assert.equal(
				await browser.evaluate(`document.querySelector('[aria-label="Inbox"]')?.getAttribute("role")`),
				"group",
			);
			assert.equal(
				await browser.evaluate(
					`/segmented-control-module_item__/.test(document.querySelector('[data-rocket-inbox-tab]').className)`,
				),
				true,
			);
			assert.equal(
				await browser.evaluate(
					`/search-module_input__/.test(document.querySelector('[data-rocket-inbox-search]').className)`,
				),
				true,
			);
			assert.deepEqual(await texts("[data-rocket-inbox-tab]"), ["Needs you 2", "Stopped 1", "All 7"]);
			// What waits comes first, with its count.
			await shows('[data-rocket-inbox-waiting="2"]');
			assert.deepEqual(await texts("[data-rocket-inbox-waiting] li"), [
				"Index the notesNeeds youDistill·now",
				"Which port?Needs youTiny Agents·now",
			]);
			// Then by repository: the name, the full repository, how many; the one without a repository last. A row says
			// its title, where it stands, its project, when it last changed, and what it is doing or said.
			assert.deepEqual(await texts(GROUPS), [
				"distillashiknesin/distill2 threadsTwoWorkingDistill·now·ReadingIndex the notesNeeds youDistill·now",
				"tiny-agentsashiknesin/tiny-agents2 threadsDraw itWorkingTiny Agents·now·DrawingWhich port?Needs youTiny Agents·now",
				"No repository1 threadScratch oneWorkingScratch·now·Thinking",
			]);
			await shot("dark");
			const controls = () =>
				browser.evaluate<{
					readonly itemFont: string;
					readonly itemRadius: string;
					readonly groupBg: string;
					readonly searchFont: string;
					readonly searchRadius: string;
					readonly searchBorder: string;
					readonly searchBg: string;
				}>(`(() => {
					const group = document.querySelector('[aria-label="Inbox"]');
					const item = document.querySelector('[data-rocket-inbox-tab="needs"]');
					const search = document.querySelector('[data-rocket-inbox-search]');
					const searchRoot = search.closest('[class*="search-module_root"]');
					const g = getComputedStyle(group);
					const i = getComputedStyle(item);
					const s = getComputedStyle(searchRoot);
					const t = getComputedStyle(search);
					return {
						itemFont: i.fontSize,
						itemRadius: i.borderTopLeftRadius,
						groupBg: g.backgroundColor,
						searchFont: t.fontSize,
						searchRadius: s.borderTopLeftRadius,
						searchBorder: s.borderTopWidth,
						searchBg: s.backgroundColor,
					};
				})()`);
			const darkControls = await controls();
			assert.equal(darkControls.itemFont, "13px");
			assert.equal(darkControls.itemRadius, "8px");
			assert.equal(darkControls.searchFont, "13px");
			assert.equal(darkControls.searchRadius, "8px");
			assert.equal(darkControls.searchBorder, "1px");
			assert.notEqual(darkControls.searchBg, "rgba(0, 0, 0, 0)");
			await theme("light");
			await shot("light");
			const lightControls = await controls();
			assert.equal(lightControls.itemFont, "13px");
			assert.equal(lightControls.searchFont, "13px");
			assert.notEqual(lightControls.searchBg, darkControls.searchBg, "the search field follows the theme");
			assert.notEqual(lightControls.groupBg, darkControls.groupBg, "the tabs follow the theme");
			await theme("dark");

			// The search narrows everywhere, its clear button has a translated name, and Escape clears it.
			await browser.type("[data-rocket-inbox-search]", "notes");
			await gone('[data-rocket-inbox-repo="ashiknesin/tiny-agents"]');
			assert.deepEqual(await texts(ROWS), [
				"Index the notesNeeds youDistill·now",
				"Index the notesNeeds youDistill·now",
			]);
			await browser.click('[data-rocket-inbox-all] [aria-label="Clear search"]');
			await browser.wait(`document.querySelector("[data-rocket-inbox-search]").value === ""`);
			await shows('[data-rocket-inbox-repo="ashiknesin/tiny-agents"]');

			// A repository, then a status.
			await browser.evaluate(pick("[data-rocket-inbox-repository]", "distill"));
			await gone('[data-rocket-inbox-repo="ashiknesin/tiny-agents"]');
			assert.deepEqual(await texts(GROUPS), [
				"distillashiknesin/distill2 threadsTwoWorkingDistill·now·ReadingIndex the notesNeeds youDistill·now",
			]);
			await browser.evaluate(pick("[data-rocket-inbox-repository]", "All"));
			await browser.evaluate(pick("[data-rocket-inbox-status]", "Archived"));
			await gone('[data-rocket-inbox-repo="ashiknesin/distill"]');
			assert.deepEqual((await texts(GROUPS)).sort(), [
				"No repository1 threadStopped oneStoppedScratch·now·No more.",
				"tiny-agentsashiknesin/tiny-agents1 threadSync boilerplatePut awayTiny Agents·now·Merged PR 1013.",
			]);
			await browser.evaluate(pick("[data-rocket-inbox-status]", "All"));
			await shows('[data-rocket-inbox-repo="ashiknesin/tiny-agents"]');

			// Nothing matches says so; nothing at all says so too.
			await browser.type("[data-rocket-inbox-search]", "zzz");
			await shows("[data-rocket-inbox-empty][data-rocket-empty-state]");
			assert.equal(await text("[data-rocket-inbox-empty]"), "Nothing matches.");
			await browser.escape();
			await browser.wait(`document.querySelector("[data-rocket-inbox-search]").value === ""`);
			await gone("[data-rocket-inbox-empty]");

			// A row opens its thread in its project.
			await browser.click(`[data-rocket-inbox-row="${port}"]`);
			await shows("[data-rocket-project-view]");
			await browser.wait(`location.pathname.includes("/space/${tiny}") && location.pathname.includes("/t/${port}")`);

			// The other tabs are a click away, in the address; the Inbox opens on Needs, and the Library's old address is
			// the All tab now.
			await rocket.open("inbox");
			await shows('[data-rocket-inbox-tab="needs"][aria-pressed="true"]');
			await browser.click('[data-rocket-inbox-tab="stopped"]');
			await browser.wait(`location.pathname.endsWith("/-/inbox/stopped")`);
			await browser.click('[data-rocket-inbox-tab="all"]');
			await browser.wait(`location.pathname.endsWith("/-/inbox/all")`);
			// Arrow keys move between the host segmented control's tabs, and Enter picks one.
			await rocket.open("inbox");
			await shows('[data-rocket-inbox-tab="needs"][aria-pressed="true"]');
			await browser.evaluate(`document.querySelector('[data-rocket-inbox-tab="needs"]').focus()`);
			for (const type of ["rawKeyDown", "keyUp"]) {
				await browser.call("Input.dispatchKeyEvent", {
					type,
					key: "ArrowRight",
					code: "ArrowRight",
					windowsVirtualKeyCode: 39,
				});
			}
			await browser.wait(`document.activeElement?.dataset.rocketInboxTab === "stopped"`);
			await browser.enter();
			await browser.wait(`location.pathname.endsWith("/-/inbox/stopped")`);
			await shows('[data-rocket-inbox-tab="stopped"][aria-pressed="true"]');
			await rocket.open("library");
			await shows("[data-rocket-inbox-all]");
			assert.deepEqual(errors(), []);
		} finally {
			await rocket.close();
		}
	},
);

it("keeps the Inbox's All tab on one column on a phone", OPTIONS, async () => {
	const rocket = await openRocket(PHONE);
	const { browser } = rocket;
	const { shows, shot, errors } = on(rocket);
	try {
		const tiny = await rocket.project("Tiny Agents", {
			icon: "orbit",
			color: "orange",
			repositories: ["ashiknesin/tiny-agents"],
		});
		await rocket.thread(
			tiny as never,
			{ title: "Which port?", brief: "Do it.", repository: "ashiknesin/tiny-agents" },
			{ status: "needs", report: "8080?" },
		);
		await rocket.open("inbox/all");
		await shows(GROUPS);
		assert.ok(
			await browser.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
			"the Inbox's All tab fits the phone's width",
		);
		await shot("phone");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it(
	"lists the latest threads in the sidebar, opens one in its project, and All goes to the Inbox",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, texts, shot, errors } = on(rocket);
		try {
			const tiny = await rocket.project("Tiny Agents", {
				icon: "orbit",
				color: "orange",
				repositories: ["ashiknesin/tiny-agents"],
			});
			const distill = await rocket.project("Distill", {
				icon: "flask",
				color: "blue",
				repositories: ["ashiknesin/distill"],
			});
			await rocket.thread(
				tiny as never,
				{ title: "Which port?", brief: "Do it.", repository: "" },
				{ status: "needs", report: "8080?" },
			);
			await rocket.thread(
				tiny as never,
				{ title: "Draw it", brief: "Do it.", repository: "" },
				{ status: "working", doing: "Drawing" },
			);
			const notes = await rocket.thread(
				distill as never,
				{ title: "Index the notes", brief: "Do it.", repository: "" },
				{ status: "needs", report: "Which folder?" },
			);

			// The latest first, each with its project; a row opens the thread in its project and is marked open.
			await rocket.open("home");
			await shows("[data-rocket-side-threads]");
			const listed = await texts("[data-rocket-side-thread]");
			assert.deepEqual(listed.slice().sort(), [
				"Draw itTiny Agents",
				"Index the notesDistill",
				"Which port?Tiny Agents",
			]);
			await shot("sidebar");
			await browser.click(`[data-rocket-side-thread="${notes}"]`);
			await shows("[data-rocket-project-view]");
			await browser.wait(
				`location.pathname.includes("/space/${distill}") && location.pathname.includes("/t/${notes}")`,
			);
			await shows(`[data-rocket-side-thread="${notes}"][aria-current="page"]`);

			// All of them, by repository.
			await browser.click("[data-rocket-side-threads-all]");
			await shows("[data-rocket-inbox-all]");
			await browser.wait(`location.pathname.endsWith("/-/inbox/all")`);
			assert.deepEqual(errors(), []);
		} finally {
			await rocket.close();
		}
	},
);
