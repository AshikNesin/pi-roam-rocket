// GitHub App mechanics on the server: origin validation, manifest/install flow state, GitHub API calls (manifest
// conversion, app JWT, installation tokens, installations/repos), and Secrets handling. No secret ever leaves here in
// state, logs or plain rows.

import { createHash, createSign, randomBytes } from "node:crypto";
import { type Ctx, invalid, type PiRoamPrincipal, type Reference, type ThingId } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { type GitHubOrigin, GithubAppThing } from "../contract.ts";
import {
	checkGithubOrigin,
	type GithubInstallation,
	installationIdOf,
	installationsFromApi,
	installUrlOf,
	manifestFor,
	manifestPageOf,
	repositoriesOf,
	verifyWebhookSignature,
} from "../domain/github.ts";
import { offline } from "./github.ts";
import { RocketGithubStore, type StoredGithubApp } from "./github-store.ts";

/** The GitHub REST API base; ROCKET_GITHUB_API overrides it for tests. */
export function githubApiBase(): string {
	const raw = process.env.ROCKET_GITHUB_API?.trim();
	return raw === undefined || raw === "" ? "https://api.github.com" : raw.replace(/\/+$/, "");
}

/** The GitHub web base for manifest and install links; ROCKET_GITHUB_WEB overrides it for tests. */
export function githubWebBase(): string {
	const raw = process.env.ROCKET_GITHUB_WEB?.trim();
	return raw === undefined || raw === "" ? "https://github.com" : raw.replace(/\/+$/, "");
}

/** Whether loopback origins are allowed (only dev/tests, never a production Pi). */
export function loopbackAllowed(): boolean {
	return (
		process.env.ROCKET_OFFLINE === "1" ||
		process.env.NODE_ENV === "test" ||
		process.env.ROCKET_GITHUB_ALLOW_LOOPBACK === "1"
	);
}

/** The public origins of Pi's host addresses (PublicAddresses value). */
export function hostedOriginsOf(addresses: readonly unknown[]): string[] {
	const out: string[] = [];
	for (const entry of addresses) {
		if (typeof entry !== "object" || entry === null) continue;
		const address = entry as { readonly kind?: unknown; readonly origin?: unknown };
		if (address.kind === "host" && typeof address.origin === "string") out.push(address.origin);
	}
	return out;
}

/** Checks a candidate GitHub public origin against this Pi's allowed hosts and the dev/test loopback rule. */
export function checkOriginFor(
	origin: string,
	hosts: ReadonlySet<string>,
	hostedOrigins: readonly string[],
): GitHubOrigin {
	const checked = checkGithubOrigin(origin, {
		hosts,
		hostedOrigins,
		override: process.env.ROCKET_GITHUB_ORIGIN,
		allowLoopback: loopbackAllowed(),
	});
	return {
		origin: checked.origin,
		usable: checked.usable,
		reason: checked.reason,
		callbackUrl: checked.callbackUrl,
		setupUrl: checked.setupUrl,
		webhookUrl: checked.webhookUrl,
	};
}

/** The configured flow lifetime (10 minutes; ROCKET_GITHUB_FLOW_MS overrides it for expiry tests). */
export function flowLifetimeMs(): number {
	const raw = Number(process.env.ROCKET_GITHUB_FLOW_MS);
	return Number.isFinite(raw) && raw > 0 ? raw : 10 * 60_000;
}

/** SHA-256 of a flow cookie's binding, in hex. */
export function bindingHashOf(binding: string): string {
	return createHash("sha256").update(binding, "utf8").digest("hex");
}

/** Creates and stores a short-lived flow; answers its state, raw binding and expiry. */
export async function createFlow(
	store: { addFlow: (flow: StoredFlow, ctx: Ctx<PiRoamPrincipal>) => Promise<null> },
	input: {
		readonly purpose: "manifest" | "install";
		readonly origin: string;
		readonly manifestName?: string;
		readonly appId?: number;
	},
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly state: string; readonly binding: string; readonly expiresAt: number }> {
	const state = randomBytes(24).toString("base64url");
	const binding = randomBytes(32).toString("base64url");
	const now = Date.now();
	const expiresAt = now + flowLifetimeMs();
	await store.addFlow(
		{
			state,
			purpose: input.purpose,
			origin: input.origin,
			manifestName: input.manifestName ?? "",
			appId: input.appId ?? 0,
			bindingHash: bindingHashOf(binding),
			createdAt: now,
			expiresAt,
		},
		ctx,
	);
	return { state, binding, expiresAt };
}

type StoredFlow = {
	readonly state: string;
	readonly purpose: "manifest" | "install";
	readonly origin: string;
	readonly manifestName: string;
	readonly appId: number;
	readonly bindingHash: string;
	readonly createdAt: number;
	readonly expiresAt: number;
};

/** A random App name for a manifest: Rocket- plus 8 hex characters. */
export function newManifestName(): string {
	return `Rocket-${randomBytes(4).toString("hex")}`;
}

/** The manifest page for a flow: GitHub's App creation page with the state in its query. */
export function manifestPageFor(state: string): string {
	return manifestPageOf(githubWebBase(), state);
}

/** The install page for an App's slug and flow state. */
export function installPageFor(slug: string, state: string): string {
	return installUrlOf(githubWebBase(), slug, state);
}

/** The callback, setup and webhook URLs for an origin. */
export function urlsFor(origin: string): { callbackUrl: string; setupUrl: string; webhookUrl: string } {
	const manifest = manifestFor(origin, "");
	return {
		callbackUrl: manifest.redirect_url,
		setupUrl: manifest.setup_url,
		webhookUrl: manifest.hook_attributes.url,
	};
}

/** The manifest JSON object for an origin. */
export function manifestForOrigin(origin: string, name: string): Record<string, unknown> {
	return manifestFor(origin, name);
}

/** GitHub API headers for a request with or without a bearer token. */
function apiHeaders(authorization?: string): Record<string, string> {
	return {
		accept: "application/vnd.github+json",
		"x-github-api-version": "2022-11-28",
		...(authorization === undefined ? {} : { authorization }),
	};
}

function apiReachable(): void {
	if (offline() && (process.env.ROCKET_GITHUB_API?.trim() ?? "") === "") {
		throw new Error("GitHub is offline.");
	}
}

type JsonRecord = Record<string, unknown>;

function recordOf(value: unknown): JsonRecord | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonRecord) : undefined;
}

function stringField(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function numberField(value: unknown): number | undefined {
	const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
	return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** Exchanges a manifest code for the new App's credentials (no auth header, as GitHub specifies). */
export async function exchangeManifestCode(code: string): Promise<{
	readonly id: number;
	readonly slug: string;
	readonly name: string;
	readonly htmlUrl: string;
	readonly pem: string;
	readonly webhookSecret: string;
}> {
	apiReachable();
	const answered = await fetch(`${githubApiBase()}/app-manifests/${encodeURIComponent(code)}/conversions`, {
		method: "POST",
		headers: apiHeaders(),
		signal: AbortSignal.timeout(15_000),
	});
	if (!answered.ok) throw new Error(`GitHub refused the App conversion (${answered.status}).`);
	const body = recordOf(await answered.json());
	const id = numberField(body?.id);
	const slug = stringField(body?.slug);
	const name = stringField(body?.name);
	const pem = stringField(body?.pem);
	const webhookSecret = stringField(body?.webhook_secret);
	const htmlUrl = stringField(body?.html_url) || (slug === "" ? "" : `https://github.com/apps/${slug}`);
	if (id === undefined || slug === "" || name === "" || pem === "" || webhookSecret === "") {
		throw new Error("GitHub returned an incomplete App conversion.");
	}
	return { id, slug, name, htmlUrl, pem, webhookSecret };
}

/** Signs a short-lived RS256 GitHub App JWT (app id as issuer, valid about 9 minutes). */
export function signAppJwt(appId: number, pem: string): string {
	const now = Math.floor(Date.now() / 1000);
	const encode = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
	const head = encode({ alg: "RS256", typ: "JWT" });
	const body = encode({ iat: now - 30, exp: now + 9 * 60, iss: appId });
	const data = `${head}.${body}`;
	const signature = createSign("RSA-SHA256").update(data).sign(pem).toString("base64url");
	return `${data}.${signature}`;
}

type CachedToken = { readonly token: string; readonly expiresAt: number };
const tokenCache = new Map<string, CachedToken>();

/** Clears the in-memory installation tokens (on disconnect or a new connection). */
export function clearInstallationTokens(): void {
	tokenCache.clear();
}

async function installationToken(jwt: string, appId: number, installationId: number): Promise<string> {
	const key = `${githubApiBase()}|${appId}|${installationId}`;
	const cached = tokenCache.get(key);
	if (cached !== undefined && cached.expiresAt > Date.now() + 60_000) return cached.token;
	const answered = await fetch(`${githubApiBase()}/app/installations/${installationId}/access_tokens`, {
		method: "POST",
		headers: apiHeaders(`Bearer ${jwt}`),
		signal: AbortSignal.timeout(15_000),
	});
	if (!answered.ok) throw new Error(`GitHub refused an installation token (${answered.status}).`);
	const body = recordOf(await answered.json());
	const token = stringField(body?.token);
	if (token === "") throw new Error("GitHub returned no installation token.");
	const expires = Date.parse(stringField(body?.expires_at));
	tokenCache.set(key, {
		token,
		expiresAt: Number.isFinite(expires) ? expires : Date.now() + 3_600_000,
	});
	return token;
}

async function listAppInstallations(jwt: string): Promise<GithubInstallation[]> {
	const all: GithubInstallation[] = [];
	for (let page = 1; page <= 10; page++) {
		apiReachable();
		const answered = await fetch(`${githubApiBase()}/app/installations?per_page=100&page=${page}`, {
			headers: apiHeaders(`Bearer ${jwt}`),
			signal: AbortSignal.timeout(15_000),
		});
		if (!answered.ok) throw new Error(`GitHub refused the installation list (${answered.status}).`);
		const rows = await answered.json();
		const parsed = installationsFromApi(rows);
		all.push(...parsed);
		if (!Array.isArray(rows) || rows.length < 100) break;
	}
	return all;
}

async function listInstallationRepositories(token: string) {
	const all: ReturnType<typeof repositoriesOf> = [];
	for (let page = 1; page <= 10; page++) {
		apiReachable();
		const answered = await fetch(`${githubApiBase()}/installation/repositories?per_page=100&page=${page}`, {
			headers: apiHeaders(`Bearer ${token}`),
			signal: AbortSignal.timeout(15_000),
		});
		if (!answered.ok) throw new Error(`GitHub refused the installation repositories (${answered.status}).`);
		const body = recordOf(await answered.json());
		const rows = repositoriesOf(body?.repositories);
		all.push(...rows);
		if (rows.length < 100) break;
	}
	return all;
}

/** The seeded owner-level record thing Secrets binds Rocket's GitHub App credentials to. */
export async function githubThing(ctx: Ctx<PiRoamPrincipal>): Promise<ThingId> {
	// Seeding runs as the kind registers at server load; wait briefly for it on a fresh server.
	for (let tries = 0; tries < 200; tries++) {
		const one = await ctx.get(OneThing, { kind: GithubAppThing.name });
		const id = one.thing.value;
		if (id !== "") return id;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error("The GitHub App record is not ready yet.");
}

/** Signs an app JWT from the stored PEM secret (the decoded PEM string exists only for the callback). */
export async function appJwtOf(app: StoredGithubApp, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	const secrets = await ctx.get(Secrets, {});
	const thing = await githubThing(ctx);
	return withSecret(
		secrets,
		{ thing, token: app.pemToken },
		(bytes) => signAppJwt(app.id, new TextDecoder().decode(bytes)),
		ctx,
	);
}

/** Fetches the App's installations and each one's repositories from GitHub, using its stored key. */
export async function refreshAppInstallations(
	app: StoredGithubApp,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly items: GithubInstallation[]; readonly refreshedAt: number }> {
	const jwt = await appJwtOf(app, ctx);
	const installations = await listAppInstallations(jwt);
	const items: GithubInstallation[] = await Promise.all(
		installations.map(async (installation) => {
			const token = await installationToken(jwt, app.id, installation.id);
			return { ...installation, repositories: await listInstallationRepositories(token) };
		}),
	);
	return { items, refreshedAt: Date.now() };
}

/** Puts a secret, retrying briefly while a fresh Pi's built-in vault finishes provisioning its key. */
async function putSecret(
	secrets: Reference<typeof Secrets>,
	thing: ThingId,
	value: Uint8Array,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	for (let tries = 0; ; tries++) {
		try {
			return await secrets.put({ thing, value }, ctx);
		} catch (error) {
			const code = (error as { readonly code?: unknown } | null)?.code;
			if (code === "pi.secrets.vault-failed" && tries < 100) {
				await new Promise((resolve) => setTimeout(resolve, 25));
				continue;
			}
			throw error;
		}
	}
}

/** Stores an App's PEM and webhook secret in Secrets, bound to Rocket's GitHub App thing; returns opaque tokens. */
export async function storeAppSecrets(
	pem: string,
	webhookSecret: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly pemToken: string; readonly webhookSecretToken: string }> {
	const secrets = await ctx.get(Secrets, {});
	const thing = await githubThing(ctx);
	const encoder = new TextEncoder();
	const pemToken = await putSecret(secrets, thing, encoder.encode(pem), ctx);
	try {
		const webhookSecretToken = await putSecret(secrets, thing, encoder.encode(webhookSecret), ctx);
		return { pemToken, webhookSecretToken };
	} catch (error) {
		await secrets.remove({ thing, token: pemToken }, ctx).catch(() => {});
		throw error;
	}
}

/** Removes the App's two Secrets tokens (and any other secret bound to its thing). */
export async function removeAppSecrets(app: StoredGithubApp, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const secrets = await ctx.get(Secrets, {});
	const thing = await githubThing(ctx);
	await secrets.remove({ thing, token: app.pemToken }, ctx).catch(() => {});
	await secrets.remove({ thing, token: app.webhookSecretToken }, ctx).catch(() => {});
	await secrets.keepOnly({ thing, tokens: [] }, ctx).catch(() => {});
}

/** Verifies a webhook body's signature against the stored App webhook secret. */
export async function verifyAppWebhook(
	app: StoredGithubApp,
	body: Uint8Array,
	header: string | null,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	if (header === null) return false;
	try {
		const secrets = await ctx.get(Secrets, {});
		const thing = await githubThing(ctx);
		return await withSecret(
			secrets,
			{ thing, token: app.webhookSecretToken },
			(bytes) => verifyWebhookSignature(new TextDecoder().decode(bytes), body, header),
			ctx,
		);
	} catch {
		return false;
	}
}

/** Refreshes the stored App's installations from GitHub and saves them to Rocket's GitHub store. */
export async function refreshStoredInstallations(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const store = await ctx.get(RocketGithubStore, {});
	const app = await store.getApp({}, ctx);
	if (app === null) throw invalid("args", "rocket: no GitHub App is connected.");
	try {
		const refreshed = await refreshAppInstallations(app, ctx);
		await store.setInstallations(refreshed, ctx);
	} catch (error) {
		throw invalid("args", `rocket: GitHub's installations could not be refreshed: ${(error as Error).message}`);
	}
}

/** Disconnects the App: removes its secrets, app record, installations, deliveries, flows and in-memory tokens. */
export async function disconnectGithubApp(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const store = await ctx.get(RocketGithubStore, {});
	const app = await store.getApp({}, ctx);
	if (app !== null) {
		try {
			await removeAppSecrets(app, ctx);
		} catch {
			// Removing the App record still disconnects it; an unreadable secret can never be used by Rocket.
		}
	}
	await store.clearAll({}, ctx);
	clearInstallationTokens();
}

/** Resolves a query parameter that may be a number (installation_id) to a positive integer. */
export function installationIdFromQuery(value: string | null): number | undefined {
	return installationIdOf(value ?? undefined);
}

export { installationIdOf };
