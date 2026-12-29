// Project Context → GitHub triggers in a real browser: empty states, add/preview/edit/validation/toggle/delete, recent
// activity and light/dark + phone layout, with a stand-in GitHub App connection.

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type ThingId,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { ProjectKind, type TriggerRun } from "../src/project-contract.ts";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;
const WEBHOOK_SECRET = "whsec_browser_triggers";

type Mock = { readonly base: string; close(): Promise<void> };

async function mockGithub(): Promise<Mock> {
	const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const pem = key.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
	const answer = (res: ServerResponse, status: number, value: unknown) => {
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(value));
	};
	const server = createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
			if (req.method === "POST" && path === "/app-manifests/code-ok/conversions") {
				return answer(res, 201, {
					id: 6161,
					slug: "rocket-triggers-app",
					name: "Rocket Triggers",
					html_url: "https://github.com/apps/rocket-triggers-app",
					pem,
					webhook_secret: WEBHOOK_SECRET,
				});
			}
			if (req.method === "GET" && path === "/app/installations") {
				return answer(res, 200, [
					{ id: 77, account: { login: "ashik", type: "User" }, created_at: "2026-01-01T00:00:00Z" },
				]);
			}
			if (req.method === "POST" && path === "/app/installations/77/access_tokens") {
				return answer(res, 201, { token: "ghs_77", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
			}
			if (req.method === "GET" && path === "/installation/repositories") {
				return answer(res, 200, {
					repositories: [
						{ full_name: "ashik/shop", private: true, description: "Shop" },
						{ full_name: "ashik/docs", private: false, description: "Docs" },
					],
				});
			}
			answer(res, 404, { message: "not found" });
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as { port: number }).port;
	return {
		base: `http://127.0.0.1:${port}`,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

const setValue = (selector: string, value: string) => `(() => {
	const el = document.querySelector(${JSON.stringify(selector)});
	const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
	Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
})()`;

it("adds, previews, edits, validates, toggles, deletes triggers and shows activity states", OPTIONS, async () => {
	const github = await mockGithub();
	const before = process.env.ROCKET_GITHUB_API;
	process.env.ROCKET_GITHUB_API = github.base;
	const rocket = await openRocket(DESKTOP);
	const { browser } = rocket;
	rocket.browser.allowWarnings("Rocket's older hooks hold more than each page uses");
	const shows = (selector: string) =>
		browser.wait(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0`);
	const gone = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
	const says = (selector: string, text: string) =>
		browser.wait(`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`);
	const theme = (to: "dark" | "light") =>
		browser.evaluate(
			`document.documentElement.dataset.colorScheme = ${JSON.stringify(to)}; new Promise((done) => setTimeout(done, 400))`,
		);
	const shot = (name: string) => browser.screenshot(join(SHOTS, `triggers-${name}.png`));
	const addRun = async (space: WorkspaceId, run: TriggerRun) => {
		await rocket.server.host.root(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: space, kind: ProjectKind.name, from: "" });
			const listed = await list.list.watch(ctx);
			const thing = listed.value.rows[0]!.thing as ThingId;
			await listed.stop();
			list.release();
			const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing });
			try {
				// biome-ignore lint/suspicious/noExplicitAny: test helper calls the ops tick directly
				await (withTicks(ref, "ops") as any).recordTrigger(run, ctx);
			} finally {
				ref.release();
			}
		}, context);
	};

	try {
		const space = await rocket.project("Trigger UI", { repositories: ["ashik/shop"] });
		await rocket.open(`space/${space}`);
		await browser.click('[data-rocket-pane-tab="context"]');
		// No App connected yet: the section explains and links to Settings → GitHub.
		await shows('[data-rocket-context="triggers"]');
		await shows("[data-rocket-triggers-no-app]");
		await says("[data-rocket-triggers-no-app]", "No GitHub App is connected");
		assert.equal(
			await browser.evaluate<string>(
				"document.querySelector('[data-rocket-triggers-settings-link]').getAttribute('href')",
			),
			"/-/github?app=rocket.app",
		);
		await shows("[data-rocket-triggers-empty]");
		assert.equal(await browser.evaluate("document.querySelector('[data-rocket-trigger-add]') !== null"), true);
		await shot("1-triggers-no-app");
		await theme("light");
		await shot("1-triggers-no-app-light");
		await theme("dark");

		// Connect the App in Settings → GitHub and refresh its installed repositories.
		await rocket.open("github");
		await shows("[data-rocket-github-connect]");
		await browser.wait(`document.querySelector("[data-rocket-github-connect]").disabled === false`);
		await browser.evaluate(`(() => {
				window.__githubForms = [];
				HTMLFormElement.prototype.submit = function () {
					const field = this.querySelector('input[name="manifest"]');
					window.__githubForms.push({ action: this.action, manifest: field ? field.value : "" });
				};
			})()`);
		await browser.click("[data-rocket-github-connect]");
		await browser.wait("window.__githubForms.length === 1");
		const form = await browser.evaluate<{ readonly action: string }>("window.__githubForms[0]");
		const state = new URL(form.action).searchParams.get("state") ?? "";
		await rocket.page.open(`/x/rocket/github/callback?code=code-ok&state=${encodeURIComponent(state)}`);
		await shows('[data-rocket-github="on"]');
		await browser.click("[data-rocket-github-refresh]");
		await shows('[data-rocket-github-repo="ashik/shop"]');

		await rocket.open(`space/${space}`);
		await browser.click('[data-rocket-pane-tab="context"]');
		await gone("[data-rocket-triggers-no-app]");
		await shows("[data-rocket-triggers-empty]");

		// Add: validation keeps Save disabled until name and brief are present.
		await browser.click("[data-rocket-trigger-add]");
		await shows('[data-rocket-trigger-form="new"]');
		await browser.wait(
			`[...document.querySelectorAll('[data-rocket-trigger-repository] option')].some((one) => one.value === "ashik/shop")`,
		);
		assert.equal(
			await browser.evaluate(
				"[...document.querySelectorAll('[data-rocket-trigger-repository] option')].map((one) => one.value).join(',')",
			),
			",ashik/docs,ashik/shop",
		);
		assert.equal(await browser.evaluate("document.querySelector('[data-rocket-trigger-save]').disabled"), true);
		await browser.evaluate(setValue("[data-rocket-trigger-name]", "Triage new issues"));
		await browser.evaluate(setValue("[data-rocket-trigger-labels]", "bug, triage"));
		await browser.evaluate(setValue("[data-rocket-trigger-author]", "octocat"));
		await browser.evaluate(setValue("[data-rocket-trigger-repository]", "ashik/shop"));
		await browser.evaluate(setValue("[data-rocket-trigger-action]", "opened"));
		await browser.evaluate(setValue("[data-rocket-trigger-workflow]", "pull-request"));
		await browser.evaluate(setValue("[data-rocket-trigger-title]", "Triage: {{issue.title}}"));
		assert.equal(
			await browser.evaluate("document.querySelector('[data-rocket-trigger-save]').disabled"),
			true,
			"a brief is still missing",
		);
		await browser.evaluate(setValue("[data-rocket-trigger-brief]", "Look at {{issue.title}} by {{issue.author}}"));
		await browser.wait(`document.querySelector("[data-rocket-trigger-save]").disabled === false`);

		// Too many labels is refused inline.
		await browser.evaluate(setValue("[data-rocket-trigger-labels]", "a,b,c,d,e,f,g,h,i,j,k"));
		await browser.wait(`document.body.innerText.includes("at most 10 labels")`);
		assert.equal(await browser.evaluate("document.querySelector('[data-rocket-trigger-save]').disabled"), true);
		await browser.evaluate(setValue("[data-rocket-trigger-labels]", "bug, triage"));
		await browser.wait(`document.querySelector("[data-rocket-trigger-save]").disabled === false`);

		// Preview renders the sample event with the same safe templates.
		await browser.click("[data-rocket-trigger-preview]");
		await shows("[data-rocket-trigger-preview-result]");
		assert.equal(
			await browser.evaluate(
				"document.querySelector('[data-rocket-trigger-preview-result]').dataset.rocketTriggerPreviewMatch",
			),
			"yes",
		);
		await says("[data-rocket-trigger-preview-title]", "Triage: Login fails for names with spaces");
		await says("[data-rocket-trigger-preview-body]", "Look at Login fails for names with spaces by octocat");
		await says("[data-rocket-trigger-preview-body]", "From GitHub: issues.opened");
		await browser.wait(
			`document.getAnimations().every((one) => one.playState !== "running" || one.effect.getTiming().iterations === Infinity)`,
		);
		await shot("2-trigger-form-dark");
		await theme("light");
		await shot("2-trigger-form-light");
		await theme("dark");

		// Save, then the row shows its details and last activity placeholder.
		await browser.click("[data-rocket-trigger-save]");
		await gone("[data-rocket-trigger-form]");
		await shows("[data-rocket-project-trigger]");
		const triggerId = await browser.evaluate<string>(
			"document.querySelector('[data-rocket-project-trigger]').dataset.rocketProjectTrigger",
		);
		assert.ok(triggerId.length > 0);
		const row = `[data-rocket-project-trigger="${triggerId}"]`;
		await says(row, "Triage new issues");
		await says(row, "ashik/shop");
		await says(row, "issues.opened");
		await says(row, "work thread (pull request)");
		await says(row, "labels: bug, triage");
		await says(row, "author: octocat");
		await says(row, "Not run yet");
		assert.equal(
			await browser.evaluate(
				`document.querySelector('${row} [data-rocket-trigger-toggle]').getAttribute('aria-checked')`,
			),
			"true",
		);

		// Edit: the form is pre-filled and saving keeps the row but changes what it does.
		await browser.click(`[data-rocket-trigger-edit="${triggerId}"]`);
		await shows(`[data-rocket-trigger-form="${triggerId}"]`);
		assert.equal(
			await browser.evaluate<string>("document.querySelector('[data-rocket-trigger-name]').value"),
			"Triage new issues",
		);
		await browser.evaluate(setValue("[data-rocket-trigger-name]", "Edited triage"));
		await browser.evaluate(setValue("[data-rocket-trigger-do]", "start-research"));
		await browser.evaluate(setValue("[data-rocket-trigger-brief]", "Research {{issue.title}}"));
		await browser.click("[data-rocket-trigger-save]");
		await gone("[data-rocket-trigger-form]");
		await says(row, "Edited triage");
		await says(row, "research thread");

		// Toggle enabled off; it persists after reload.
		await browser.click(`[data-rocket-trigger-toggle="${triggerId}"]`);
		await browser.wait(`document.querySelector('${row}').dataset.rocketTriggerOn === "off"`);
		await says(row, "Paused");
		assert.equal(
			await browser.evaluate(
				`document.querySelector('${row} [data-rocket-trigger-toggle]').getAttribute('aria-checked')`,
			),
			"false",
		);

		// Seed recent trigger activity: newest first, with reasons for skipped/error.
		await addRun(space, {
			trigger: triggerId,
			name: "Edited triage",
			event: "issues",
			action: "opened",
			delivery: "d-old",
			repo: "ashik/shop",
			outcome: "skipped",
			thread: "",
			reason: "8 threads are working already.",
			at: Date.now() - 120_000,
		});
		await addRun(space, {
			trigger: "other",
			name: "Empty template",
			event: "issues",
			action: "opened",
			delivery: "d-mid",
			repo: "ashik/shop",
			outcome: "error",
			thread: "",
			reason: "GitHub said no.",
			at: Date.now() - 60_000,
		});
		await addRun(space, {
			trigger: triggerId,
			name: "Edited triage",
			event: "issues",
			action: "opened",
			delivery: "d-new",
			repo: "ashik/shop",
			outcome: "told",
			thread: "",
			reason: "",
			at: Date.now(),
		});

		// Reload: triggers, enabled state and activity survive.
		await rocket.open(`space/${space}`);
		await browser.click('[data-rocket-pane-tab="context"]');
		await shows(`[data-rocket-project-trigger="${triggerId}"]`);
		await browser.wait(`document.querySelector('${row}').dataset.rocketTriggerOn === "off"`);
		await says(row, "Edited triage");
		await says(row, "Last: Told the coordinator");
		await shows("[data-rocket-trigger-runs]");
		await says('[data-rocket-trigger-run="0"]', "Edited triage");
		await says('[data-rocket-trigger-run="0"]', "Told the coordinator");
		await says('[data-rocket-trigger-run="1"]', "Empty template");
		await says('[data-rocket-trigger-run="1"]', "Failed: GitHub said no.");
		await says('[data-rocket-trigger-run="2"]', "Skipped: 8 threads are working already.");
		assert.equal(
			await browser.evaluate(
				`document.querySelector('[data-rocket-trigger-run="1"]').dataset.rocketTriggerRunOutcome`,
			),
			"error",
		);
		await shot("3-triggers-list-dark");
		await theme("light");
		await shot("3-triggers-list-light");
		await theme("dark");

		// A phone keeps the section and its form inside the pane without horizontal scrolling.
		await browser.size(PHONE);
		if (await browser.evaluate("document.querySelector('[data-rocket-pane-show]') !== null"))
			await browser.click("[data-rocket-pane-show]");
		if (
			await browser.evaluate(
				`document.querySelector('[data-rocket-pane-tab="context"]')?.getAttribute("aria-pressed") !== "true"`,
			)
		)
			await browser.click('[data-rocket-pane-tab="context"]');
		await shows('[data-rocket-context="triggers"]');
		await browser.click("[data-rocket-trigger-add]");
		await shows("[data-rocket-trigger-form]");
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await shot("4-triggers-phone");
		await browser.click("[data-rocket-trigger-cancel]");
		await browser.size(DESKTOP);

		// Delete asks in place; confirming removes the trigger, and then the empty state returns.
		await browser.click(`[data-rocket-trigger-remove="${triggerId}"]`);
		await shows(`[data-rocket-trigger-remove-ask="${triggerId}"]`);
		await browser.click(`[data-rocket-trigger-remove-ask="${triggerId}"] [data-things-confirm-go]`);
		await gone(`[data-rocket-project-trigger="${triggerId}"]`);
		await shows("[data-rocket-triggers-empty]");
		await says("[data-rocket-triggers-empty]", "No triggers yet");

		assert.equal(browser.errors.join("\n"), "");
	} finally {
		await rocket.close();
		if (before === undefined) delete process.env.ROCKET_GITHUB_API;
		else process.env.ROCKET_GITHUB_API = before;
		await github.close();
	}
});
