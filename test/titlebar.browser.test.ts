// Rocket under a desktop app's window controls: Rocket hides Pi Roam's chrome, so it keeps its own shell below the
// titlebar area the host bridge reports (`--titlebar-area-height`), leaving that band to drag the window. In a browser
// (no such property) the shell starts at the window's top. Skipped unless browser tests are asked for.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;

type Layout = { readonly appTop: number; readonly sideTop: number; readonly stageTop: number; readonly drag: string };

const READ = `(() => {
	const app = document.querySelector('[data-rocket-app]');
	const side = app.querySelector('nav');
	const stage = app.querySelector('main').parentElement;
	return {
		appTop: app.getBoundingClientRect().top,
		sideTop: side.getBoundingClientRect().top,
		stageTop: stage.getBoundingClientRect().top,
		drag: getComputedStyle(side).getPropertyValue('--app-region').trim(),
	};
})()`;

const frames = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))";

it("keeps the shell below a desktop app's titlebar area, and at the top in a browser", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	try {
		await rocket.open();

		const plain = await browser.evaluate<Layout>(READ);
		assert.equal(plain.sideTop - plain.appTop, 0, "in a browser the sidebar starts at the top");
		assert.equal(plain.stageTop - plain.appTop, 0, "in a browser the stage starts at the top");

		await browser.evaluate(`document.documentElement.style.setProperty('--titlebar-area-height', '44px'); ${frames}`);
		const app = await browser.evaluate<Layout>(READ);
		assert.equal(app.sideTop - app.appTop, 44, "the sidebar starts below the window controls");
		assert.equal(app.stageTop - app.appTop, 44, "the stage starts below the window controls");
		assert.equal(app.drag, "no-drag", "the sidebar itself does not drag the window");
	} finally {
		await rocket.close();
	}
});
