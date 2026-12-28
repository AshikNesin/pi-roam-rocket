// The Threads page in a real browser: every thread of every project grouped by repository, the ones waiting for
// their person first; a search, a repository and a status narrow it; a row opens the thread in its project. The
// sidebar's "All →" link opens it (there is no top-level Threads nav item), and the old Library and Inbox/All
// addresses land here too.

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
		browser.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ""`);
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
			await browser.screenshot(join(SHOTS, `threads-${name}.png`));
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

			await rocket.open("threads");
			await shows(GROUPS);
			assert.equal((await text("h1")).trim(), "Threads");
			await browser.wait('location.pathname.endsWith("/-/threads")');
			// There is no top-level Threads item: the primary nav is Home, Inbox, Projects, none of them claims
			// the Threads page, and the sidebar's "All →" link says it is the current page for assistive technology.
			await gone('[data-rocket-nav="threads"]');
			assert.equal(
				await browser.evaluate("document.querySelectorAll('[data-rocket-nav]').length"),
				4,
				"the primary nav has Home, Inbox and Projects, plus the settings gear",
			);
			assert.equal(
				await browser.evaluate(`document.querySelector('button[data-rocket-nav][aria-current="page"]')`),
				null,
				"no primary nav item claims the Threads page",
			);
			await shows('[data-rocket-side-threads-all][aria-current="page"]');
			await browser.wait('document.title === "(2) Threads · Rocket"');
			// The all-threads view keeps its host SearchField and its selectors.
			await shows("[data-rocket-threads]");
			await shows("[data-rocket-inbox-all]");
			assert.equal(
				await browser.evaluate(
					`/search-module_input__/.test(document.querySelector('[data-rocket-inbox-search]').className)`,
				),
				true,
			);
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
					readonly searchFont: string;
					readonly searchRadius: string;
					readonly searchBorder: string;
					readonly searchBg: string;
				}>(`(() => {
					const search = document.querySelector('[data-rocket-inbox-search]');
					const searchRoot = search.closest('[class*="search-module_root"]');
					const s = getComputedStyle(searchRoot);
					const t = getComputedStyle(search);
					return {
						searchFont: t.fontSize,
						searchRadius: s.borderTopLeftRadius,
						searchBorder: s.borderTopWidth,
						searchBg: s.backgroundColor,
					};
				})()`);
			const allBg = () =>
				browser.evaluate(
					`getComputedStyle(document.querySelector('[data-rocket-side-threads-all]')).backgroundColor`,
				);
			const darkControls = await controls();
			assert.equal(darkControls.searchFont, "13px");
			assert.equal(darkControls.searchRadius, "8px");
			assert.equal(darkControls.searchBorder, "1px");
			assert.notEqual(darkControls.searchBg, "rgba(0, 0, 0, 0)");
			const darkAllBg = await allBg();
			assert.notEqual(darkAllBg, "rgba(0, 0, 0, 0)", "the active All link is highlighted in dark");
			await theme("light");
			await shot("light");
			const lightControls = await controls();
			assert.equal(lightControls.searchFont, "13px");
			assert.notEqual(lightControls.searchBg, darkControls.searchBg, "the search field follows the theme");
			assert.equal(
				await browser.evaluate(
					`document.querySelector('[data-rocket-side-threads-all]')?.getAttribute("aria-current")`,
				),
				"page",
			);
			const lightAllBg = await allBg();
			assert.notEqual(lightAllBg, "rgba(0, 0, 0, 0)", "the active All link is highlighted in light");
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

			// Old links land on Threads: the former Library page and the Inbox's former All tab.
			await rocket.open("library");
			await shows("[data-rocket-threads]");
			await shows('[data-rocket-side-threads-all][aria-current="page"]');
			await rocket.open("inbox/all");
			await shows("[data-rocket-inbox-all]");
			await shows('[data-rocket-side-threads-all][aria-current="page"]');

			// The command palette finds the Threads page.
			await rocket.open("home");
			await browser.click("[data-rocket-search]");
			await shows("[data-rocket-palette]");
			await browser.type("[data-rocket-palette-input]", "Threads");
			await shows('[data-rocket-command="page:threads"]');
			await browser.enter();
			await browser.wait(`location.pathname.endsWith("/-/threads")`);
			await shows("[data-rocket-threads]");
			assert.deepEqual(errors(), []);
		} finally {
			await rocket.close();
		}
	},
);

it("keeps Threads on one column on a phone and its sidebar All link working", OPTIONS, async () => {
	const rocket = await openRocket(PHONE);
	const { browser } = rocket;
	const { shows, gone, text, shot, errors } = on(rocket);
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
		await rocket.open("home");
		await gone('[data-rocket-nav="threads"]');
		await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length === 0`);
		// The lists fold behind the toggle; the primary nav stays, and Threads is one press away behind "All →".
		await browser.click("[data-rocket-side-toggle]");
		await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length > 0`);
		await shows("[data-rocket-side-threads]");
		assert.equal(
			await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
			true,
			"the open sidebar fits a phone",
		);
		await browser.click("[data-rocket-side-threads-all]");
		await browser.wait(`location.pathname.endsWith("/-/threads")`);
		await shows(GROUPS);
		await shows('[data-rocket-side-threads-all][aria-current="page"]');
		await browser.wait(`document.querySelector("#rocket-side-more").getClientRects().length === 0`);
		assert.equal((await text("h1")).trim(), "Threads");
		assert.ok(
			await browser.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
			"the Threads page fits the phone's width",
		);
		await gone("[data-rocket-inbox-tab]");
		await shot("phone");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});

it(
	"lists the latest threads in the sidebar, opens one in its project, and All goes to the Threads page",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, gone, texts, shot, errors } = on(rocket);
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

			// All of them, on the Threads page by repository.
			await browser.click("[data-rocket-side-threads-all]");
			await shows("[data-rocket-threads]");
			await shows(GROUPS);
			await browser.wait(`location.pathname.endsWith("/-/threads")`);
			await shows('[data-rocket-side-threads-all][aria-current="page"]');
			await gone('[data-rocket-nav="threads"]');
			assert.deepEqual(errors(), []);
		} finally {
			await rocket.close();
		}
	},
);

it("gives the sidebar's projects and threads the room there is, and scrolls only without it", OPTIONS, async () => {
	const rocket = await openRocket({ width: 1520, height: 855, phone: false });
	const { browser } = rocket;
	const { shows, shot, errors } = on(rocket);
	try {
		for (const name of ["Shop", "Mobile app", "Inventory", "Newsletter"]) {
			const space = await rocket.project(name, { icon: "box", color: "blue" });
			await rocket.thread(
				space,
				{ title: `Look at ${name}`, brief: "Look." },
				{ status: "done", report: "Looked." },
			);
			await rocket.thread(space, { title: `Fix ${name}`, brief: "Fix." }, { status: "done", report: "Fixed." });
		}
		await rocket.open("");
		await shows("[data-rocket-side-threads]");
		await browser.wait(`document.querySelectorAll("[data-rocket-side-thread]").length === 6`);
		const room = () =>
			browser.evaluate<{ readonly hidden: number; readonly overFoot: boolean }>(`(() => {
				const list = document.querySelector("[data-rocket-side-threads]").parentElement;
				const foot = document.querySelector('[data-rocket-nav="settings"]').getBoundingClientRect();
				return {
					hidden: list.scrollHeight - list.clientHeight,
					overFoot: list.getBoundingClientRect().bottom > foot.top,
				};
			})()`);
		assert.deepEqual(await room(), { hidden: 0, overFoot: false }, "every row shows where there is room");
		await shot("sidebar");
		await browser.size({ width: 1280, height: 480, phone: false });
		await browser.wait("innerHeight === 480");
		const short = await room();
		assert.ok(short.hidden > 0, "the list scrolls on a short window");
		assert.equal(short.overFoot, false, "and stays above the footer");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});
