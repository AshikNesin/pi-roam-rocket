// GitHub App Phase 1 on a real Pi Roam test server: manifest flow security, Secrets storage without leaks,
// installation/repository refresh, signature-verified webhook ingress, activity bounds and disconnect cleanup.

import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	ThingsList,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { ids, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { type GitHubOrigin, GithubAppThing } from "../src/contract.ts";
import { webhookSignature } from "../src/domain/github.ts";
import {
	type ProjectInput,
	ProjectKind,
	ProjectRemote,
	ProjectSpace,
	ThreadKind,
	type Trigger,
	type TriggerInput,
	type TriggerRun,
} from "../src/project-contract.ts";
import { RocketGithubStore } from "../src/server/github-store.ts";
import { cleanFixtures, type FixtureDirs, prepareFixtures, RocketHarness } from "./harness.ts";

process.env.ROCKET_OFFLINE = "1";

const PEM_HEADER = "-----BEGIN RSA PRIVATE KEY-----";
const WEBHOOK_SECRET = "whsec_rocket_test_secret";
const APP_ID = 4242;
const SLUG = "rocket-test-app";

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privatePem = keys.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const publicKey = keys.publicKey;

type GithubMock = {
	readonly base: string;
	readonly requests: {
		readonly method: string;
		readonly path: string;
		readonly headers: IncomingMessage["headers"];
		readonly body: string;
	}[];
	readonly state: {
		installations: { id: number; account: { login: string; type: string }; created_at: string }[];
		repositories: Record<number, { full_name: string; private: boolean; description?: string }[]>;
		tokenCalls: Record<number, number>;
	};
	close(): Promise<void>;
};

async function mockGithub(): Promise<GithubMock> {
	const requests: GithubMock["requests"] = [];
	const state: GithubMock["state"] = {
		installations: [{ id: 77, account: { login: "ashik", type: "User" }, created_at: "2026-01-01T00:00:00Z" }],
		repositories: {
			77: [
				{ full_name: "ashik/shop", private: true, description: "Shop" },
				{ full_name: "ashik/docs", private: false, description: "Docs" },
			],
		},
		tokenCalls: {},
	};
	const verifyJwt = (header: string | undefined): { iss: unknown; iat: number; exp: number } | undefined => {
		if (header === undefined || !header.startsWith("Bearer ")) return undefined;
		const token = header.slice(7);
		const parts = token.split(".");
		if (parts.length !== 3) return undefined;
		const [head, body, sig] = parts as [string, string, string];
		const ok = createVerify("RSA-SHA256")
			.update(head + "." + body)
			.verify(publicKey, Buffer.from(sig, "base64url"));
		if (!ok) return undefined;
		const parsed = JSON.parse(Buffer.from(head, "base64url").toString()) as { alg?: string };
		if (parsed.alg !== "RS256") return undefined;
		return JSON.parse(Buffer.from(body, "base64url").toString()) as { iss: unknown; iat: number; exp: number };
	};
	const answer = (res: ServerResponse, status: number, value: unknown) => {
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(value));
	};
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => {
			const url = new URL(req.url ?? "/", "http://127.0.0.1");
			const method = req.method ?? "GET";
			const path = url.pathname;
			requests.push({ method, path: path + url.search, headers: req.headers, body });
			if (method === "POST" && path === "/app-manifests/code-ok/conversions") {
				if (req.headers.authorization !== undefined) {
					return answer(res, 400, { message: "conversions take no Authorization header" });
				}
				return answer(res, 201, {
					id: APP_ID,
					slug: SLUG,
					name: "Rocket Test",
					html_url: "https://github.com/apps/" + SLUG,
					pem: privatePem,
					webhook_secret: WEBHOOK_SECRET,
				});
			}
			if (method === "POST" && path.startsWith("/app-manifests/")) {
				return answer(res, 404, { message: "no such manifest code" });
			}
			if (method === "GET" && path === "/app/installations") {
				const jwt = verifyJwt(req.headers.authorization);
				if (jwt === undefined || String(jwt.iss) !== String(APP_ID)) {
					return answer(res, 401, { message: "bad app jwt" });
				}
				if (jwt.exp - jwt.iat > 11 * 60) return answer(res, 401, { message: "jwt too long" });
				return answer(res, 200, state.installations);
			}
			const tokenPath = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
			if (method === "POST" && tokenPath !== null) {
				const id = Number(tokenPath[1]);
				const jwt = verifyJwt(req.headers.authorization);
				if (jwt === undefined || String(jwt.iss) !== String(APP_ID)) {
					return answer(res, 401, { message: "bad app jwt" });
				}
				state.tokenCalls[id] = (state.tokenCalls[id] ?? 0) + 1;
				return answer(res, 201, {
					token: "ghs_" + id,
					expires_at: new Date(Date.now() + 3_600_000).toISOString(),
				});
			}
			if (method === "GET" && path === "/installation/repositories") {
				const auth = req.headers.authorization;
				const found = /^Bearer ghs_(\d+)$/.exec(auth ?? "");
				if (found === null) return answer(res, 401, { message: "bad installation token" });
				const id = Number(found[1]);
				return answer(res, 200, { repositories: state.repositories[id] ?? [] });
			}
			answer(res, 404, { message: "not found" });
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as { port: number }).port;
	return {
		base: "http://127.0.0.1:" + port,
		requests,
		state,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

let fixtures: FixtureDirs;
let h: RocketHarness;
let github: GithubMock;

before(async () => {
	fixtures = await prepareFixtures();
});
after(() => cleanFixtures(fixtures));

beforeEach(async () => {
	github = await mockGithub();
	process.env.ROCKET_GITHUB_API = github.base;
	process.env.ROCKET_GITHUB_WEB = "https://github.com";
	delete process.env.ROCKET_GITHUB_ORIGIN;
	delete process.env.ROCKET_GITHUB_FLOW_MS;
	h = await RocketHarness.open(fixtures);
});

afterEach(async () => {
	await h?.close();
	await github?.close();
	delete process.env.ROCKET_GITHUB_API;
	delete process.env.ROCKET_GITHUB_WEB;
	delete process.env.ROCKET_GITHUB_ORIGIN;
	delete process.env.ROCKET_GITHUB_FLOW_MS;
});

const baseUrl = () => "http://127.0.0.1:" + h.server.port;
const ownerAuth = () => ({ authorization: "Bearer " + h.server.token(h.owner) });

function cookieFromResponse(response: Response, name = "rocket_github_flow"): string | undefined {
	const raw = response.headers.getSetCookie?.() ?? [];
	for (const one of raw) {
		const found = new RegExp("(?:^|,\\s*)" + name + "=([^;]+)").exec(one);
		if (found !== null) return found[1];
	}
	const single = response.headers.get("set-cookie");
	if (single === null) return undefined;
	const found = new RegExp(name + "=([^;]+)").exec(single);
	return found?.[1];
}

function setCookies(response: Response): string[] {
	return response.headers.getSetCookie?.() ?? [];
}

async function startManifest(origin = baseUrl(), extraHeaders: Record<string, string> = {}) {
	const answered = await fetch(baseUrl() + "/x/rocket/github/start", {
		method: "POST",
		headers: { ...ownerAuth(), "content-type": "application/json", ...extraHeaders },
		body: JSON.stringify({ origin }),
	});
	const json = (await answered.json().catch(() => ({}))) as Record<string, unknown>;
	return { answered, json, binding: cookieFromResponse(answered) };
}

async function connectApp() {
	const started = await startManifest();
	assert.equal(started.answered.status, 200, JSON.stringify(started.json));
	assert.ok(started.binding !== undefined, "start sets the flow cookie");
	const state = String(started.json.state);
	const callback = await fetch(
		baseUrl() + "/x/rocket/github/callback?code=code-ok&state=" + encodeURIComponent(state),
		{ redirect: "manual", headers: { cookie: "rocket_github_flow=" + started.binding } },
	);
	assert.equal(callback.status, 302, await callback.text());
	const installBinding = cookieFromResponse(callback);
	assert.ok(installBinding !== undefined, "callback sets the install flow cookie");
	const location = callback.headers.get("location") ?? "";
	assert.equal(location, baseUrl() + "/-/github?app=rocket.app");
	return { started, state, callback, installBinding };
}

async function adminGithub() {
	return h.admin(h.owner, async (remote, ctx) => {
		const watched = await remote.github.watch(ctx);
		const value = watched.value;
		await watched.stop();
		return value as {
			app: null | Record<string, unknown>;
			installations: { id: number; account: string; accountType: string; repositories: { name: string }[] }[];
			deliveries: { delivery: string; event: string; status: string; note: string; repo: string; action: string }[];
			refreshedAt: number;
		};
	});
}

async function webhook(
	event: string,
	delivery: string,
	payload: unknown,
	options: { secret?: string; signature?: boolean; rawBody?: string } = {},
) {
	const body = options.rawBody ?? JSON.stringify(payload);
	const headers: Record<string, string> = {
		"content-type": "application/json",
		"x-github-event": event,
		"x-github-delivery": delivery,
	};
	if (options.signature !== false) {
		headers["x-hub-signature-256"] = webhookSignature(options.secret ?? WEBHOOK_SECRET, body);
	}
	const response = await fetch(baseUrl() + "/x/rocket/github/webhook", { method: "POST", headers, body });
	return { response, json: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

async function findBytes(dir: string, needles: readonly string[]): Promise<string | undefined> {
	let entries: { isDirectory(): boolean; isFile(): boolean; name: string }[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return undefined;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			const found = await findBytes(full, needles);
			if (found !== undefined) return found;
		} else if (entry.isFile()) {
			let content: Buffer;
			try {
				content = await readFile(full);
			} catch {
				continue;
			}
			for (const needle of needles) if (content.includes(Buffer.from(needle, "utf8"))) return needle;
		}
	}
	return undefined;
}

function cspDirectives(header: string): Map<string, string[]> {
	const directives = new Map<string, string[]>();
	for (const part of header.split(";")) {
		const trimmed = part.trim();
		if (trimmed === "") continue;
		const [name, ...sources] = trimmed.split(/\s+/);
		if (name !== undefined) directives.set(name, sources);
	}
	return directives;
}

it("allows the GitHub manifest form submission in the page CSP without widening other directives", async () => {
	for (const path of ["/-/github?app=rocket.app", "/"]) {
		const response = await fetch(baseUrl() + path);
		assert.equal(response.status, 200, path);
		const header = response.headers.get("content-security-policy");
		assert.ok(header !== null, "Pi page responses carry a CSP header");
		const directives = cspDirectives(header);
		assert.deepEqual(directives.get("form-action"), ["'self'", "https://github.com"], path);

		// Every other directive keeps Pi Roam's baseline values; only form-action gains github.com.
		const baseline: Record<string, readonly (string | RegExp)[]> = {
			"default-src": ["'none'"],
			"connect-src": ["'self'", baseUrl().replace(/^http/, "ws")],
			"base-uri": ["'none'"],
			"frame-ancestors": ["'none'"],
			"style-src": ["'self'", /^'sha256-[^']+'$/],
			"img-src": ["'self'", "data:", "blob:"],
			"font-src": ["'self'"],
			"media-src": ["'self'"],
			"frame-src": ["'self'", "blob:"],
			"manifest-src": ["'self'"],
			"worker-src": ["'self'"],
		};
		for (const [name, expected] of Object.entries(baseline)) {
			const actual = directives.get(name) ?? [];
			assert.equal(actual.length, expected.length, name);
			for (const [index, source] of expected.entries()) {
				const value = actual[index] ?? "";
				if (source instanceof RegExp) assert.match(value, source, name);
				else assert.equal(value, source, name);
			}
		}
		const script = directives.get("script-src") ?? [];
		assert.equal(script.length, 2, "script-src");
		assert.equal(script[0], baseUrl() + "/_chord/web/");
		assert.match(script[1] ?? "", /^'nonce-[^']+'$/);
		assert.deepEqual(
			[...directives.keys()],
			[
				"default-src",
				"script-src",
				"connect-src",
				"base-uri",
				"form-action",
				"frame-ancestors",
				"style-src",
				"img-src",
				"font-src",
				"media-src",
				"frame-src",
				"manifest-src",
				"worker-src",
			],
		);
		for (const [name, sources] of directives) {
			if (name === "form-action") continue;
			assert.ok(!sources.some((source) => source.includes("github.com")), `${name} must not gain github.com`);
		}
	}
});

it("connects an App through the manifest flow, seals its secrets, installs and refreshes repositories", async () => {
	const before = await adminGithub();
	assert.equal(before.app, null);
	assert.deepEqual(before.installations, []);
	assert.deepEqual(before.deliveries, []);

	await assert.rejects(h.admin(h.agent(uuidv7()), (remote, ctx) => remote.githubOrigin({ origin: baseUrl() }, ctx)));
	const checked = (await h.admin(h.owner, (remote, ctx) =>
		remote.githubOrigin({ origin: baseUrl() }, ctx),
	)) as GitHubOrigin;
	assert.equal(checked.usable, true, checked.reason);
	assert.equal(checked.webhookUrl, baseUrl() + "/x/rocket/github/webhook");
	assert.equal(checked.callbackUrl, baseUrl() + "/x/rocket/github/callback");
	assert.equal(checked.setupUrl, baseUrl() + "/x/rocket/github/installed");

	// Owner only, and only from Rocket's own pages.
	assert.equal((await fetch(baseUrl() + "/x/rocket/github/start", { method: "POST", body: "{}" })).status, 401);
	assert.equal(
		(
			await fetch(baseUrl() + "/x/rocket/github/start", {
				method: "POST",
				headers: { ...ownerAuth(), "content-type": "application/json", "sec-fetch-site": "cross-site" },
				body: JSON.stringify({ origin: baseUrl() }),
			})
		).status,
		403,
	);
	assert.equal((await fetch(baseUrl() + "/x/rocket/github/install", { method: "POST" })).status, 401);
	const worker = h.server.token(h.agent(uuidv7()));
	assert.equal(
		(
			await fetch(baseUrl() + "/x/rocket/github/start", {
				method: "POST",
				headers: { authorization: "Bearer " + worker, "content-type": "application/json" },
				body: JSON.stringify({ origin: baseUrl() }),
			})
		).status,
		403,
	);

	const started = await startManifest();
	assert.equal(started.answered.status, 200, JSON.stringify(started.json));
	const manifest = JSON.parse(String(started.json.manifest)) as Record<string, unknown>;
	assert.match(String(manifest.name), /^Rocket-[0-9a-f]{8}$/);
	assert.equal(manifest.redirect_url, baseUrl() + "/x/rocket/github/callback");
	assert.equal(manifest.setup_url, baseUrl() + "/x/rocket/github/installed");
	assert.deepEqual(manifest.hook_attributes, {
		url: baseUrl() + "/x/rocket/github/webhook",
		active: true,
	});
	assert.deepEqual(manifest.default_permissions, {
		contents: "read",
		issues: "write",
		pull_requests: "write",
	});
	assert.deepEqual(manifest.default_events, ["issues", "issue_comment", "pull_request", "pull_request_review"]);
	assert.equal(
		started.json.url,
		"https://github.com/settings/apps/new?state=" + encodeURIComponent(String(started.json.state)),
	);
	const cookie = setCookies(started.answered).join("\n");
	assert.match(cookie, /HttpOnly/);
	assert.match(cookie, /SameSite=Lax/);
	assert.match(cookie, /Path=\/x\/rocket\/github/);
	assert.match(cookie, /Max-Age=600/);
	assert.ok(!JSON.stringify(started.json).includes(String(started.binding)), "binding is never in the JSON");

	// Wrong state or cookie do not consume the flow; the right pair works once.
	const state = String(started.json.state);
	const wrongCookie = await fetch(
		baseUrl() + "/x/rocket/github/callback?code=code-ok&state=" + encodeURIComponent(state),
		{ redirect: "manual", headers: { cookie: "rocket_github_flow=wrong" } },
	);
	assert.equal(wrongCookie.status, 403);
	const noCookie = await fetch(
		baseUrl() + "/x/rocket/github/callback?code=code-ok&state=" + encodeURIComponent(state),
		{ redirect: "manual" },
	);
	assert.equal(noCookie.status, 400);
	const wrongState = await fetch(baseUrl() + "/x/rocket/github/callback?code=code-ok&state=nope", {
		redirect: "manual",
		headers: { cookie: "rocket_github_flow=" + started.binding },
	});
	assert.equal(wrongState.status, 403);

	const connected = await connectApp();
	assert.equal(connected.callback.status, 302);
	const afterConnect = await adminGithub();
	assert.ok(afterConnect.app !== null);
	assert.deepEqual(
		[
			afterConnect.app.id,
			afterConnect.app.slug,
			afterConnect.app.name,
			afterConnect.app.callbackUrl,
			afterConnect.app.webhookUrl,
		],
		[APP_ID, SLUG, "Rocket Test", baseUrl() + "/x/rocket/github/callback", baseUrl() + "/x/rocket/github/webhook"],
	);
	assert.match(
		String(afterConnect.app.installUrl),
		/^https:\/\/github\.com\/apps\/rocket-test-app\/installations\/new\?state=/,
	);

	// One use: replaying the consumed manifest flow is refused.
	const replay = await fetch(baseUrl() + "/x/rocket/github/callback?code=code-ok&state=" + encodeURIComponent(state), {
		redirect: "manual",
		headers: { cookie: "rocket_github_flow=" + started.binding },
	});
	assert.equal(replay.status, 403);

	// The conversion call went out with no Authorization header.
	const conversion = github.requests.find((one) => one.path === "/app-manifests/code-ok/conversions");
	assert.ok(conversion !== undefined);
	assert.equal(conversion.headers.authorization, undefined);

	// Secrets are in the Secrets vault, bound to the owner-level thing; only opaque tokens are in Rocket's store and
	// nothing secret or token-bearing appears in RocketAdmin state.
	const stored = await h.asServer(async (ctx) => {
		const store = await ctx.get(RocketGithubStore, {});
		const app = await store.getApp({}, ctx);
		const secrets = await ctx.get(Secrets, {});
		const thing = (await ctx.get(OneThing, { kind: GithubAppThing.name })).thing.value;
		const pem = await withSecret(
			secrets,
			{ thing, token: app!.pemToken },
			(bytes) => new TextDecoder().decode(bytes),
			ctx,
		);
		const secret = await withSecret(
			secrets,
			{ thing, token: app!.webhookSecretToken },
			(bytes) => new TextDecoder().decode(bytes),
			ctx,
		);
		return { app: app!, pem, secret };
	});
	assert.equal(stored.pem, privatePem);
	assert.equal(stored.secret, WEBHOOK_SECRET);
	assert.ok(stored.app.pemToken !== "" && stored.app.webhookSecretToken !== "");
	const adminJson = JSON.stringify(await adminGithub());
	for (const forbidden of [
		PEM_HEADER,
		privatePem.slice(40, 120),
		WEBHOOK_SECRET,
		stored.app.pemToken,
		stored.app.webhookSecretToken,
	]) {
		assert.ok(!adminJson.includes(forbidden), "RocketAdmin state leaked " + forbidden.slice(0, 24));
	}
	// Neither the credential bytes nor the private key appear in any plain file under the Pi's data directory.
	const leaked = await findBytes(h.server.dataDir, [privatePem.slice(40, 120), WEBHOOK_SECRET]);
	assert.equal(leaked, undefined, "plain data directory leaked a secret");

	// Install: the owner route creates a fresh state+cookie and answers GitHub's install URL.
	const install = await fetch(baseUrl() + "/x/rocket/github/install", {
		method: "POST",
		headers: ownerAuth(),
	});
	assert.equal(install.status, 200);
	const installJson = (await install.json()) as { url?: string };
	const installLocation = installJson.url ?? "";
	assert.match(installLocation, /^https:\/\/github\.com\/apps\/rocket-test-app\/installations\/new\?state=/);
	const installState = new URL(installLocation).searchParams.get("state") ?? "";
	const installCookie = cookieFromResponse(install);
	assert.ok(installState !== "" && installCookie !== undefined);

	const badInstallCookie = await fetch(
		baseUrl() +
			"/x/rocket/github/installed?installation_id=77&setup_action=install&state=" +
			encodeURIComponent(installState),
		{ redirect: "manual", headers: { cookie: "rocket_github_flow=wrong" } },
	);
	assert.equal(badInstallCookie.status, 403);

	const installed = await fetch(
		baseUrl() +
			"/x/rocket/github/installed?installation_id=77&setup_action=install&state=" +
			encodeURIComponent(installState),
		{ redirect: "manual", headers: { cookie: "rocket_github_flow=" + installCookie } },
	);
	assert.equal(installed.status, 302, await installed.text());
	assert.equal(installed.headers.get("location"), baseUrl() + "/-/github?app=rocket.app");
	const afterInstall = await adminGithub();
	assert.equal(afterInstall.installations.length, 1);
	assert.equal(afterInstall.installations[0]?.id, 77);
	assert.equal(afterInstall.installations[0]?.account, "ashik");
	assert.equal(afterInstall.installations[0]?.accountType, "User");
	assert.deepEqual(
		afterInstall.installations[0]?.repositories.map((one) => one.name),
		["ashik/shop", "ashik/docs"],
	);
	assert.ok(
		github.requests.some((one) => one.method === "GET" && one.path.startsWith("/app/installations?")),
		"uses app JWT",
	);
	assert.ok(
		github.requests.some(
			(one) =>
				one.method === "GET" &&
				one.path.startsWith("/installation/repositories") &&
				one.headers.authorization === "Bearer ghs_77",
		),
		"uses installation token from the API",
	);
	assert.equal(github.state.tokenCalls[77], 1);

	// Refresh picks up new installations/repositories and reuses the in-memory installation token for 77.
	github.state.installations.push({
		id: 88,
		account: { login: "acme-org", type: "Organization" },
		created_at: "2026-02-01T00:00:00Z",
	});
	github.state.repositories[77] = [
		{ full_name: "ashik/shop", private: true, description: "Shop" },
		{ full_name: "ashik/new-one", private: false, description: "New" },
	];
	github.state.repositories[88] = [{ full_name: "acme-org/site", private: false, description: "Site" }];
	await h.admin(h.owner, (remote, ctx) => remote.refreshGitHub({}, ctx));
	const refreshed = await adminGithub();
	assert.ok(refreshed.refreshedAt > 0);
	assert.deepEqual(
		refreshed.installations.map((one) => one.id),
		[77, 88],
	);
	assert.deepEqual(
		refreshed.installations[0]?.repositories.map((one) => one.name),
		["ashik/shop", "ashik/new-one"],
	);
	assert.deepEqual(
		refreshed.installations[1]?.repositories.map((one) => one.name),
		["acme-org/site"],
	);
	assert.equal(github.state.tokenCalls[77], 1, "cached installation token reused");
	assert.equal(github.state.tokenCalls[88], 1);
	await assert.rejects(h.admin(h.agent(uuidv7()), (remote, ctx) => remote.refreshGitHub({}, ctx)));
});

it("rejects expired flows, bad origins and cross-origin starts", async () => {
	// Expired manifest flow.
	process.env.ROCKET_GITHUB_FLOW_MS = "15";
	const short = await startManifest();
	await new Promise((resolve) => setTimeout(resolve, 40));
	const expired = await fetch(
		baseUrl() + "/x/rocket/github/callback?code=code-ok&state=" + encodeURIComponent(String(short.json.state)),
		{ redirect: "manual", headers: { cookie: "rocket_github_flow=" + short.binding } },
	);
	assert.ok(expired.status === 403 || expired.status === 400, String(expired.status));
	delete process.env.ROCKET_GITHUB_FLOW_MS;

	// A bad origin is refused before a flow starts.
	const badOrigin = await startManifest("not a url");
	assert.equal(badOrigin.answered.status, 400);
	assert.ok(badOrigin.binding === undefined);

	// The test override pins the only usable origin.
	process.env.ROCKET_GITHUB_ORIGIN = "https://public.example.test";
	const loopback = (await h.admin(h.owner, (remote, ctx) =>
		remote.githubOrigin({ origin: baseUrl() }, ctx),
	)) as GitHubOrigin;
	assert.equal(loopback.usable, false);
	assert.match(loopback.reason, /public\.example\.test/);
	const publicOne = (await h.admin(h.owner, (remote, ctx) =>
		remote.githubOrigin({ origin: "https://public.example.test" }, ctx),
	)) as GitHubOrigin;
	assert.equal(publicOne.usable, true);
	assert.equal(publicOne.webhookUrl, "https://public.example.test/x/rocket/github/webhook");
	const refused = await startManifest(baseUrl());
	assert.equal(refused.answered.status, 400);
	assert.match(String(refused.json.error), /public\.example\.test/);
	delete process.env.ROCKET_GITHUB_ORIGIN;

	// Cross-origin start is refused by Chord/handler.
	const crossOrigin = await startManifest(baseUrl(), { origin: "https://evil.example" }).catch(() => undefined);
	if (crossOrigin !== undefined) assert.equal(crossOrigin.answered.status, 403);

	// Webhook before any App is connected: rejected, no signature or body needed.
	const noApp = await fetch(baseUrl() + "/x/rocket/github/webhook", { method: "POST", body: "{}" });
	assert.equal(noApp.status, 404);
});

it("verifies webhooks, handles ping and installation events, dedupes, bounds activity and clears secrets on disconnect", async () => {
	await connectApp();
	const connected = await adminGithub();
	assert.ok(connected.app !== null);

	// Signatures: missing, malformed and wrong secret are rejected without adding an activity entry.
	assert.equal((await webhook("ping", "d-missing", { zen: "x" }, { signature: false })).response.status, 401);
	assert.equal((await webhook("ping", "d-wrong", { zen: "x" }, { secret: "wrong-secret" })).response.status, 401);
	assert.equal(
		(await webhook("ping", "d-malformed", { zen: "x" }, { secret: "wrong", signature: true })).response.status,
		401,
	);
	assert.equal((await adminGithub()).deliveries.length, 0);

	// Ping is 200; a duplicate delivery id is deduped.
	const ping = await webhook("ping", "d-ping", { zen: "Keep it simple." });
	assert.equal(ping.response.status, 200);
	assert.deepEqual([ping.json.ok, ping.json.event], [true, "ping"]);
	assert.equal((await webhook("ping", "d-ping", { zen: "Keep it simple." })).response.status, 200);
	let current = await adminGithub();
	assert.equal(current.deliveries.length, 1);
	assert.deepEqual(
		[current.deliveries[0]?.event, current.deliveries[0]?.status, current.deliveries[0]?.note],
		["ping", "ok", "Webhook connected."],
	);

	// Unhandled events are accepted and logged as ignored.
	const issue = await webhook("issues", "d-issue", {
		action: "opened",
		repository: { full_name: "ashik/shop" },
	});
	assert.equal(issue.response.status, 202);
	current = await adminGithub();
	assert.equal(current.deliveries.length, 2);
	assert.deepEqual(
		[
			current.deliveries[0]?.event,
			current.deliveries[0]?.status,
			current.deliveries[0]?.repo,
			current.deliveries[0]?.action,
		],
		["issues", "ignored", "ashik/shop", "opened"],
	);
	assert.match(current.deliveries[0]?.note ?? "", /Ignored issues/);

	// Duplicate event delivery id is not logged twice or processed twice.
	const dupIssue = await webhook("issues", "d-issue", {
		action: "closed",
		repository: { full_name: "ashik/shop" },
	});
	assert.equal(dupIssue.response.status, 202);
	assert.equal((await adminGithub()).deliveries.length, 2);

	// Installation events update the installations/repositories cache.
	const installedEvent = await webhook("installation", "d-install", {
		action: "created",
		installation: { id: 99, account: { login: "octo", type: "User" } },
		repositories: [{ full_name: "octo/widgets", private: false, description: "Widgets" }],
	});
	assert.equal(installedEvent.response.status, 202);
	current = await adminGithub();
	const added = current.installations.find((one) => one.id === 99);
	assert.ok(added !== undefined);
	assert.equal(added.account, "octo");
	assert.deepEqual(
		added.repositories.map((one) => one.name),
		["octo/widgets"],
	);

	const reposEvent = await webhook("installation_repositories", "d-repos", {
		action: "added",
		installation: { id: 99, account: { login: "octo", type: "User" } },
		repositories_added: [{ full_name: "octo/gadgets", private: true, description: "Gadgets" }],
		repositories_removed: [],
	});
	assert.equal(reposEvent.response.status, 202);
	assert.deepEqual(
		(await adminGithub()).installations.find((one) => one.id === 99)?.repositories.map((one) => one.name),
		["octo/widgets", "octo/gadgets"],
	);
	const removedEvent = await webhook("installation_repositories", "d-repos-2", {
		action: "removed",
		installation: { id: 99 },
		repositories_added: [],
		repositories_removed: [{ full_name: "octo/widgets" }],
	});
	assert.equal(removedEvent.response.status, 202);
	assert.deepEqual(
		(await adminGithub()).installations.find((one) => one.id === 99)?.repositories.map((one) => one.name),
		["octo/gadgets"],
	);

	// Malformed JSON with a valid signature is refused; too-large bodies are 413.
	const malformed = await fetch(baseUrl() + "/x/rocket/github/webhook", {
		method: "POST",
		headers: {
			"x-github-event": "ping",
			"x-github-delivery": "d-bad-json",
			"x-hub-signature-256": webhookSignature(WEBHOOK_SECRET, "{oops"),
		},
		body: "{oops",
	});
	assert.equal(malformed.status, 400);
	const huge = "x".repeat(1024 * 1024 + 10);
	const tooLarge = await fetch(baseUrl() + "/x/rocket/github/webhook", {
		method: "POST",
		headers: {
			"x-github-event": "ping",
			"x-github-delivery": "d-huge",
			"x-hub-signature-256": webhookSignature(WEBHOOK_SECRET, huge),
		},
		body: huge,
	});
	assert.equal(tooLarge.status, 413);

	// Activity log and dedupe are bounded to the newest 100 deliveries.
	for (let at = 0; at < 105; at++) {
		const sent = await webhook("issues", "d-bound-" + at, {
			action: "edited",
			repository: { full_name: "ashik/shop" },
		});
		assert.equal(sent.response.status, 202);
	}
	current = await adminGithub();
	assert.equal(current.deliveries.length, 100);
	assert.equal(current.deliveries[0]?.delivery, "d-bound-104");
	assert.equal(
		current.deliveries.some((one) => one.delivery === "d-ping"),
		false,
	);

	// Existing API auth stays unaffected; the webhook route stays reachable without sign-in.
	assert.equal((await fetch(baseUrl() + "/x/rocket/v1/projects")).status, 401);

	// Disconnect removes the app, installations, deliveries and both secrets; the old webhook is rejected.
	const stored = await h.asServer(async (ctx) => {
		const store = await ctx.get(RocketGithubStore, {});
		return store.getApp({}, ctx);
	});
	assert.ok(stored !== null);
	await h.admin(h.owner, (remote, ctx) => remote.disconnectGitHub({}, ctx));
	const cleared = await adminGithub();
	assert.equal(cleared.app, null);
	assert.deepEqual(cleared.installations, []);
	assert.deepEqual(cleared.deliveries, []);
	await h.asServer(async (ctx) => {
		const secrets = await ctx.get(Secrets, {});
		const thing = (await ctx.get(OneThing, { kind: GithubAppThing.name })).thing.value;
		await assert.rejects(secrets.get({ thing, token: stored.pemToken }, ctx));
		await assert.rejects(secrets.get({ thing, token: stored.webhookSecretToken }, ctx));
	});
	const afterDisconnect = await webhook("ping", "d-after", { zen: "x" });
	assert.equal(afterDisconnect.response.status, 404);
	assert.equal((await adminGithub()).app, null);
	await assert.rejects(h.admin(h.agent(uuidv7()), (remote, ctx) => remote.disconnectGitHub({}, ctx)));
});

// --- Phase 2: project GitHub triggers ---------------------------------------------------------------

async function model(name: string, script: readonly string[]): Promise<ModelChoice> {
	const provider = await testModelProvider(h.server, { workspace: h.pi, by: h.owner, name, script }, context);
	return { provider, model: ids.model("faux-1"), thinking: "medium" };
}

async function makeProject(name: string, input: ProjectInput = {}): Promise<WorkspaceId> {
	return h.asServer(
		async (ctx) =>
			(
				await makeWorkspace(
					await ctx.get(Things, {}),
					ProjectSpace,
					{ workspace: h.pi, name, input, by: { kind: "person", person: h.owner.person } },
					ctx,
				)
			).workspace,
	);
}

type ProjectRead = {
	readonly id: string;
	readonly coordinator: string;
	readonly activityAt: number;
	readonly triggers: Trigger[];
	readonly triggerRuns: TriggerRun[];
};

async function readProject(space: WorkspaceId): Promise<ProjectRead> {
	return h.asServer(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: ProjectKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const thing = listed.value.rows[0]!.thing as string;
		await listed.stop();
		list.release();
		const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing: thing as never });
		try {
			const read = withTicks(ref, "read")!;
			return {
				id: thing,
				coordinator: read.coordinator.value,
				activityAt: read.activityAt.value,
				triggers: read.triggers.value,
				triggerRuns: read.triggerRuns.value,
			};
		} finally {
			ref.release();
		}
	});
}

// biome-ignore lint/suspicious/noExplicitAny: test helper calls whichever project edit method it names
type AnyEdit = Record<string, (...args: any[]) => Promise<any>>;

async function editProject<T>(space: WorkspaceId, fn: (edit: AnyEdit, ctx: never) => Promise<T>): Promise<T> {
	const { id } = await readProject(space);
	return h.as(h.owner, async (ctx) => {
		const ref = await ctx.get(ProjectKind.contract, { workspace: space, thing: id as never });
		try {
			return await fn(withTicks(ref, "edit") as unknown as AnyEdit, ctx as never);
		} finally {
			ref.release();
		}
	});
}

async function addTrigger(
	space: WorkspaceId,
	input: Partial<TriggerInput> & Pick<TriggerInput, "name" | "event" | "do" | "brief">,
): Promise<string> {
	const full: TriggerInput = {
		repository: "ashik/shop",
		action: "",
		labels: [],
		author: "",
		branch: "",
		type: "work",
		workflow: "",
		title: "",
		ignoreBots: true,
		...input,
	};
	const made = await editProject(space, (edit, ctx) => edit.putTrigger!(full, ctx));
	return (made as { id: string }).id;
}

async function threadsIn(space: WorkspaceId) {
	return h.asServer(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: ThreadKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const rows = listed.value.rows;
		await listed.stop();
		list.release();
		const out: {
			readonly id: string;
			readonly title: string;
			readonly brief: string;
			readonly type: string;
			readonly repository: string;
			readonly status: string;
			readonly workflow: { readonly pullRequest: boolean; readonly review: boolean };
		}[] = [];
		for (const row of rows) {
			const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing: row.thing as never });
			try {
				const read = withTicks(ref, "read")!;
				out.push({
					id: row.thing,
					title: read.title.value,
					brief: read.brief.value,
					type: read.type.value,
					repository: read.repository.value,
					status: read.status.value,
					workflow: read.workflow.value,
				});
			} finally {
				ref.release();
			}
		}
		return out;
	});
}

async function until<T>(what: string, read: () => Promise<T>, ok: (now: T) => boolean): Promise<T> {
	for (let tries = 0; tries < 400; tries++) {
		const now = await read();
		if (ok(now)) return now;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`never got there: ${what}: ${JSON.stringify(await read())}`);
}

/** Whether any file under the test Pi's data directory changed since `since` and contains `needle`. */
async function keptSince(needle: string, since: number): Promise<boolean> {
	for (const entry of await readdir(h.server.dataDir, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const file = join(entry.parentPath, entry.name);
		const info = await stat(file).catch(() => undefined);
		if (info === undefined || info.mtimeMs < since) continue;
		const data = await readFile(file).catch(() => undefined);
		if (data?.includes(needle)) return true;
	}
	return false;
}

async function deliveryOf(id: string) {
	const current = await adminGithub();
	return current.deliveries.find((one) => one.delivery === id);
}

async function connectWithShopAndDocs() {
	await connectApp();
	await webhook("installation", "d-install-shop", {
		action: "created",
		installation: { id: 77, account: { login: "ashik", type: "User" } },
		repositories: [
			{ full_name: "ashik/shop", private: true, description: "Shop" },
			{ full_name: "ashik/docs", private: false, description: "Docs" },
		],
	});
}

function issueEvent(
	action: string,
	extra: {
		sender?: { login: string; type: string };
		labels?: string[];
		author?: string;
		number?: number;
		title?: string;
	} = {},
) {
	return {
		action,
		repository: { full_name: "ashik/shop", html_url: "https://github.com/ashik/shop" },
		sender: extra.sender ?? { login: "octocat", type: "User" },
		issue: {
			number: extra.number ?? 7,
			title: extra.title ?? "Checkout fails",
			body: "Steps to reproduce",
			html_url: `https://github.com/ashik/shop/issues/${extra.number ?? 7}`,
			labels: (extra.labels ?? ["bug", "triage"]).map((name) => ({ name })),
			user: { login: extra.author ?? "octocat" },
		},
	};
}

it("adds, edits, validates, lists and removes project GitHub triggers", async () => {
	const space = await makeProject("Trigger CRUD", {
		repositories: ["ashik/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
	});
	const initial = await until(
		"a coordinator",
		() => readProject(space),
		(now) => now.coordinator !== "",
	);
	assert.deepEqual(initial.triggers, []);
	assert.deepEqual(initial.triggerRuns, []);

	const id = await addTrigger(space, {
		name: "  Triage new issues  ",
		event: "issues",
		action: "OPENED",
		labels: ["bug", " Bug ", "triage"],
		author: " octocat ",
		branch: "   ",
		do: "start-thread",
		type: "work",
		workflow: "pull-request",
		title: "Issue: {{issue.title}}",
		brief: "Handle {{issue.title}}",
	});
	const created = await readProject(space);
	assert.equal(created.triggers.length, 1);
	assert.deepEqual(
		{
			name: created.triggers[0]?.name,
			repository: created.triggers[0]?.repository,
			action: created.triggers[0]?.action,
			labels: created.triggers[0]?.labels,
			author: created.triggers[0]?.author,
			branch: created.triggers[0]?.branch,
			workflow: created.triggers[0]?.workflow,
			ignoreBots: created.triggers[0]?.ignoreBots,
			enabled: created.triggers[0]?.enabled,
		},
		{
			name: "Triage new issues",
			repository: "ashik/shop",
			action: "opened",
			labels: ["bug", "triage"],
			author: "octocat",
			branch: "",
			workflow: "pull-request",
			ignoreBots: true,
			enabled: true,
		},
	);

	// Editing keeps the id and changes only what is given.
	const updated = await editProject(space, (edit, ctx) =>
		(edit.putTrigger as (args: TriggerInput, ctx: unknown) => Promise<{ id: string }>)(
			{
				id,
				name: "Triage",
				enabled: false,
				repository: "ashik/docs",
				event: "issues",
				do: "tell-coordinator",
				brief: "Tell them",
			},
			ctx,
		),
	);
	assert.equal(updated.id, id);
	const edited = await readProject(space);
	assert.equal(edited.triggers[0]?.name, "Triage");
	assert.equal(edited.triggers[0]?.enabled, false);
	assert.equal(edited.triggers[0]?.repository, "ashik/docs");
	assert.equal(edited.triggers[0]?.do, "tell-coordinator");

	// Validation: names, briefs, repositories, actions, labels, unknown ids and bounds.
	const tries: Partial<TriggerInput>[] = [
		{ name: "   " },
		{ name: "x", brief: "   " },
		{ name: "x", repository: "not a repo" },
		{ name: "x", action: "bad action!" },
		{ name: "x", labels: Array.from({ length: 11 }, (_, at) => `l${at}`) },
		{ name: "x", brief: "x".repeat(40_001) },
	];
	for (const bad of tries) {
		await assert.rejects(
			editProject(space, (edit, ctx) =>
				(edit.putTrigger as (args: TriggerInput, ctx: unknown) => Promise<{ id: string }>)(
					{
						name: "Broken",
						event: "issues",
						do: "start-thread",
						brief: "Handle it",
						...bad,
					} as TriggerInput,
					ctx,
				),
			),
		);
	}
	await assert.rejects(
		editProject(space, (edit, ctx) =>
			(edit.putTrigger as (args: TriggerInput, ctx: unknown) => Promise<{ id: string }>)(
				{ id: "nope", name: "x", event: "issues", do: "start-thread", brief: "b" },
				ctx,
			),
		),
	);

	// Coordinator tools: trigger, triggers, untrigger.
	const coordinator = edited.coordinator;
	type CoordinatorRemote = {
		trigger(args: TriggerInput, ctx: unknown): Promise<{ ok: boolean; message: string; id: string }>;
		triggers(args: object, ctx: unknown): Promise<Trigger[]>;
		untrigger(args: { id: string }, ctx: unknown): Promise<{ ok: boolean; message: string }>;
	};
	const viaCoordinator = <T>(fn: (remote: CoordinatorRemote, ctx: unknown) => Promise<T>) =>
		h.as(h.agent(coordinator), async (ctx) =>
			fn((await ctx.get(ProjectRemote, {})) as unknown as CoordinatorRemote, ctx),
		);
	const made = (await viaCoordinator((remote, ctx) =>
		remote.trigger(
			{
				name: "Coordinator trigger",
				event: "issue_comment",
				action: "created",
				do: "tell-coordinator",
				brief: "Comment: {{comment.body}}",
			},
			ctx,
		),
	)) as { ok: boolean; id: string };
	assert.equal(made.ok, true);
	const listed = (await viaCoordinator((remote, ctx) => remote.triggers({}, ctx))) as Trigger[];
	assert.ok(listed.some((one) => one.id === made.id && one.name === "Coordinator trigger"));
	const removed = (await viaCoordinator((remote, ctx) => remote.untrigger({ id: made.id }, ctx))) as { ok: boolean };
	assert.equal(removed.ok, true);
	assert.equal(
		((await viaCoordinator((remote, ctx) => remote.triggers({}, ctx))) as Trigger[]).some(
			(one) => one.id === made.id,
		),
		false,
	);

	// Drop and bound.
	await editProject(space, (edit, ctx) =>
		(edit.dropTrigger as (args: { id: string }, ctx: unknown) => Promise<null>)({ id }, ctx),
	);
	assert.equal((await readProject(space)).triggers.length, 0);
	for (let at = 0; at < 20; at++)
		await addTrigger(space, { name: `Trigger ${at}`, event: "issues", do: "start-thread", brief: "Do it" });
	await assert.rejects(
		addTrigger(space, { name: "Over the limit", event: "issues", do: "start-thread", brief: "Do it" }),
	);
});

it("dispatches signed webhooks to matching triggers, starts threads, honors filters and ignores bots and duplicates", async () => {
	const space = await makeProject("Trigger Dispatch", {
		repositories: ["ashik/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", ["Handled."]),
	});
	await until(
		"a project",
		() => readProject(space),
		(now) => now.coordinator !== "",
	);
	await connectWithShopAndDocs();

	const triggerId = await addTrigger(space, {
		name: "Triage",
		repository: "ashik/shop",
		event: "issues",
		action: "opened",
		labels: ["bug", "triage"],
		author: "octocat",
		do: "start-thread",
		type: "work",
		workflow: "pull-request",
		title: "Triage: {{issue.title}}",
		brief: "Look at {{issue.title}} by {{issue.author}} at {{issue.url}} ({{event}}.{{action}} from {{repo.full_name}} / {{delivery}}) labels {{issue.labels}}",
	});
	// Disabled matching trigger must not fire.
	await addTrigger(space, {
		name: "Paused twin",
		enabled: false,
		repository: "ashik/shop",
		event: "issues",
		action: "opened",
		do: "start-thread",
		brief: "Should not run",
	});
	await addTrigger(space, {
		name: "Other repo",
		repository: "ashik/docs",
		event: "issues",
		action: "opened",
		do: "start-thread",
		brief: "Should not run",
	});
	await addTrigger(space, {
		name: "Branch only",
		repository: "ashik/shop",
		event: "pull_request",
		action: "opened",
		branch: "fix/trim",
		type: "research",
		do: "start-thread",
		brief: "PR {{pr.number}}: {{pr.title}} [{{pr.branch}} -> {{pr.base}}, draft={{pr.draft}}] by {{pr.author}}: {{pr.body}}",
	});

	// Non-matching events, actions, labels, authors, repos and bots record no runs.
	const ignored: [string, string, unknown][] = [
		["issues", "d-filters-1", issueEvent("opened", { labels: ["bug"] })],
		["issues", "d-filters-2", issueEvent("opened", { author: "bob" })],
		["issues", "d-filters-3", issueEvent("closed")],
		["issues", "d-filters-4", issueEvent("opened", { sender: { login: "robot", type: "Bot" } })],
		["issues", "d-filters-5", issueEvent("opened", { sender: { login: "dependabot[bot]", type: "User" } })],
		[
			"issues",
			"d-filters-6",
			{
				...issueEvent("opened"),
				repository: { full_name: "ashik/other", html_url: "https://github.com/ashik/other" },
			},
		],
		[
			"issue_comment",
			"d-filters-7",
			{
				action: "created",
				repository: { full_name: "ashik/shop" },
				sender: { login: "octocat", type: "User" },
				issue: issueEvent("opened").issue,
				comment: { body: "Comment", user: { login: "octocat" } },
			},
		],
	];
	for (const [event, delivery, payload] of ignored) {
		const sent = await webhook(event, delivery, payload);
		assert.equal(sent.response.status, 202);
	}
	// Wait for the ignored dispatches to settle and verify no thread/run was made.
	await until(
		"ignored delivery notes",
		() => deliveryOf("d-filters-7"),
		(one) => one !== undefined && /no matching trigger/.test(one.note),
	);
	assert.deepEqual(await threadsIn(space), []);
	assert.deepEqual((await readProject(space)).triggerRuns, []);

	// A matching issues.opened delivery starts one thread and records one run.
	const posted = await webhook("issues", "d-match-1", issueEvent("opened"));
	assert.equal(posted.response.status, 202);
	const [thread] = await until(
		"a triggered thread",
		() => threadsIn(space),
		(all) => all.length === 1,
	);
	assert.equal(thread?.title, "Triage: Checkout fails");
	assert.match(
		thread?.brief ?? "",
		/^Look at Checkout fails by octocat at https:\/\/github\.com\/ashik\/shop\/issues\/7 \(issues\.opened from ashik\/shop \/ d-match-1\) labels bug, triage/,
	);
	assert.equal(thread?.repository, "ashik/shop");
	assert.equal(thread?.type, "work");
	assert.equal(thread?.workflow.pullRequest, true, "workflow override is used");
	const ran = await until(
		"a trigger run",
		() => readProject(space),
		(now) => now.triggerRuns.length === 1,
	);
	assert.deepEqual(
		{
			trigger: ran.triggerRuns[0]?.trigger,
			name: ran.triggerRuns[0]?.name,
			event: ran.triggerRuns[0]?.event,
			action: ran.triggerRuns[0]?.action,
			delivery: ran.triggerRuns[0]?.delivery,
			repo: ran.triggerRuns[0]?.repo,
			outcome: ran.triggerRuns[0]?.outcome,
			thread: ran.triggerRuns[0]?.thread,
		},
		{
			trigger: triggerId,
			name: "Triage",
			event: "issues",
			action: "opened",
			delivery: "d-match-1",
			repo: "ashik/shop",
			outcome: "started",
			thread: thread?.id,
		},
	);
	const note = await until(
		"a delivery note",
		() => deliveryOf("d-match-1"),
		(one) => one?.status === "ok",
	);
	assert.match(note?.note ?? "", /Triage: started thread/);

	// Same delivery id is deduped, even with a matching payload: no second thread or run.
	assert.equal((await webhook("issues", "d-match-1", issueEvent("opened"))).response.status, 202);
	await new Promise((resolve) => setTimeout(resolve, 150));
	assert.equal((await threadsIn(space)).length, 1);
	assert.equal((await readProject(space)).triggerRuns.length, 1);

	// A PR with a mismatched branch does not fire; the right branch fires a research thread with PR placeholders.
	await webhook("pull_request", "d-pr-1", {
		action: "opened",
		repository: { full_name: "ashik/shop", html_url: "https://github.com/ashik/shop" },
		sender: { login: "octocat", type: "User" },
		pull_request: {
			number: 45,
			title: "Trim names",
			body: "Trims names.",
			html_url: "https://github.com/ashik/shop/pull/45",
			draft: false,
			user: { login: "octocat" },
			head: { ref: "fix/other" },
			base: { ref: "main" },
		},
	});
	await new Promise((resolve) => setTimeout(resolve, 150));
	assert.equal((await threadsIn(space)).length, 1);
	await webhook("pull_request", "d-pr-2", {
		action: "opened",
		repository: { full_name: "ashik/shop", html_url: "https://github.com/ashik/shop" },
		sender: { login: "octocat", type: "User" },
		pull_request: {
			number: 45,
			title: "Trim names",
			body: "Trims names.",
			html_url: "https://github.com/ashik/shop/pull/45",
			draft: true,
			user: { login: "octocat" },
			head: { ref: "fix/trim" },
			base: { ref: "main" },
		},
	});
	const research = await until(
		"a research thread",
		() => threadsIn(space),
		(all) => all.some((one) => one.title.startsWith("PR #45")),
	);
	const prThread = research.find((one) => one.type === "research");
	assert.ok(prThread !== undefined);
	assert.equal(prThread.title, "PR #45: Trim names");
	assert.match(prThread.brief, /^PR 45: Trim names \[fix\/trim -> main, draft=true\] by octocat: Trims names\./);
	assert.match(
		prThread.brief,
		/From GitHub: pull_request\.opened · PR #45 · ashik\/shop · https:\/\/github\.com\/ashik\/shop\/pull\/45/,
	);
});

it("tells the coordinator, runs multiple triggers per delivery, and records skipped outcomes", async () => {
	const space = await makeProject("Trigger Notify", {
		repositories: ["ashik/shop"],
		coordinatorModel: await model("Boss", ["Heard it."]),
		threadModel: await model("Hand", ["Handled."]),
	});
	const ready = await until(
		"a coordinator",
		() => readProject(space),
		(now) => now.coordinator !== "",
	);
	await connectWithShopAndDocs();

	await addTrigger(space, {
		name: "Issue thread",
		repository: "ashik/shop",
		event: "issues",
		action: "opened",
		do: "start-thread",
		brief: "Fix {{issue.title}}",
	});
	await addTrigger(space, {
		name: "Issue note",
		repository: "ashik/shop",
		event: "issues",
		action: "opened",
		do: "tell-coordinator",
		brief: "New issue #{{issue.number}}: {{issue.title}} {{issue.url}}",
	});
	await addTrigger(space, {
		name: "Empty template",
		repository: "ashik/shop",
		event: "issues",
		action: "opened",
		do: "start-thread",
		brief: "{{comment.body}}",
	});
	const before = ready.activityAt;
	const sinceMulti = Date.now();
	await webhook("issues", "d-multi-1", issueEvent("opened"));
	const after = await until(
		"three runs",
		() => readProject(space),
		(now) => now.triggerRuns.length === 3,
	);
	const outcomes = after.triggerRuns.map((one) => [one.name, one.outcome] as const).sort();
	assert.deepEqual(outcomes, [
		["Empty template", "skipped"],
		["Issue note", "told"],
		["Issue thread", "started"],
	]);
	const skipped = after.triggerRuns.find((one) => one.name === "Empty template");
	assert.match(skipped?.reason ?? "", /rendered empty/);
	assert.ok(after.activityAt > before);
	await until(
		"the triggered thread",
		() => threadsIn(space),
		(all) => all.length === 1,
	);

	// The coordinator actually got the rendered message: wait for its scripted turn to answer it.
	await until(
		"the coordinator's answer",
		() =>
			h.asServer(async (ctx) => {
				const session = await ctx.get(SessionControl, { session: ready.coordinator as SessionId });
				try {
					return (await session.answer({ entries: 20 }, ctx)).answers.length;
				} finally {
					session.release();
				}
			}),
		(count) => count >= 1,
	);
	await until(
		"the coordinator's message in its transcript",
		() => keptSince("New issue #7: Checkout fails https://github.com/ashik/shop/issues/7", sinceMulti),
		(found) => found,
	);
	const note = await until(
		"the delivery note",
		() => deliveryOf("d-multi-1"),
		(one) => one?.status === "ok",
	);
	assert.match(note?.note ?? "", /Issue note: told the coordinator/);
	assert.match(note?.note ?? "", /Issue thread: started thread/);
	assert.match(note?.note ?? "", /Empty template: skipped/);
});

it("skips a triggered thread when the project already has the working-thread limit", async () => {
	const space = await makeProject("Busy project", {
		repositories: ["ashik/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model(
			"Hand",
			Array.from({ length: 12 }, () => "Busy."),
		),
	});
	await until(
		"a coordinator",
		() => readProject(space),
		(now) => now.coordinator !== "",
	);
	await connectWithShopAndDocs();
	await addTrigger(space, {
		name: "Over cap",
		repository: "ashik/shop",
		event: "issues",
		action: "opened",
		do: "start-thread",
		brief: "Handle {{issue.title}}",
	});
	await h.asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		await Promise.all(
			Array.from({ length: 8 }, (_, at) =>
				makeThing(
					things,
					ThreadKind,
					{
						workspace: space,
						name: `Busy ${at}`,
						input: { title: `Busy ${at}`, brief: "Wait." },
						by: { kind: "person", person: h.owner.person },
					},
					ctx,
				),
			),
		);
	});
	await until(
		"the busy threads settle",
		() => threadsIn(space),
		(all) => all.length === 8 && all.every((one) => one.status !== "working"),
	);
	// Put them back to working (as if their turns were still running) without waking their sessions.
	await h.asServer(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: ThreadKind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const rows = listed.value.rows;
		await listed.stop();
		list.release();
		for (const row of rows) {
			const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing: row.thing as never });
			try {
				await withTicks(ref, "ops")!.set({ status: "working" }, ctx);
			} finally {
				ref.release();
			}
		}
	});
	await webhook("issues", "d-over-cap", issueEvent("opened"));
	const after = await until(
		"the skipped run",
		() => readProject(space),
		(now) => now.triggerRuns.length === 1,
	);
	assert.equal(after.triggerRuns[0]?.outcome, "skipped");
	assert.match(after.triggerRuns[0]?.reason ?? "", /8 threads are working already/);
	assert.equal((await threadsIn(space)).length, 8, "no ninth thread started");
	const note = await until(
		"the skipped delivery note",
		() => deliveryOf("d-over-cap"),
		(one) => one?.status === "skipped",
	);
	assert.match(note?.note ?? "", /Over cap: skipped \(8 threads are working already\.\)/);
});

it("tells the coordinator when the issue trigger matches and delivers fast", async () => {
	const space = await makeProject("Fast Webhook", {
		repositories: ["ashik/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
	});
	await until(
		"a coordinator",
		() => readProject(space),
		(now) => now.coordinator !== "",
	);
	await connectWithShopAndDocs();
	await addTrigger(space, {
		name: "Tell coordinator",
		repository: "ashik/shop",
		event: "issue_comment",
		action: "created",
		do: "tell-coordinator",
		brief: "{{comment.author}} commented on {{issue.title}}: {{comment.body}} ({{comment.url}})",
	});
	const started = Date.now();
	const since = Date.now();
	const sent = await webhook("issue_comment", "d-comment-1", {
		action: "created",
		repository: { full_name: "ashik/shop", html_url: "https://github.com/ashik/shop" },
		sender: { login: "octocat", type: "User" },
		issue: issueEvent("opened").issue,
		comment: {
			body: "Me too!",
			html_url: "https://github.com/ashik/shop/issues/7#issuecomment-1",
			user: { login: "octocat" },
		},
	});
	assert.equal(sent.response.status, 202);
	assert.ok(Date.now() - started < 2000, "webhook answers before trigger work completes");
	const after = await until(
		"a told run",
		() => readProject(space),
		(now) => now.triggerRuns.length === 1,
	);
	assert.equal(after.triggerRuns[0]?.outcome, "told");
	await until(
		"the rendered comment message",
		() => keptSince("octocat commented on Checkout fails: Me too!", since),
		(found) => found,
	);
	await until(
		"the coordinator answers",
		() =>
			h.asServer(async (ctx) => {
				const session = await ctx.get(SessionControl, { session: after.coordinator as SessionId });
				try {
					return (await session.answer({ entries: 20 }, ctx)).answers.length;
				} finally {
					session.release();
				}
			}),
		(count) => count >= 1,
	);
});
