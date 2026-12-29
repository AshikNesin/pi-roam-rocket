// The pages around the projects in a real browser: the Inbox lists the threads that need their person across projects
// and opens one in its project; Schedules gathers every project's schedules and adds one; Stats counts threads; the
// API page lists the endpoints and makes a key; the palette finds pages and projects, and old task links land on Home.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, ThingsList, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { PublicAddressKind } from "@earendil-works/pi-roam/v1/public-address";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { ProjectKind, type ProjectScheduleInput } from "../src/project-contract.ts";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;
type Rocket = Awaited<ReturnType<typeof openRocket>>;

function on({ browser }: Rocket) {
	const shows = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
	const gone = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
	const says = (selector: string, text: string) =>
		browser.wait(`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`);
	const theme = (to: "dark" | "light") =>
		browser.evaluate(
			`document.documentElement.dataset.colorScheme = ${JSON.stringify(to)}; new Promise((done) => setTimeout(done, 400))`,
		);
	return {
		shows,
		gone,
		says,
		theme,
		/** A picture once every transition ended. */
		async shot(name: string) {
			await browser.wait(
				`document.getAnimations().every((one) => one.playState !== "running" || one.effect.getTiming().iterations === Infinity)`,
			);
			await browser.screenshot(join(SHOTS, `settings-${name}.png`));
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

/** Empties a field at once, as selecting all and deleting does. */
const clear = (selector: string) => `{
	const field = document.querySelector(${JSON.stringify(selector)});
	Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "");
	field.dispatchEvent(new Event("input", { bubbles: true }));
}`;

/** Adds a schedule to the project at `space`, as its person would. */
async function schedule(rocket: Rocket, space: WorkspaceId, input: ProjectScheduleInput): Promise<string> {
	return rocket.server.host.root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: ProjectKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const thing = listed.value.rows[0]!.thing;
		await listed.stop();
		list.release();
		const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing: thing as never });
		try {
			const { id } = await withTicks(ref, "edit")!.putSchedule(input, ctx);
			return id as string;
		} finally {
			ref.release();
		}
	}, context);
}

it(
	"lists the threads that need their person across projects in the Inbox, and opens one in its project",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, gone, says, shot, errors } = on(rocket);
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
			await says(`[data-rocket-inbox-row="${asking}"]`, "Tiny Agents");
			await says(`[data-rocket-inbox-row="${asking}"]`, "Retry webhooks");
			await says(`[data-rocket-inbox-row="${asking}"]`, "Which payment provider should I use?");
			await shows(`[data-rocket-inbox-row="${other}"]`);
			await gone(`[data-rocket-inbox-row="${stopped}"]`);
			assert.equal(await browser.evaluate("document.querySelectorAll('[data-rocket-inbox-row]').length"), 2);
			// The sidebar's badge and the status line count them, and so does the tab's title.
			await says('[data-rocket-nav="inbox"]', "2");
			await shows('[data-rocket-need="2"]');
			await browser.wait('document.title.startsWith("(2) ")');
			await shot("inbox-dark");
			await on(rocket).theme("light");
			await shot("inbox-light");
			await on(rocket).theme("dark");

			// Stopped threads have their own tab.
			await browser.click('[data-rocket-inbox-tab="stopped"]');
			await shows(`[data-rocket-inbox-row="${stopped}"]`);
			await gone(`[data-rocket-inbox-row="${asking}"]`);
			await says(`[data-rocket-inbox-row="${stopped}"]`, "Stopped halfway.");

			// A row opens its thread in its project.
			await browser.click('[data-rocket-inbox-tab="needs"]');
			await browser.click(`[data-rocket-inbox-row="${other}"]`);
			await shows("[data-rocket-project-pane] [data-rocket-thread-open]");
			await says("[data-rocket-project-pane] [data-rocket-thread-open]", "Index the notes");
			await browser.wait(
				`document.querySelector("[data-rocket-project-name]")?.textContent.trim() === ${JSON.stringify("Distill")}`,
			);

			assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
		} finally {
			await rocket.close();
		}
	},
);

it("gathers every project's schedules on one page: runs, pauses, deletes and adds one", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, gone, says, shot, errors } = on(rocket);
	try {
		const agents = await rocket.project("Tiny Agents", {
			repositories: ["acme/tiny-agents"],
			coordinatorModel: await rocket.model("Boss", ["Scheduled."]),
			threadModel: await rocket.model("Hand", ["Checked."]),
		});
		const distill = await rocket.project("Distill", { repositories: ["acme/distill"] });

		await rocket.open("schedules");
		await shows("[data-rocket-schedules]");
		await shows("[data-rocket-schedules] [data-rocket-empty-state]");
		await says("[data-rocket-schedules]", "No schedules yet");
		const daily = await schedule(rocket, agents, {
			title: "Daily triage",
			brief: "Look at the open issues and report what is urgent.",
			every: "day",
			at: "09:00",
			zone: "UTC",
		});
		const weekly = await schedule(rocket, distill, {
			title: "Weekly dependencies",
			brief: "Check the dependencies for updates.",
			type: "research",
			every: "hours",
			hours: 168,
			enabled: false,
		});
		await shows(`[data-rocket-schedule-card="${daily}"]`);
		await shows(`[data-rocket-schedule-card="${weekly}"]`);
		await says("[data-rocket-schedules]", "Daily triage");
		await says("[data-rocket-schedules]", "Every day at 09:00");
		await says(`[data-rocket-schedule-card="${weekly}"]`, "Paused");
		await says("[data-rocket-schedules]", "Distill · research · Every 168 hours");
		await shows("[data-rocket-upcoming]");
		await says("[data-rocket-upcoming]", "Daily triage");
		await shot("schedules-dark");
		await on(rocket).theme("light");
		await shot("schedules-light");
		await on(rocket).theme("dark");

		// Paused resumes; resumed pauses. The switch keeps one accessible name and puts its state in aria-checked.
		const toggleName = await browser.evaluate(
			`document.querySelector('[data-rocket-schedule-toggle="${weekly}"]')?.getAttribute("aria-label")`,
		);
		assert.equal(toggleName, "Weekly dependencies enabled");
		await browser.click(`[data-rocket-schedule-toggle="${weekly}"]`);
		await gone(`[data-rocket-schedule-card="${weekly}"][data-rocket-schedule="off"]`);
		await browser.wait(
			`document.querySelector('[data-rocket-schedule-card="${weekly}"]').dataset.rocketSchedule === "on"`,
		);
		assert.equal(
			await browser.evaluate(
				`document.querySelector('[data-rocket-schedule-toggle="${weekly}"]')?.getAttribute("aria-label")`,
			),
			toggleName,
		);
		assert.equal(
			await browser.evaluate(
				`document.querySelector('[data-rocket-schedule-toggle="${weekly}"]')?.getAttribute("aria-checked")`,
			),
			"true",
		);
		await says(`[data-rocket-schedule-card="${weekly}"]`, "Next run");
		await browser.click(`[data-rocket-schedule-toggle="${weekly}"]`);
		await browser.wait(
			`document.querySelector('[data-rocket-schedule-card="${weekly}"]').dataset.rocketSchedule === "off"`,
		);
		assert.equal(
			await browser.evaluate(
				`document.querySelector('[data-rocket-schedule-toggle="${weekly}"]')?.getAttribute("aria-checked")`,
			),
			"false",
		);

		// Run now starts a thread and opens it in its project.
		await browser.click(`[data-rocket-schedule-run="${daily}"]`);
		await shows("[data-rocket-project-pane]");
		await browser.wait(
			`document.querySelector("[data-rocket-project-name]")?.textContent.trim() === ${JSON.stringify("Tiny Agents")}`,
		);
		await rocket.open("schedules");
		await says(`[data-rocket-schedule-card="${daily}"]`, "Ran 1 time");
		await says(`[data-rocket-schedule-card="${daily}"]`, "Open its last thread");

		// A new one, added here to the project picked.
		await browser.click("[data-rocket-schedule-add]");
		await browser.type("[data-rocket-schedule-title]", "Nightly report");
		await browser.type("[data-rocket-schedule-brief]", "Summarise what changed today.");
		await browser.evaluate(pick("[data-rocket-schedule-project]", "Distill"));
		await browser.click("[data-rocket-schedule-save]");
		await gone("[data-rocket-schedule-save]");
		await says("[data-rocket-schedules]", "Nightly report");
		assert.equal(await browser.evaluate("document.querySelectorAll('[data-rocket-schedule-card]').length"), 3);

		// Delete asks first; Escape keeps it, and confirming takes it away and moves focus to the next schedule row
		// (not to the body).
		await browser.evaluate(`document.querySelector('[data-rocket-schedule-remove="${weekly}"]').click()`);
		await shows(`[data-rocket-schedule-remove-ask="${weekly}"]`);
		await browser.escape();
		await gone(`[data-rocket-schedule-remove-ask="${weekly}"]`);
		await shows(`[data-rocket-schedule-card="${weekly}"]`);
		await browser.evaluate(`document.querySelector('[data-rocket-schedule-remove="${weekly}"]').click()`);
		await shows(`[data-rocket-schedule-remove-ask="${weekly}"]`);
		await browser.click(`[data-rocket-schedule-remove-ask="${weekly}"] [data-things-confirm-go]`);
		await gone(`[data-rocket-schedule-card="${weekly}"]`);
		await browser.wait(
			`document.activeElement?.closest("[data-rocket-schedule-card]") !== null && document.activeElement?.closest("[data-rocket-schedule-card]")?.dataset.rocketScheduleCard !== "${weekly}"`,
		);
		assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
	} finally {
		await rocket.close();
	}
});

it(
	"counts threads on Stats, lists the API's endpoints and makes a key, and finds pages and projects from the palette",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, gone, says, shot, errors } = on(rocket);
		try {
			const agents = await rocket.project("Tiny Agents", { repositories: ["acme/tiny-agents"] });
			await rocket.thread(
				agents,
				{ title: "Retry webhooks", brief: "Make it so." },
				{ status: "needs", report: "Which provider?" },
			);
			await rocket.thread(
				agents,
				{ title: "Tidy the README", brief: "Shorten it." },
				{ status: "done", report: "Done." },
			);
			await rocket.thread(agents, { title: "Ship it", brief: "Ship." }, { status: "stopped", report: "" });

			// Stats.
			await rocket.open("stats");
			await shows('[data-rocket-stats="3"]');
			await shows("[data-rocket-stats-at]");
			await says("[data-rocket-stats-at]", "Sampled at");
			await says("[data-rocket-stats]", "Threads");
			await says("[data-rocket-stats]", "1 needs you");
			await says("table", "acme/tiny-agents");
			await shot("stats-dark");
			await on(rocket).theme("light");
			await shot("stats-light");
			await on(rocket).theme("dark");

			// The API page.
			await rocket.open("api");
			await shows("[data-rocket-api-url][data-selectable]");
			await shows("[data-rocket-mcp-url][data-selectable]");
			await says("[data-rocket-api-url]", "/projects");
			await says("table", "GET /projects");
			await says("table", "POST /projects/:id/threads");
			assert.equal((await browser.text("table")).includes("/tasks"), false, "tasks are gone from the API");
			await browser.type("[data-rocket-key-name]", "From the test");
			await browser.click("[data-rocket-key-add]");
			await shows("[data-rocket-token]");
			await browser.click("[data-rocket-token] button:last-child");
			await gone("[data-rocket-token]");
			await shows('[data-rocket-key="read"]');
			await shot("api");
			await browser.evaluate(`document.querySelector('[data-rocket-key="read"] [data-rocket-key-remove]').click()`);
			await shows("[data-rocket-key-remove-ask]");
			await browser.escape();
			await gone("[data-rocket-key-remove-ask]");
			await shows('[data-rocket-key="read"]');
			await browser.evaluate(`document.querySelector('[data-rocket-key="read"] [data-rocket-key-remove]').click()`);
			await shows("[data-rocket-key-remove-ask]");
			await browser.click("[data-rocket-key-remove-ask] [data-things-confirm-go]");
			await gone('[data-rocket-key="read"]');
			await browser.wait(
				`document.activeElement?.tagName === "H2" && document.activeElement?.textContent.includes("Keys")`,
			);

			// The palette, from Home (Settings has no search button): pages and projects, and nothing of tasks.
			await rocket.open();
			// Escape closes from anywhere while it is open, and focus returns to the button that opened it.
			await browser.click("[data-rocket-search]");
			await shows("[data-rocket-palette]");
			await browser.wait(`document.activeElement?.hasAttribute("data-rocket-palette-input")`);
			await browser.evaluate(`document.querySelector('[data-rocket-nav="inbox"]').focus()`);
			await browser.escape();
			await gone("[data-rocket-palette]");
			await browser.wait(`document.activeElement?.hasAttribute("data-rocket-search")`);
			// Tab stays inside the dialog.
			await browser.click("[data-rocket-search]");
			await shows("[data-rocket-palette]");
			await browser.wait(`document.activeElement?.hasAttribute("data-rocket-palette-input")`);
			await browser.call("Input.dispatchKeyEvent", {
				type: "rawKeyDown",
				key: "Tab",
				code: "Tab",
				windowsVirtualKeyCode: 9,
			});
			await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab" });
			await browser.wait(`document.activeElement?.closest('[role="dialog"]') !== null`);
			await browser.type("[data-rocket-palette-input]", "Board");
			await browser.wait(
				`document.querySelector("[data-rocket-palette]")?.getAttribute("data-rocket-palette") === "0"`,
			);
			await browser.evaluate(clear("[data-rocket-palette-input]"));
			await browser.type("[data-rocket-palette-input]", "Schedules");
			await shows('[data-rocket-command="page:schedules"]');
			await shot("palette");
			await browser.enter();
			await shows("[data-rocket-schedules]");
			await rocket.open();
			await browser.click("[data-rocket-search]");
			await browser.type("[data-rocket-palette-input]", "Tiny");
			await shows(`[data-rocket-command="project:${agents}"]`);
			await browser.enter();
			await shows("[data-rocket-project-pane]");
			await shot("palette-project");

			// The sidebar says who is signed in, and an old task link lands on Home.
			assert.equal((await browser.text("[data-rocket-who]")).trim(), rocket.who.name);
			await rocket.open("t/some-old-task/diff");
			await shows("[data-rocket-home-projects]");
			await says("h1", "What should we build?");
			assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
		} finally {
			await rocket.close();
		}
	},
);

it(
	"shows a newer release in the status bar and Version settings, and leaves a folder install alone",
	OPTIONS,
	async () => {
		const releases = createServer((_request, response) => response.end('{"version":"99.0.0"}'));
		await new Promise<void>((resolve) => releases.listen(0, "127.0.0.1", resolve));
		const before = process.env.ROCKET_RELEASE_URL;
		process.env.ROCKET_RELEASE_URL = `http://127.0.0.1:${(releases.address() as { readonly port: number }).port}/`;
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, says, errors } = on(rocket);
		try {
			await rocket.open();
			await browser.click('[data-rocket-nav="settings"]');
			await shows("[data-rocket-check]");
			await browser.click("[data-rocket-check]");
			await shows("[data-rocket-update]");
			await says("[data-rocket-update]", "99.0.0");
			await says("[data-rocket-update-now]", "How");
			await shows("[data-rocket-update-how]");
			await says("[data-rocket-update-how]", "git pull");
			await says("[data-rocket-version]", "99.0.0 is out");
			assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
		} finally {
			await rocket.close();
			if (before === undefined) delete process.env.ROCKET_RELEASE_URL;
			else process.env.ROCKET_RELEASE_URL = before;
			await new Promise<void>((resolve) => releases.close(() => resolve()));
		}
	},
);

/** Gives the Pi a host name, so a device link is made for another device (with a QR code) instead of loopback. */
async function addHostName(rocket: Rocket, host: string): Promise<void> {
	await rocket.server.host.root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: rocket.pi, kind: PublicAddressKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const thing = listed.value.rows[0]!.thing;
		await listed.stop();
		list.release();
		const ref = await ctx.get(PublicAddressKind.contract, { workspace: rocket.pi, thing: thing as never });
		try {
			await withTicks(ref, "edit")!.change({ add: [host] }, ctx);
		} finally {
			ref.release();
		}
	}, context);
}

it(
	"makes a one-time sign-in link in Settings with Rocket controls, Copy, a QR code and a new link",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, says, shot, theme, errors } = on(rocket);
		try {
			const HOST = "rocket.example.test";
			await addHostName(rocket, HOST);
			await rocket.open("login");
			await shows("[data-rocket-device-link]");
			await shows("[data-device-link-make]");
			await says("[data-device-link-make]", "Sign in another device");
			await says("[data-rocket-device-link]", "Open it there, or scan its QR code");
			await shot("login-dark");

			// Before a link is made, the button is Rocket's own pill, not an unstyled browser control.
			const before = await browser.evaluate<{
				readonly radius: number;
				readonly border: number;
				readonly background: string;
				readonly color: string;
			}>(`(() => {
				const el = document.querySelector("[data-device-link-make]");
				const cs = getComputedStyle(el);
				return {
					radius: parseFloat(cs.borderTopLeftRadius),
					border: parseFloat(cs.borderTopWidth),
					background: cs.backgroundColor,
					color: cs.color,
				};
			})()`);
			assert.ok(before.radius >= 100, `button should be a Rocket pill, got radius ${before.radius}px`);
			assert.notEqual(before.background, "rgba(0, 0, 0, 0)", "the button should have Rocket's primary fill");

			await browser.click("[data-device-link-make]");
			await shows("[data-device-link-made]");
			await shows("[data-device-link-url]");
			await shows("[data-device-link-copy]");
			await shows("[data-rocket-device-link-qr] [data-things-qr]");
			await says("[data-device-link-made]", "Open this link on the other device before");
			await says("[data-device-link-make]", "Make a new link");
			const url = await browser.evaluate<string>("document.querySelector('[data-device-link-url]').value");
			assert.ok(url.startsWith(`https://${HOST}/_pi-roam/sign-in/link/#`), `unexpected link: ${url}`);

			// After making it, the URL field, Copy, Make a new link and QR code are Rocket-styled and sized.
			const after = await browser.evaluate<{
				readonly input: { readonly radius: number; readonly border: number; readonly font: string };
				readonly copy: {
					readonly radius: number;
					readonly border: number;
					readonly iconWidth: number;
				};
				readonly make: { readonly radius: number; readonly border: number };
				readonly qr: {
					readonly width: number;
					readonly height: number;
					readonly background: string;
					readonly fill: string;
					readonly label: string | null;
				};
			}>(`(() => {
				const input = document.querySelector("[data-device-link-url]");
				const copy = document.querySelector("[data-device-link-copy]");
				const make = document.querySelector("[data-device-link-make]");
				const qr = document.querySelector("[data-things-qr]");
				const ics = getComputedStyle(input);
				const ccs = getComputedStyle(copy);
				const mcs = getComputedStyle(make);
				const qcs = getComputedStyle(qr);
				const icon = copy.querySelector("svg");
				const box = qr.getBoundingClientRect();
				return {
					input: { radius: parseFloat(ics.borderTopLeftRadius), border: parseFloat(ics.borderTopWidth), font: ics.fontFamily },
					copy: {
						radius: parseFloat(ccs.borderTopLeftRadius),
						border: parseFloat(ccs.borderTopWidth),
						iconWidth: icon === null ? 0 : icon.getBoundingClientRect().width,
					},
					make: { radius: parseFloat(mcs.borderTopLeftRadius), border: parseFloat(mcs.borderTopWidth) },
					qr: {
						width: box.width,
						height: box.height,
						background: qcs.backgroundColor,
						fill: qcs.fill,
						label: qr.getAttribute("aria-label"),
					},
				};
			})()`);
			assert.equal(after.input.radius, 8);
			assert.ok(after.input.border >= 1, "the link field should have a border");
			assert.ok(after.input.font.toLowerCase().includes("mono"), `link should be monospace: ${after.input.font}`);
			assert.ok(after.copy.radius >= 100, `Copy should be a Rocket pill, got ${after.copy.radius}px`);
			assert.ok(after.copy.border >= 1, "Copy should have a quiet border");
			assert.ok(after.copy.iconWidth >= 12, `Copy icon too small: ${after.copy.iconWidth}px`);
			assert.ok(after.make.radius >= 100, `Make a new link should be a Rocket pill, got ${after.make.radius}px`);
			assert.ok(after.make.border >= 1, "Make a new link should have a quiet border");
			assert.ok(
				after.qr.width >= 120 && Math.abs(after.qr.width - after.qr.height) < 1,
				`QR too small: ${after.qr.width}x${after.qr.height}`,
			);
			assert.equal(after.qr.label, "The sign-in link as a QR code");
			assert.ok(after.qr.background !== "rgba(0, 0, 0, 0)", "QR should stay white-backed for scanning");

			// Copy copies the link and says so, then returning to idle; a new link replaces the URL.
			await browser.click("[data-device-link-copy]");
			await browser.wait(`document.querySelector("[data-device-link-copy]").dataset.copyState === "copied"`);
			await says("[data-device-link-copy]", "Copied");
			await browser.click("[data-device-link-make]");
			await browser.wait(`document.querySelector("[data-device-link-url]").value !== ${JSON.stringify(url)}`);
			const next = await browser.evaluate<string>("document.querySelector('[data-device-link-url]').value");
			assert.ok(next.startsWith(`https://${HOST}/_pi-roam/sign-in/link/#`), `unexpected new link: ${next}`);
			assert.notEqual(next, url);

			// Light theme: the controls follow Rocket's light palette and the QR stays dark on light.
			const darkColor = await browser.evaluate<string>(
				`getComputedStyle(document.querySelector("[data-device-link-make]")).color`,
			);
			await theme("light");
			const light = await browser.evaluate<{
				readonly color: string;
				readonly background: string;
				readonly fill: string;
			}>(`(() => {
				const make = document.querySelector("[data-device-link-make]");
				const qr = document.querySelector("[data-things-qr]");
				return {
					color: getComputedStyle(make).color,
					background: getComputedStyle(qr).backgroundColor,
					fill: getComputedStyle(qr).fill,
				};
			})()`);
			assert.notEqual(light.color, darkColor, "button colour should follow the light theme");
			assert.ok(light.background !== "rgba(0, 0, 0, 0)");
			assert.equal(light.fill, after.qr.fill);
			await shot("login-light");
			await theme("dark");

			// Phone width: the URL field, Copy and QR code wrap inside the viewport without horizontal scroll.
			await browser.size(PHONE);
			const narrow = await browser.evaluate<{
				readonly viewport: number;
				readonly scrollWidth: number;
				readonly input: { readonly width: number; readonly right: number };
				readonly copyRight: number;
				readonly qr: { readonly width: number; readonly right: number };
			}>(`(() => {
				const box = (selector) => document.querySelector(selector).getBoundingClientRect();
				const input = box("[data-device-link-url]");
				const qr = box("[data-things-qr]");
				return {
					viewport: window.innerWidth,
					scrollWidth: document.documentElement.scrollWidth,
					input: { width: input.width, right: input.right },
					copyRight: box("[data-device-link-copy]").right,
					qr: { width: qr.width, right: qr.right },
				};
			})()`);
			assert.ok(
				narrow.scrollWidth <= narrow.viewport + 1,
				`horizontal overflow at phone width: ${JSON.stringify(narrow)}`,
			);
			assert.ok(
				narrow.input.width > 100 && narrow.input.right <= narrow.viewport + 1,
				`input overflow: ${JSON.stringify(narrow)}`,
			);
			assert.ok(narrow.copyRight <= narrow.viewport + 1, `Copy overflow: ${JSON.stringify(narrow)}`);
			assert.ok(
				narrow.qr.width >= 120 && narrow.qr.right <= narrow.viewport + 1,
				`QR overflow: ${JSON.stringify(narrow)}`,
			);
			await browser.size(DESKTOP);
			assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
		} finally {
			await rocket.close();
		}
	},
);

it("keeps Notifications and Login under Settings, and old links to Home", OPTIONS, async () => {
	const rocket = await openRocket(DESKTOP);
	const { browser } = rocket;
	const { shows, says } = on(rocket);
	try {
		await rocket.open("notifications");
		await shows('[data-rocket-pushover="off"]');
		await shows("[data-rocket-pushover-user]");
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll("[data-rocket-pushover] label")].map((one) => one.textContent.trim())`,
			),
			["User key", "API token"],
		);
		assert.equal(
			await browser.evaluate(`document.querySelector("[data-rocket-pushover-user]").labels[0]?.textContent.trim()`),
			"User key",
		);
		assert.equal(
			await browser.evaluate(
				`/button-module_root__/.test(document.querySelector("[data-rocket-pushover-save]").className)`,
			),
			true,
		);
		await says("h1", "Notifications");
		await browser.click('[data-rocket-nav="login"]');
		await shows("[data-rocket-device-link]");
		await browser.click("[data-rocket-settings-back]");
		await shows("[data-rocket-home-projects], [data-rocket-home-projects-empty]");
	} finally {
		await rocket.close();
	}
});
it("saves and clears the global instructions in Settings", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	const { shows, gone, says, errors } = on(rocket);
	try {
		await rocket.open("settings");
		await shows("[data-rocket-global-instructions]");
		assert.equal(
			await browser.evaluate(`document.querySelector('[aria-label="Theme"]')?.getAttribute("role")`),
			"group",
		);
		assert.equal(
			await browser.evaluate(
				`/segmented-control-module_item__/.test(document.querySelector('[data-rocket-theme="system"]').className)`,
			),
			true,
		);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll('[aria-label="Theme"] [aria-pressed="true"]').length`),
			1,
		);
		await shows("[data-rocket-global-instructions-text]");
		assert.equal(
			await browser.evaluate(`document.querySelector("[data-rocket-global-instructions-text]").value`),
			"",
		);
		await browser.type(
			"[data-rocket-global-instructions-text]",
			"Run `npm test` before reporting.\nPrefer small commits.",
		);
		assert.equal(
			await browser.evaluate(
				`/button-module_root__/.test(document.querySelector("[data-rocket-global-instructions-save]").className)`,
			),
			true,
		);
		// Slow the save down: the host Button stays focused and busy, with its label unchanged.
		await browser.call("Network.enable");
		await browser.call("Network.emulateNetworkConditions", {
			offline: false,
			latency: 600,
			downloadThroughput: -1,
			uploadThroughput: -1,
		});
		try {
			await browser.click("[data-rocket-global-instructions-save]");
			await browser.wait(
				`document.querySelector("[data-rocket-global-instructions-save]")?.getAttribute("aria-busy") === "true"`,
			);
			assert.equal(
				await browser.evaluate(
					`document.querySelector("[data-rocket-global-instructions-save]").textContent.trim()`,
				),
				"Save",
			);
			assert.equal(
				await browser.evaluate(
					`document.activeElement?.hasAttribute("data-rocket-global-instructions-save") === true`,
				),
				true,
				"pending keeps the focus on the Save button",
			);
			await says("[data-rocket-global-instructions-saved]", "Saved.");
		} finally {
			await browser.call("Network.emulateNetworkConditions", {
				offline: false,
				latency: 0,
				downloadThroughput: -1,
				uploadThroughput: -1,
			});
		}
		await shows("[data-rocket-global-instructions-clear]");
		await browser.reload();
		await shows("[data-rocket-global-instructions]");
		await browser.wait(
			`document.querySelector("[data-rocket-global-instructions-text]")?.value.includes("Prefer small commits.")`,
		);
		await shows("[data-rocket-global-instructions-clear]");

		await browser.click("[data-rocket-global-instructions-clear]");
		await shows('[data-rocket-confirm="clear-global-instructions"]');
		await browser.click('[data-rocket-confirm="clear-global-instructions"] [data-things-confirm-cancel]');
		await gone('[data-rocket-confirm="clear-global-instructions"]');
		await browser.click("[data-rocket-global-instructions-clear]");
		await shows('[data-rocket-confirm="clear-global-instructions"]');
		await browser.click('[data-rocket-confirm="clear-global-instructions"] [data-things-confirm-go]');
		await says("[data-rocket-global-instructions-saved]", "Cleared.");
		await browser.wait(`document.querySelector("[data-rocket-global-instructions-text]")?.value === ""`);
		await gone("[data-rocket-global-instructions-clear]");
		// With the button gone, the focus goes to the section heading, not the page body.
		await browser.wait(
			`document.activeElement?.tagName === "H2" && document.activeElement?.textContent.includes("Global instructions")`,
		);
		await browser.reload();
		await shows("[data-rocket-global-instructions]");
		await browser.wait(`document.querySelector("[data-rocket-global-instructions-text]")?.value === ""`);
		await gone("[data-rocket-global-instructions-clear]");

		// Over the length limit the save is refused here.
		await browser.evaluate(`{
			const field = document.querySelector("[data-rocket-global-instructions-text]");
			Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, "x".repeat(16001));
			field.dispatchEvent(new Event("input", { bubbles: true }));
		}`);
		await shows('[data-rocket-global-instructions-count="16001"]');
		assert.equal(
			await browser.evaluate(`document.querySelector("[data-rocket-global-instructions-save]").disabled`),
			true,
		);
		assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
	} finally {
		await rocket.close();
	}
});

it(
	"styles the Settings sidebar group headings as labelled sections in light and dark at desktop and phone widths",
	OPTIONS,
	async () => {
		const rocket = await openRocket();
		const { browser } = rocket;
		const { shows, shot, theme, errors } = on(rocket);
		try {
			await rocket.open("settings");
			await shows("[data-rocket-global-instructions]");

			const read = () =>
				browser.evaluate<{
					readonly headings: readonly {
						readonly text: string;
						readonly ariaLabel: string | null;
						readonly fontWeight: string;
						readonly textTransform: string;
						readonly fontSize: number;
						readonly letterSpacing: number;
						readonly color: string;
						readonly contrast: number;
						readonly display: string;
						readonly visible: boolean;
						readonly above: boolean;
						readonly right: number;
						readonly headingBlockSize: number;
					}[];
					readonly navFontSize: number;
					readonly navIds: readonly string[];
					readonly order: readonly (readonly string[])[];
					readonly scrollWidth: number;
					readonly viewport: number;
				}>(`(() => {
				const app = document.querySelector("[data-rocket-app]");
				const nav = document.querySelector('nav[aria-label="Settings"]');
				if (app === null || nav === null) throw new Error("Settings sidebar is missing");
				const px = (value) => parseFloat(value);
				const pixel = (value) => {
					const canvas = document.createElement("canvas");
					canvas.width = 1;
					canvas.height = 1;
					const ctx = canvas.getContext("2d", { willReadFrequently: true });
					ctx.clearRect(0, 0, 1, 1);
					ctx.fillStyle = value;
					ctx.fillRect(0, 0, 1, 1);
					const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
					return { r, g, b, a: a / 255 };
				};
				const luminance = ({ r, g, b }) => {
					const channel = (value) => {
						const s = value / 255;
						return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
					};
					return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
				};
				const contrast = (foreground, background) => {
					const mix = {
						r: foreground.r * foreground.a + background.r * (1 - foreground.a),
						g: foreground.g * foreground.a + background.g * (1 - foreground.a),
						b: foreground.b * foreground.a + background.b * (1 - foreground.a),
					};
					const one = luminance(mix);
					const two = luminance(background);
					return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
				};
				const background = pixel(getComputedStyle(app).backgroundColor);
				const sections = [...nav.querySelectorAll("section")];
				const headings = sections.map((section) => {
					const heading = section.querySelector("h2");
					const first = section.querySelector("button[data-rocket-nav]");
					if (heading === null || first === null) throw new Error("a settings group is missing its heading or item");
					const cs = getComputedStyle(heading);
					const box = heading.getBoundingClientRect();
					return {
						text: heading.textContent.trim(),
						ariaLabel: section.getAttribute("aria-label"),
						fontWeight: cs.fontWeight,
						textTransform: cs.textTransform,
						fontSize: px(cs.fontSize),
						letterSpacing: px(cs.letterSpacing),
						color: cs.color,
						contrast: contrast(pixel(cs.color), background),
						display: cs.display,
						visible: box.width > 0 && box.height > 0 && cs.visibility !== "hidden",
						above: first.getBoundingClientRect().top >= box.bottom - 0.5,
						right: box.right,
						headingBlockSize: box.height,
					};
				});
				const item = nav.querySelector("button[data-rocket-nav]");
				return {
					headings,
					navFontSize: px(getComputedStyle(item).fontSize),
					navIds: [...nav.querySelectorAll("button[data-rocket-nav]")].map((one) => one.getAttribute("data-rocket-nav")),
					order: sections.map((section) =>
						[...section.querySelectorAll("h2, button[data-rocket-nav]")].map((one) => one.textContent.trim()),
					),
					scrollWidth: document.documentElement.scrollWidth,
					viewport: window.innerWidth,
				};
			})()`);

			const check = async (label: string) => {
				const readBack = await read();
				assert.deepEqual(
					readBack.headings.map((one) => one.text),
					["You", "Rocket"],
					`${label}: the two group headings are present`,
				);
				assert.deepEqual(
					readBack.headings.map((one) => one.ariaLabel),
					["You", "Rocket"],
					`${label}: each group keeps its section label`,
				);
				assert.deepEqual(readBack.order, [
					["You", "General", "Notifications", "Login"],
					["Rocket", "Schedules", "Stats", "API", "GitHub"],
				]);
				assert.deepEqual(readBack.navIds, [
					"settings-general",
					"notifications",
					"login",
					"schedules",
					"stats",
					"api",
					"github",
				]);
				for (const heading of readBack.headings) {
					const name = `${label} "${heading.text}"`;
					assert.equal(heading.fontWeight, "600", `${name}: heading should be bold`);
					assert.equal(heading.textTransform, "uppercase", `${name}: heading should be uppercase`);
					assert.ok(
						heading.letterSpacing >= 0.5,
						`${name}: heading should be tracked, got ${heading.letterSpacing}px`,
					);
					assert.ok(
						heading.fontSize < readBack.navFontSize && heading.fontSize <= 12,
						`${name}: heading should be smaller than nav items (${heading.fontSize}px vs ${readBack.navFontSize}px)`,
					);
					assert.ok(heading.contrast >= 4.5, `${name}: contrast should be at least 4.5, got ${heading.contrast}`);
					assert.equal(
						heading.display,
						"block",
						`${name}: heading should be a block label, got ${heading.display}`,
					);
					assert.equal(heading.visible, true, `${name}: heading should be visible`);
					assert.equal(heading.above, true, `${name}: heading should sit above its nav items`);
					assert.ok(
						heading.right <= readBack.viewport + 1,
						`${name}: heading is outside the viewport (${heading.right} > ${readBack.viewport})`,
					);
				}
				assert.ok(
					readBack.scrollWidth <= readBack.viewport + 1,
					`${label}: horizontal overflow (${readBack.scrollWidth} > ${readBack.viewport})`,
				);
				return readBack;
			};

			const darkDesktop = await check("dark desktop");
			await shot("sidebar-dark");

			await theme("light");
			const lightDesktop = await check("light desktop");
			assert.notEqual(
				lightDesktop.headings[0]!.color,
				darkDesktop.headings[0]!.color,
				"heading colour should follow the light theme",
			);
			await shot("sidebar-light");

			await browser.size(PHONE);
			await browser.wait('matchMedia("(max-width: 720px)").matches');
			const lightPhone = await check("light phone");
			assert.ok(
				lightPhone.headings[0]!.headingBlockSize > 0 && lightPhone.headings[1]!.headingBlockSize > 0,
				"group labels stay visible on a phone",
			);
			await shot("sidebar-phone-light");

			await theme("dark");
			await check("dark phone");
			await shot("sidebar-phone-dark");

			await browser.size(DESKTOP);
			assert.equal(browser.errors.filter((line) => !line.includes("reads ")).join("\n"), "", errors().join("\n"));
		} finally {
			await rocket.close();
		}
	},
);
