// The Inbox in a real browser: its two tabs list the threads that need their person and the stopped ones across
// projects; a row opens the thread in its project. Its old All tab is the Threads page now.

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
			await browser.screenshot(join(SHOTS, `inbox-${name}.png`));
		},
		errors: () => browser.errors.filter((line) => !line.includes("reads ")),
	};
}

it(
	"lists what needs its person and what stopped in the Inbox, with no All tab, and opens one in its project",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, gone, text, texts, theme, shot, errors } = on(rocket);
		try {
			const agents = await rocket.project("Tiny Agents", { repositories: ["acme/tiny-agents"] });
			const distill = await rocket.project("Distill", { repositories: ["acme/distill"] });
			const asking = await rocket.thread(
				agents,
				{ title: "Retry webhooks", brief: "Make a retried webhook never charge twice." },
				{ status: "needs", report: "Which payment provider should I use?" },
			);
			const stopped = await rocket.thread(
				agents,
				{ title: "Tidy the README", brief: "Shorten the README." },
				{ status: "stopped", report: "Stopped halfway." },
			);
			const other = await rocket.thread(
				distill,
				{ title: "Index the notes", brief: "Build the index." },
				{ status: "needs", report: "Which folder holds the notes?" },
			);
			await rocket.thread(distill, { title: "Ship it", brief: "Ship." }, { status: "done", report: "Shipped." });

			await rocket.open("inbox");
			await shows(`[data-rocket-inbox-row="${asking}"]`);
			await shows(`[data-rocket-inbox-row="${other}"]`);
			await gone(`[data-rocket-inbox-row="${stopped}"]`);
			// The Inbox has two tabs only; every thread lives on its own Threads page.
			assert.equal(await browser.evaluate("document.querySelectorAll('[data-rocket-inbox-tab]').length"), 2);
			await gone('[data-rocket-inbox-tab="all"]');
			await gone("[data-rocket-inbox-all]");
			await shows('[data-rocket-inbox-tab="needs"][aria-pressed="true"]');
			assert.deepEqual(await texts("[data-rocket-inbox-tab]"), ["Needs you 2", "Stopped 1"]);
			// The space before the count is drawn, not only written: the tab is a flex row, which drops it by itself.
			assert.ok(
				await browser.evaluate(`(() => {
					const count = document.querySelector('[data-rocket-inbox-tab="needs"] span:last-child');
					const digit = document.createRange();
					digit.setStart(count.lastChild, count.lastChild.length - 1);
					digit.setEnd(count.lastChild, count.lastChild.length);
					const label = document.createRange();
					label.selectNode(count.previousSibling);
					return digit.getBoundingClientRect().left - label.getBoundingClientRect().right >= 2;
				})()`),
				"a gap stands between the label and its count",
			);
			// The sidebar names the Inbox as the active page, with its count; there is no top-level Threads item.
			await browser.wait(
				`document.querySelector('[data-rocket-nav="inbox"]')?.getAttribute("aria-current") === "page"`,
			);
			await gone('[data-rocket-nav="threads"]');
			assert.match(await text('[data-rocket-nav="inbox"]'), /Inbox\s*2/);
			await shows('[data-rocket-need="2"]');
			await browser.wait('document.title === "(2) Inbox · Rocket"');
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
			const controls = () =>
				browser.evaluate<{ readonly itemFont: string; readonly itemRadius: string; readonly groupBg: string }>(
					`(() => {
						const group = document.querySelector('[aria-label="Inbox"]');
						const item = document.querySelector('[data-rocket-inbox-tab="needs"]');
						const g = getComputedStyle(group);
						const i = getComputedStyle(item);
						return { itemFont: i.fontSize, itemRadius: i.borderTopLeftRadius, groupBg: g.backgroundColor };
					})()`,
				);
			const darkControls = await controls();
			assert.equal(darkControls.itemFont, "13px");
			assert.equal(darkControls.itemRadius, "8px");
			await shot("dark");
			await theme("light");
			await shot("light");
			const lightControls = await controls();
			assert.equal(lightControls.itemFont, "13px");
			assert.notEqual(lightControls.groupBg, darkControls.groupBg, "the tabs follow the theme");
			await theme("dark");

			// Stopped threads have their own tab, still in the address and on the Inbox nav item.
			await browser.click('[data-rocket-inbox-tab="stopped"]');
			await browser.wait(`location.pathname.endsWith("/-/inbox/stopped")`);
			await shows(`[data-rocket-inbox-row="${stopped}"]`);
			await gone(`[data-rocket-inbox-row="${asking}"]`);
			await shows('[data-rocket-inbox-tab="stopped"][aria-pressed="true"]');
			assert.equal(
				await browser.evaluate(`document.querySelector('[data-rocket-nav="inbox"]')?.getAttribute("aria-current")`),
				"page",
			);
			assert.match(await text(`[data-rocket-inbox-row="${stopped}"]`), /Stopped halfway\./);

			// A row opens its thread in its project; the project row is marked open in the sidebar.
			await browser.click('[data-rocket-inbox-tab="needs"]');
			await browser.click(`[data-rocket-inbox-row="${other}"]`);
			await shows("[data-rocket-project-pane] [data-rocket-thread-open]");
			await browser.wait(
				`location.pathname.includes("/space/${distill}") && location.pathname.includes("/t/${other}")`,
			);
			await shows(`[data-rocket-side-project="${distill}"] [aria-current="page"]`);
			assert.equal(
				await browser.evaluate(`document.querySelector('button[data-rocket-nav][aria-current="page"]')`),
				null,
				"no primary nav item claims an open project thread",
			);

			// Arrow keys move between the host segmented control's two tabs, and Enter picks one.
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
			assert.deepEqual(errors(), []);
		} finally {
			await rocket.close();
		}
	},
);

it("keeps the Inbox on one column on a phone", OPTIONS, async () => {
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
		await rocket.open("inbox");
		await shows("[data-rocket-inbox-list]");
		assert.ok(
			await browser.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
			"the Inbox fits the phone's width",
		);
		await shot("phone");
		assert.deepEqual(errors(), []);
	} finally {
		await rocket.close();
	}
});
