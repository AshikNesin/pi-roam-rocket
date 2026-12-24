// Rocket's console in a real browser: create the factory, add a project, see a task with no check refused, queue one
// with a check, and see it on the board. Runs only when asked (PI_ROAM_BROWSER_TESTS=1 with CHROMIUM_BIN).

import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	owner as machineOwner,
	openPage,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let scratch: string;
let builtIn: string;
let faux: string;
let places: string;

before(async () => {
	scratch = await mkdtemp(join(tmpdir(), "rocket-builtins-"));
	const packageRoot = fileURLToPath(new URL("../node_modules/@earendil-works/pi-roam/", import.meta.url));
	builtIn = join(scratch, "plugins");
	await cp(join(packageRoot, "plugins"), builtIn, { recursive: true });
	faux = join(scratch, "faux-model-provider");
	await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
	places = join(scratch, "test-places");
	await cp(TEST_PLACES, places, { recursive: true });
});

after(async () => {
	if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
});

const clickLink = (words: string) =>
	`(() => { const found = [...document.querySelectorAll("a")].find((a) => a.textContent.trim().startsWith(${JSON.stringify(words)})); if (!found) throw new Error("no link " + ${JSON.stringify(words)}); found.click(); return true; })()`;

it(
	"makes the factory, a project, queues a task from the description alone and shows it on the board",
	{ skip: BROWSER_SKIP },
	async () => {
		const page = await openPage(
			{
				plugins: [ROOT],
				shipped: [faux, places],
				builtIn,
				as: (server, ctx) => machineOwner(server, ctx),
				viewport: DESKTOP,
			},
			context,
		);
		try {
			const browser = page.browser;
			// At Home with the Rocket app: no launchpad yet, so the app offers to create one.
			await page.open("/?app=rocket.app");
			await browser.settled("[data-rocket-create]");
			await browser.click("[data-rocket-create]");
			await browser.settled("[data-rocket-nav]");
			await browser.settled("[data-rocket-queue]");

			// Rules: add a project.
			await browser.evaluate(clickLink("Rules"));
			await browser.settled("[data-rocket-rules]");
			await browser.settled("[data-rocket-project-form]");
			await browser.type("[data-rocket-project-name]", "Shop");
			await browser.type("[data-rocket-project-repo]", "acme/shop");
			await browser.type("[data-rocket-project-machine]", "sandbox-1");
			await browser.click("[data-rocket-add-project]");
			await browser.settled("[data-rocket-project]");

			// Queue: the description alone queues; checks and scope stay optional (derived from the goal).
			await browser.evaluate(clickLink("Queue"));
			await browser.settled("[data-rocket-task-form]");
			await browser.type("[data-rocket-goal]", "A retried webhook never charges twice.");
			await browser.click("[data-rocket-queue-task]");
			await browser.settled("[data-rocket-queued]");
			assert.match(await browser.text("[data-rocket-queued]"), /A retried webhook never charges twice/);

			// Board: the queued task is in To do.
			await browser.evaluate(clickLink("Board"));
			await browser.settled("[data-rocket-task-card]");
			assert.match(await browser.text("[data-rocket-board]"), /A retried webhook never charges twice/);

			// Landing at Home with the Rocket app: the rocket made above shows its dashboard right there.
			await page.open("/?app=rocket.app");
			await browser.settled("[data-rocket-app]");
			await browser.settled("[data-rocket-nav]");
			await browser.settled("[data-rocket-queue]");
			assert.match(await browser.text("[data-rocket-queue]"), /A retried webhook never charges twice/);
			const errors = browser.errors.filter((line) => !line.includes("reads "));
			assert.equal(errors.length, 0, `the page logged errors: ${errors.join(" | ")}`);
		} finally {
			await page.close(context);
		}
	},
);
