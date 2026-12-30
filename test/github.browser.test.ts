// Settings → GitHub in a real browser: connect via manifest form, connected status, refresh, webhook activity,
// disconnect confirmation and the no-public-address empty state.

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, DESKTOP, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { webhookSignature } from "../src/domain/github.ts";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;
const WEBHOOK_SECRET = "whsec_browser_test";

type Mock = {
	readonly base: string;
	readonly state: { repositories: { full_name: string; private: boolean; description?: string }[] };
	close(): Promise<void>;
};

async function mockGithub(): Promise<Mock> {
	const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const pem = key.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
	const state: Mock["state"] = {
		repositories: [{ full_name: "ashik/shop", private: true, description: "Shop" }],
	};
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
					id: 5151,
					slug: "rocket-browser-app",
					name: "Rocket Browser",
					html_url: "https://github.com/apps/rocket-browser-app",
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
				return answer(res, 201, {
					token: "ghs_77",
					expires_at: new Date(Date.now() + 3_600_000).toISOString(),
				});
			}
			if (req.method === "GET" && path === "/installation/repositories") {
				return answer(res, 200, { repositories: state.repositories });
			}
			answer(res, 404, { message: "not found" });
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as { port: number }).port;
	return {
		base: "http://127.0.0.1:" + port,
		state,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

it(
	"connects, refreshes, shows activity, disconnects and explains when no public host is available in Settings → GitHub",
	OPTIONS,
	async () => {
		const github = await mockGithub();
		const before = process.env.ROCKET_GITHUB_API;
		process.env.ROCKET_GITHUB_API = github.base;
		const rocket = await openRocket(DESKTOP);
		const { browser } = rocket;
		try {
			const shows = (selector: string) =>
				browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
			const gone = (selector: string) =>
				browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
			const says = (selector: string, text: string) =>
				browser.wait(
					`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`,
				);
			const errors = () => browser.errors.filter((line) => !line.includes("reads "));

			await rocket.open("github");
			await shows('[data-rocket-github="off"]');
			await shows("[data-rocket-github-connect]");
			await browser.wait(`document.querySelector("[data-rocket-github-connect]").disabled === false`);
			const origin = await browser.evaluate<string>("location.origin");
			assert.equal(
				await browser.evaluate<string>(
					"document.querySelector('[data-rocket-github-callback]').dataset.rocketGithubCallback",
				),
				origin + "/x/rocket/github/callback",
			);
			assert.equal(
				await browser.evaluate<string>(
					"document.querySelector('[data-rocket-github-webhook]').dataset.rocketGithubWebhook",
				),
				origin + "/x/rocket/github/webhook",
			);
			await says("[data-rocket-github]", "Connect an App on your personal GitHub account");
			await browser.wait(
				`document.getAnimations().every((one) => one.playState !== "running" || one.effect.getTiming().iterations === Infinity)`,
			);
			await browser.screenshot(join(SHOTS, "settings-github-off.png"));

			// The page's real CSP allows submitting the manifest form to github.com (without widening anything else).
			const contentSecurityPolicy = await browser.evaluate<string>(
				'fetch(location.href).then((response) => response.headers.get("content-security-policy") ?? "")',
			);
			const formAction = contentSecurityPolicy
				.split(";")
				.map((part) => part.trim())
				.find((part) => part.startsWith("form-action "));
			assert.equal(formAction, "form-action 'self' https://github.com");
			const formActionSources = formAction.slice("form-action ".length).split(/\s+/);

			// Connect captures the manifest form instead of leaving for github.com.
			await browser.evaluate(`(() => {
				window.__githubForms = [];
				HTMLFormElement.prototype.submit = function () {
					const field = this.querySelector('input[name="manifest"]');
					window.__githubForms.push({ action: this.action, manifest: field ? field.value : "" });
				};
			})()`);
			await browser.click("[data-rocket-github-connect]");
			await browser.wait("window.__githubForms.length === 1");
			const form = await browser.evaluate<{ readonly action: string; readonly manifest: string }>(
				"window.__githubForms[0]",
			);
			assert.match(form.action, /^https:\/\/github\.com\/settings\/apps\/new\?state=/);
			assert.ok(
				formActionSources.includes(new URL(form.action).origin),
				"the page CSP's form-action allows the manifest form's target origin",
			);
			const manifest = JSON.parse(form.manifest) as {
				name: string;
				redirect_url: string;
				setup_url: string;
				hook_attributes: { url: string; active: boolean };
				default_permissions: Record<string, string>;
			};
			assert.match(manifest.name, /^Rocket-[0-9a-f]{8}$/);
			assert.equal(manifest.redirect_url, origin + "/x/rocket/github/callback");
			assert.equal(manifest.setup_url, origin + "/x/rocket/github/installed");
			assert.deepEqual(manifest.hook_attributes, {
				url: origin + "/x/rocket/github/webhook",
				active: true,
			});

			// Finish the manifest callback in the browser; it redirects to Settings → GitHub with the App connected.
			const state = new URL(form.action).searchParams.get("state") ?? "";
			await rocket.page.open("/x/rocket/github/callback?code=code-ok&state=" + encodeURIComponent(state));
			await shows('[data-rocket-github="on"]');
			await says("[data-rocket-github]", "Rocket Browser");
			await says("[data-rocket-github]", "rocket-browser-app");
			assert.match(
				await browser.evaluate<string>("document.querySelector('[data-rocket-github-install]').href"),
				/^https:\/\/github\.com\/apps\/rocket-browser-app\/installations\/new\?state=/,
			);
			assert.equal(
				await browser.evaluate<string>("document.querySelector('[data-rocket-github-install]').target"),
				"_blank",
			);
			await shows("[data-rocket-github-installations-empty]");
			const html = await browser.evaluate<string>("document.documentElement.outerHTML");
			assert.ok(!html.includes(WEBHOOK_SECRET), "the page HTML must not contain the webhook secret");
			assert.ok(!html.includes("BEGIN RSA PRIVATE KEY"), "the page HTML must not contain the private key");
			await browser.wait(
				`document.getAnimations().every((one) => one.playState !== "running" || one.effect.getTiming().iterations === Infinity)`,
			);
			await browser.screenshot(join(SHOTS, "settings-github-on.png"));

			// A signed webhook shows up in the activity log live.
			const payload = JSON.stringify({ action: "opened", repository: { full_name: "ashik/shop" } });
			const posted = await fetch("http://127.0.0.1:" + rocket.server.port + "/x/rocket/github/webhook", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-github-event": "issues",
					"x-github-delivery": "browser-d1",
					"x-hub-signature-256": webhookSignature(WEBHOOK_SECRET, payload),
				},
				body: payload,
			});
			assert.equal(posted.status, 202);
			await shows('[data-rocket-github-delivery="browser-d1"]');
			await says('[data-rocket-github-delivery="browser-d1"]', "issues");
			await says('[data-rocket-github-delivery="browser-d1"]', "ignored");

			// Refresh loads installations and repositories from GitHub's stand-in.
			github.state.repositories.push({ full_name: "ashik/docs", private: false, description: "Docs" });
			await browser.click("[data-rocket-github-refresh]");
			await shows('[data-rocket-github-installation="77"]');
			await says('[data-rocket-github-installation="77"]', "ashik");
			await shows('[data-rocket-github-repo="ashik/shop"]');
			await shows('[data-rocket-github-repo="ashik/docs"]');

			// Disconnect asks in place; confirming removes the App and clears the activity log.
			await browser.click("[data-rocket-github-disconnect]");
			await shows('[data-rocket-confirm="disconnect-github"]');
			await browser.click('[data-rocket-confirm="disconnect-github"] [data-things-confirm-go]');
			await shows('[data-rocket-github="off"]');
			await gone('[data-rocket-github="on"]');
			await gone('[data-rocket-github-delivery="browser-d1"]');

			// No usable public host: Connect is disabled and the reason is shown.
			process.env.ROCKET_GITHUB_ORIGIN = "https://public.example.test";
			await rocket.open("github");
			await shows("[data-rocket-github-unavailable]");
			await says("[data-rocket-github-unavailable]", "public.example.test");
			assert.equal(
				await browser.evaluate<boolean>("document.querySelector('[data-rocket-github-connect]').disabled"),
				true,
			);
			delete process.env.ROCKET_GITHUB_ORIGIN;
			await rocket.open("github");
			await browser.wait(`document.querySelector("[data-rocket-github-connect]").disabled === false`);

			assert.equal(errors().join("\n"), "");
		} finally {
			await rocket.close();
			delete process.env.ROCKET_GITHUB_ORIGIN;
			if (before === undefined) delete process.env.ROCKET_GITHUB_API;
			else process.env.ROCKET_GITHUB_API = before;
			await github.close();
		}
	},
);
