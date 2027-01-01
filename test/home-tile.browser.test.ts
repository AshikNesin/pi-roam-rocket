// Rocket on Pi Roam's Home: a tile beside Coding's that opens Rocket. Skipped unless browser tests are asked for.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;

const TILE = '[data-app-tile="rocket.home-tile"]';

it("shows Rocket's tile on Pi Roam's Home, which opens Rocket", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser, page } = rocket;
	try {
		await page.open("/");
		// A new Pi's intro plays over Home first; Home takes no presses until it ends.
		await browser.wait(`document.querySelector('[data-home-view="played"], [data-home-view="skip"]') !== null`);
		await browser.wait(`document.querySelector('${TILE}') !== null`);
		assert.match(await browser.evaluate<string>(`document.querySelector('${TILE}').textContent`), /^Rocket/);

		await browser.evaluate(`document.querySelector('${TILE}').click()`);
		await browser.wait(`document.querySelector("[data-rocket-app]") !== null`);
		assert.equal(await browser.evaluate(`new URLSearchParams(location.search).get("app")`), "rocket.app");
	} finally {
		await rocket.close();
	}
});
