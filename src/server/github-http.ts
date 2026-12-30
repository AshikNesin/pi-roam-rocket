// Rocket's GitHub App HTTP routes: owner start/install (cookie-bound flows), public callback/installed callbacks, and
// the public signature-verified webhook ingress. Secrets never appear in a response, page, log or plain row.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	OwnerAccess,
	PublicAddresses,
	ServerRuntime,
} from "@earendil-works/pi-roam/v1/server";
import { activityForEvent, GITHUB_FLOW_COOKIE, urlsOf } from "../domain/github.ts";
import { rocketPlugin } from "../plugin.ts";
import {
	bindingHashOf,
	checkOriginFor,
	createFlow,
	exchangeManifestCode,
	flowLifetimeMs,
	hostedOriginsOf,
	installationIdFromQuery,
	installPageFor,
	manifestForOrigin,
	manifestPageFor,
	newManifestName,
	refreshAppInstallations,
	removeAppSecrets,
	storeAppSecrets,
	verifyAppWebhook,
} from "./github-app.ts";
import { RocketGithubStore, type StoredGithubApp } from "./github-store.ts";
import { dispatchGithubTriggers } from "./github-triggers.ts";

const BODY_LIMIT = 1024 * 1024;

function jsonAnswer(
	status: number,
	value: unknown,
	headers: Record<string, string | readonly string[]> = {},
): HttpResponse {
	return {
		kind: "json",
		status,
		headers: { "cache-control": "no-store", ...headers },
		value: value as never,
	};
}

function htmlAnswer(status: number, title: string, text: string): HttpResponse {
	return {
		kind: "html",
		status,
		headers: { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" },
		body:
			'<!doctype html><html><head><meta charset="utf-8"><title>' +
			title +
			"</title></head><body><h1>" +
			title +
			"</h1><p>" +
			text +
			"</p></body></html>",
	};
}

function flowCookie(binding: string, origin: string, maxAgeSeconds: number): string {
	const secure = origin.startsWith("https://") ? "; Secure" : "";
	return (
		GITHUB_FLOW_COOKIE +
		"=" +
		encodeURIComponent(binding) +
		"; Path=/x/rocket/github; HttpOnly; SameSite=Lax; Max-Age=" +
		maxAgeSeconds +
		secure
	);
}

function clearFlowCookie(origin: string): string {
	return flowCookie("", origin, 0);
}

function cookieFrom(request: HttpRequest, name: string): string | undefined {
	const raw = request.headers.get("cookie");
	if (raw === null) return undefined;
	for (const part of raw.split(";")) {
		const trimmed = part.trim();
		const at = trimmed.indexOf("=");
		if (at <= 0) continue;
		if (trimmed.slice(0, at) === name) {
			try {
				return decodeURIComponent(trimmed.slice(at + 1));
			} catch {
				return undefined;
			}
		}
	}
	return undefined;
}

async function isOwner(ctx: Ctx): Promise<boolean> {
	const principal = (ctx as Ctx<PiRoamPrincipal>).principal;
	if (principal === undefined || principal.kind !== "person") return false;
	const access = await ctx.get(OwnerAccess, {
		callerKey: callerKey({ kind: "person", person: principal.person, name: "" }),
	});
	return access.owner.value;
}

async function rawBody(request: HttpRequest, limit: number): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of request.body(limit)) {
		chunks.push(chunk);
		size += chunk.byteLength;
	}
	const out = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.byteLength;
	}
	return out;
}

function errorStatus(error: unknown): number {
	const status = (error as { readonly status?: unknown } | null)?.status;
	return typeof status === "number" ? status : 400;
}

function isCrossSite(request: HttpRequest): boolean {
	const site = request.headers.get("sec-fetch-site");
	if (site !== null && site !== "same-origin" && site !== "none") return true;
	const origin = request.headers.get("origin");
	return origin !== null && origin !== request.origin;
}

function isOwnerRequest(request: HttpRequest): boolean {
	return !isCrossSite(request);
}

/** Serves Rocket's GitHub App routes on host. */
export function serveGithubHttp(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, rocketPlugin.id("github-http"), (self) => {
		const router = self.registry(Http);
		const addresses = self.registry(PublicAddresses);
		const runtime = self.registry(ServerRuntime);
		const base = rocketPlugin.route("github");

		const originCheck = (origin: string) =>
			checkOriginFor(origin, router.value.hosts, hostedOriginsOf(addresses.value));

		const start = async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
			if (!isOwnerRequest(request)) return jsonAnswer(403, { error: "Cross-origin requests are refused." });
			if (!(await isOwner(ctx))) return jsonAnswer(403, { error: "Only this Pi's owner can connect GitHub." });
			let body: unknown = {};
			try {
				body = await request.json(BODY_LIMIT);
			} catch (error) {
				return jsonAnswer(errorStatus(error), { error: "Give { origin }." });
			}
			const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
			const candidate =
				typeof record.origin === "string" && record.origin.trim() !== "" ? record.origin.trim() : request.origin;
			const checked = originCheck(candidate);
			if (!checked.usable) return jsonAnswer(400, { error: checked.reason });
			const store = await ctx.get(RocketGithubStore, {});
			const name = newManifestName();
			const flow = await createFlow(
				store,
				{ purpose: "manifest", origin: checked.origin, manifestName: name },
				ctx as Ctx<PiRoamPrincipal>,
			);
			const manifest = manifestForOrigin(checked.origin, name);
			return jsonAnswer(
				200,
				{
					state: flow.state,
					url: manifestPageFor(flow.state),
					manifest: JSON.stringify(manifest),
					callbackUrl: checked.callbackUrl,
					setupUrl: checked.setupUrl,
					webhookUrl: checked.webhookUrl,
				},
				{ "set-cookie": flowCookie(flow.binding, checked.origin, Math.ceil(flowLifetimeMs() / 1000)) },
			);
		};

		const callback = async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
			const state = request.query.get("state") ?? "";
			const code = request.query.get("code") ?? "";
			const binding = cookieFrom(request, GITHUB_FLOW_COOKIE);
			if (state === "" || code === "" || binding === undefined) {
				return htmlAnswer(
					400,
					"GitHub connection failed",
					"This GitHub connection link is missing or expired. Start again from Settings → GitHub.",
				);
			}
			const store = await ctx.get(RocketGithubStore, {});
			const flow = await store.takeFlow(
				{ state, bindingHash: bindingHashOf(binding), purpose: "manifest" },
				ctx as Ctx<PiRoamPrincipal>,
			);
			if (flow === null) {
				return htmlAnswer(
					403,
					"GitHub connection failed",
					"This GitHub connection link is invalid or has expired. Start again from Settings → GitHub.",
				);
			}
			let converted: Awaited<ReturnType<typeof exchangeManifestCode>>;
			try {
				converted = await exchangeManifestCode(code);
			} catch {
				return htmlAnswer(
					502,
					"GitHub connection failed",
					"GitHub could not finish creating the App. Try again from Settings → GitHub.",
				);
			}
			const previous = await store.getApp({}, ctx as Ctx<PiRoamPrincipal>);
			if (previous !== null) await removeAppSecrets(previous, ctx as Ctx<PiRoamPrincipal>);
			await store.clearAll({}, ctx as Ctx<PiRoamPrincipal>);
			let tokens: { readonly pemToken: string; readonly webhookSecretToken: string };
			try {
				tokens = await storeAppSecrets(converted.pem, converted.webhookSecret, ctx as Ctx<PiRoamPrincipal>);
			} catch {
				return htmlAnswer(
					502,
					"GitHub connection failed",
					"Rocket could not save the App credentials. Try again from Settings → GitHub.",
				);
			}
			const urls = urlsOf(flow.origin);
			const installFlow = await createFlow(
				store,
				{ purpose: "install", origin: flow.origin, appId: converted.id },
				ctx as Ctx<PiRoamPrincipal>,
			);
			const installUrl = installPageFor(converted.slug, installFlow.state);
			const record: StoredGithubApp = {
				id: converted.id,
				slug: converted.slug,
				name: converted.name,
				htmlUrl: converted.htmlUrl,
				origin: flow.origin,
				callbackUrl: urls.callback,
				setupUrl: urls.installed,
				webhookUrl: urls.webhook,
				installUrl,
				createdAt: Date.now(),
				pemToken: tokens.pemToken,
				webhookSecretToken: tokens.webhookSecretToken,
			};
			await store.putApp(record, ctx as Ctx<PiRoamPrincipal>);
			return {
				kind: "redirect",
				status: 302,
				to: `${flow.origin}/-/github?app=rocket.app`,
				headers: {
					"cache-control": "no-store",
					"set-cookie": flowCookie(installFlow.binding, flow.origin, Math.ceil(flowLifetimeMs() / 1000)),
				},
			};
		};

		const installed = async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
			const state = request.query.get("state") ?? "";
			const binding = cookieFrom(request, GITHUB_FLOW_COOKIE);
			if (state === "" || binding === undefined) {
				return htmlAnswer(
					400,
					"GitHub installation failed",
					"This GitHub installation link is missing or expired. Start again from Settings → GitHub.",
				);
			}
			const store = await ctx.get(RocketGithubStore, {});
			const flow = await store.takeFlow(
				{ state, bindingHash: bindingHashOf(binding), purpose: "install" },
				ctx as Ctx<PiRoamPrincipal>,
			);
			if (flow === null) {
				return htmlAnswer(
					403,
					"GitHub installation failed",
					"This GitHub installation link is invalid or has expired. Start again from Settings → GitHub.",
				);
			}
			const app = await store.getApp({}, ctx as Ctx<PiRoamPrincipal>);
			if (app === null) {
				return htmlAnswer(400, "GitHub installation failed", "No GitHub App is connected to this Pi.");
			}
			const installationId = installationIdFromQuery(request.query.get("installation_id"));
			if (installationId !== undefined) {
				await store.upsertInstallationId({ id: installationId }, ctx as Ctx<PiRoamPrincipal>);
			}
			try {
				const refreshed = await refreshAppInstallations(app, ctx as Ctx<PiRoamPrincipal>);
				await store.setInstallations(refreshed, ctx as Ctx<PiRoamPrincipal>);
			} catch {
				// The installation id from GitHub is still saved; Refresh retries the listing from Settings.
			}
			return {
				kind: "redirect",
				status: 302,
				to: `${flow.origin}/-/github?app=rocket.app`,
				headers: {
					"cache-control": "no-store",
					"set-cookie": clearFlowCookie(flow.origin),
				},
			};
		};

		const install = async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
			if (!isOwnerRequest(request)) return jsonAnswer(403, { error: "Cross-origin requests are refused." });
			if (!(await isOwner(ctx))) return jsonAnswer(403, { error: "Only this Pi's owner can install GitHub Apps." });
			const store = await ctx.get(RocketGithubStore, {});
			const app = await store.getApp({}, ctx as Ctx<PiRoamPrincipal>);
			if (app === null) return jsonAnswer(400, { error: "No GitHub App is connected." });
			const flow = await createFlow(
				store,
				{ purpose: "install", origin: app.origin, appId: app.id },
				ctx as Ctx<PiRoamPrincipal>,
			);
			const url = installPageFor(app.slug, flow.state);
			await store.setInstallUrl({ url }, ctx as Ctx<PiRoamPrincipal>);
			return jsonAnswer(
				200,
				{ url },
				{ "set-cookie": flowCookie(flow.binding, app.origin, Math.ceil(flowLifetimeMs() / 1000)) },
			);
		};

		const webhook = async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
			const store = await ctx.get(RocketGithubStore, {});
			const app = await store.getApp({}, ctx as Ctx<PiRoamPrincipal>);
			if (app === null) return jsonAnswer(404, { error: "No GitHub App is connected." });
			let raw: Uint8Array;
			try {
				raw = await rawBody(request, BODY_LIMIT);
			} catch (error) {
				const status = errorStatus(error);
				return jsonAnswer(status === 413 ? 413 : 400, { error: "Webhook body could not be read." });
			}
			const signature = request.headers.get("x-hub-signature-256");
			if (!(await verifyAppWebhook(app, raw, signature, ctx as Ctx<PiRoamPrincipal>))) {
				return jsonAnswer(401, { error: "Invalid or missing webhook signature." });
			}
			let payload: unknown;
			try {
				payload = JSON.parse(new TextDecoder().decode(raw));
			} catch {
				return jsonAnswer(400, { error: "Webhook body is not JSON." });
			}
			const event = request.headers.get("x-github-event") ?? "";
			const delivery = request.headers.get("x-github-delivery") ?? "";
			const activity = activityForEvent(event, delivery, payload, Date.now());
			const added = await store.addDelivery(activity, ctx as Ctx<PiRoamPrincipal>);
			if (added) {
				if (event === "installation") {
					await store.applyInstallationEvent({ payload }, ctx as Ctx<PiRoamPrincipal>);
				} else if (event === "installation_repositories") {
					await store.applyInstallationRepositoriesEvent({ payload }, ctx as Ctx<PiRoamPrincipal>);
				} else if (event !== "ping") {
					void runtime.value.host
						.root(
							(root) => dispatchGithubTriggers(root, { event, delivery, payload, at: activity.at }),
							BACKGROUND_CONTEXT,
						)
						.catch(() => {});
				}
			}
			if (event === "ping") return jsonAnswer(200, { ok: true, event });
			return jsonAnswer(202, { ok: true, accepted: added });
		};

		self.contribute(Http, {
			// The manifest flow submits a hidden POST form to github.com. Pi Roam's baseline CSP sets
			// form-action 'self', which silently blocks it; allow only github.com so Connect reaches GitHub.
			csp: { "form-action": ["https://github.com"] },
			routes: {
				[`POST ${base}/start`]: { handler: start },
				[`POST ${base}/install`]: { handler: install },
				[`GET ${base}/callback`]: { public: true, handler: callback },
				[`GET ${base}/installed`]: { public: true, handler: installed },
				[`POST ${base}/webhook`]: { crossSite: true, handler: webhook },
			},
		});
	});
}
