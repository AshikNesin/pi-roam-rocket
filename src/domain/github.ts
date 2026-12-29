// GitHub App manifest, public-origin validation, webhook signature/activity helpers and installation-cache updates.
// Pure (no Pi Roam server code) so the same rules are unit-tested and shared by the server routes.

import { createHmac, timingSafeEqual } from "node:crypto";

/** The GitHub permissions Rocket's App asks for in its manifest: metadata is implicit. */
export const GITHUB_MANIFEST_PERMISSIONS = {
	contents: "read",
	issues: "write",
	pull_requests: "write",
} as const;

/** The events Rocket's App subscribes to in its manifest; installation events arrive for every App installation. */
export const GITHUB_MANIFEST_EVENTS = ["issues", "issue_comment", "pull_request", "pull_request_review"] as const;

/** A repository of an installation, as Rocket caches it. */
export type GithubRepository = {
	readonly name: string;
	readonly private: boolean;
	readonly about: string;
};

/** An installation of the connected App and the repositories it can reach. */
export type GithubInstallation = {
	readonly id: number;
	readonly account: string;
	readonly accountType: string;
	readonly createdAt: number;
	readonly repositories: GithubRepository[];
};

/** One webhook delivery's activity-log entry. */
export type GithubDelivery = {
	readonly delivery: string;
	readonly event: string;
	readonly repo: string;
	readonly action: string;
	readonly status: string;
	readonly note: string;
	readonly at: number;
};

/** The paths of GitHub App's callback, installed callback, webhook and owner start/install routes. */
export const GITHUB_PATHS = {
	start: "/x/rocket/github/start",
	install: "/x/rocket/github/install",
	callback: "/x/rocket/github/callback",
	installed: "/x/rocket/github/installed",
	webhook: "/x/rocket/github/webhook",
} as const;

/** How long a manifest/installation flow lives: 10 minutes. */
export const GITHUB_FLOW_MS = 10 * 60_000;

/** The cookie holding a flow's binding, scoped to the GitHub routes. */
export const GITHUB_FLOW_COOKIE = "rocket_github_flow";

/** A random App name: Rocket- plus 8 hex characters (from 4 random bytes). */
export function appName(randomHex: string): string {
	return `Rocket-${randomHex.slice(0, 8)}`;
}

/** The manifest GitHub creates for this origin; `url` is the App's homepage and the rest point at Rocket's routes. */
export function manifestFor(origin: string, name: string) {
	const { callback, installed, webhook } = urlsOf(origin);
	return {
		name,
		url: origin,
		description: "Rocket connects GitHub repositories to this Pi.",
		hook_attributes: { url: webhook, active: true },
		redirect_url: callback,
		setup_url: installed,
		public: false,
		default_permissions: { ...GITHUB_MANIFEST_PERMISSIONS },
		default_events: [...GITHUB_MANIFEST_EVENTS],
	};
}

/** The callback, installed and webhook URLs for `origin`. */
export function urlsOf(origin: string): { callback: string; installed: string; webhook: string } {
	return {
		callback: `${origin}${GITHUB_PATHS.callback}`,
		installed: `${origin}${GITHUB_PATHS.installed}`,
		webhook: `${origin}${GITHUB_PATHS.webhook}`,
	};
}

/** A GitHub App install link for `slug` at `webBase`, carrying `state` when given. */
export function installUrlOf(webBase: string, slug: string, state: string): string {
	const base = `${webBase.replace(/\/+$/, "")}/apps/${encodeURIComponent(slug)}/installations/new`;
	return state === "" ? base : `${base}?state=${encodeURIComponent(state)}`;
}

/** The GitHub manifest creation page for `state`. */
export function manifestPageOf(webBase: string, state: string): string {
	return `${webBase.replace(/\/+$/, "")}/settings/apps/new?state=${encodeURIComponent(state)}`;
}

/** Whether `hostname` names this device's loopback interface. */
function loopbackHost(hostname: string): boolean {
	const host = hostname.toLowerCase();
	return host === "localhost" || host === "[::1]" || host === "::1" || host.startsWith("127.");
}

/** A normalised http(s) origin, or `undefined` when `raw` is not one. */
export function originOf(raw: string): string | undefined {
	if (!URL.canParse(raw)) return undefined;
	const url = new URL(raw);
	if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
	if (url.username !== "" || url.password !== "") return undefined;
	if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return undefined;
	return url.origin;
}

/** What validates a candidate origin for GitHub's callbacks and webhook. */
export type OriginRules = {
	/** Host names (with optional port) this Pi's HTTP server admits besides loopback (the Http router's hosts). */
	readonly hosts: ReadonlySet<string>;
	/** The Pi's public host origins (PublicAddresses' host addresses). */
	readonly hostedOrigins: readonly string[];
	/** An explicit override for tests: when set, only this origin is usable. */
	readonly override?: string | undefined;
	/** Whether loopback is allowed here (dev/tests only). */
	readonly allowLoopback: boolean;
};

/** The result of checking a candidate public origin, with the exact URLs GitHub will call. */
export type OriginCheck = {
	readonly origin: string;
	readonly usable: boolean;
	readonly reason: string;
	readonly callbackUrl: string;
	readonly setupUrl: string;
	readonly webhookUrl: string;
};

/**
 * Checks that `raw` is an origin GitHub can reach for this Pi: the configured test override; else an HTTPS host this
 * Pi answers on (public address or an allowed public host); else loopback in dev/tests only.
 */
export function checkGithubOrigin(raw: string, rules: OriginRules): OriginCheck {
	const normalized = originOf(raw);
	if (normalized === undefined) {
		return {
			origin: raw,
			usable: false,
			reason: "Not an http(s) origin.",
			callbackUrl: "",
			setupUrl: "",
			webhookUrl: "",
		};
	}
	const url = new URL(normalized);
	const { callback, installed, webhook } = urlsOf(normalized);
	const answer = (usable: boolean, reason: string): OriginCheck => ({
		origin: normalized,
		usable,
		reason,
		callbackUrl: callback,
		setupUrl: installed,
		webhookUrl: webhook,
	});
	const override = rules.override?.trim() ?? "";
	if (override !== "") {
		const wanted = originOf(override);
		if (wanted === normalized) return answer(true, "");
		return answer(false, `Use ${wanted ?? override} to connect GitHub on this Pi.`);
	}
	const hosted = rules.hostedOrigins.find((origin) => originOf(origin) === normalized);
	const allowedHost = rules.hosts.has(url.host) || hosted !== undefined;
	if (allowedHost) {
		if (url.protocol === "https:") return answer(true, "");
		return answer(false, "GitHub needs this Pi's public HTTPS address.");
	}
	if (loopbackHost(url.hostname)) {
		if (rules.allowLoopback) return answer(true, "");
		const address = rules.hostedOrigins[0];
		return answer(
			false,
			address === undefined
				? "Open Rocket at this Pi's public HTTPS address to connect GitHub. This address only reaches this device."
				: `Open Rocket at ${address} to connect GitHub. This address only reaches this device.`,
		);
	}
	const address = rules.hostedOrigins[0];
	return answer(
		false,
		address === undefined
			? `This Pi is not reachable at ${normalized} from GitHub. Set up this Pi's public HTTPS address first.`
			: `This Pi is not reachable at ${normalized} from GitHub. Open Rocket at ${address} instead.`,
	);
}

/** Whether a webhook's `X-Hub-Signature-256` header matches `body` under `secret`. */
export function verifyWebhookSignature(secret: string, body: Uint8Array, header: string | null): boolean {
	if (header === null) return false;
	const match = /^sha256=([0-9a-fA-F]{64})$/.exec(header.trim());
	if (match === null) return false;
	const given = Buffer.from(match[1]!, "hex");
	const expected = createHmac("sha256", secret).update(body).digest();
	return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The signature header value for `body` under `secret` (used by tests and helpers). */
export function webhookSignature(secret: string, body: Uint8Array | string): string {
	return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

type UnknownRecord = Record<string, unknown>;

function recordOf(value: unknown): UnknownRecord | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as UnknownRecord) : undefined;
}

function stringOf(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function numberFrom(value: unknown): number | undefined {
	const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
	return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** Parses a GitHub installation id (number or numeric string); `undefined` when not a positive integer. */
export function installationIdOf(value: unknown): number | undefined {
	return numberFrom(value);
}

/** One repository row as GitHub's API or a webhook payload gives it. */
function repositoryOf(row: unknown): GithubRepository | undefined {
	const value = recordOf(row);
	if (value === undefined) return undefined;
	const name = stringOf(value.full_name) || stringOf(value.name);
	if (name === "") return undefined;
	return {
		name,
		private: value.private === true,
		about: stringOf(value.description).slice(0, 200),
	};
}

/** Repository rows from a GitHub repository list, dropping malformed ones. */
export function repositoriesOf(rows: unknown): GithubRepository[] {
	if (!Array.isArray(rows)) return [];
	const seen = new Set<string>();
	const out: GithubRepository[] = [];
	for (const row of rows) {
		const repository = repositoryOf(row);
		if (repository === undefined || seen.has(repository.name)) continue;
		seen.add(repository.name);
		out.push(repository);
	}
	return out;
}

/** Installation rows from `GET /app/installations`, without their repositories yet. */
export function installationsFromApi(rows: unknown): GithubInstallation[] {
	if (!Array.isArray(rows)) return [];
	const out: GithubInstallation[] = [];
	for (const row of rows) {
		const value = recordOf(row);
		if (value === undefined) continue;
		const id = numberFrom(value.id);
		if (id === undefined) continue;
		const account = recordOf(value.account);
		const created = Date.parse(stringOf(value.created_at));
		out.push({
			id,
			account: stringOf(account?.login),
			accountType: stringOf(account?.type),
			createdAt: Number.isFinite(created) ? created : 0,
			repositories: [],
		});
	}
	return out;
}

/** The activity entry for an accepted webhook delivery. */
export function activityForEvent(event: string, delivery: string, payload: unknown, at: number): GithubDelivery {
	const body = recordOf(payload) ?? {};
	const repo = stringOf(recordOf(body.repository)?.full_name);
	const action = stringOf(body.action);
	const installation = recordOf(body.installation);
	const account = stringOf(recordOf(installation?.account)?.login);
	if (event === "ping") {
		return { delivery, event, repo, action, status: "ok", note: "Webhook connected.", at };
	}
	if (event === "installation") {
		const verb = action === "" ? "updated" : action;
		return {
			delivery,
			event,
			repo,
			action,
			status: "ok",
			note: `Installation ${verb}${account === "" ? "" : ` for ${account}`}.`,
			at,
		};
	}
	if (event === "installation_repositories") {
		const added = Array.isArray(body.repositories_added) ? body.repositories_added.length : 0;
		const removed = Array.isArray(body.repositories_removed) ? body.repositories_removed.length : 0;
		return {
			delivery,
			event,
			repo,
			action,
			status: "ok",
			note: `Repositories ${action === "" ? "updated" : action}: ${added} added, ${removed} removed.`,
			at,
		};
	}
	return {
		delivery,
		event,
		repo,
		action,
		status: "ignored",
		note: `Ignored ${event} event (not handled yet).`,
		at,
	};
}

function upsertInstallation(
	installations: readonly GithubInstallation[],
	next: GithubInstallation,
): GithubInstallation[] {
	const found = installations.some((one) => one.id === next.id);
	return found ? installations.map((one) => (one.id === next.id ? next : one)) : [...installations, next];
}

function installationFromPayload(
	payload: UnknownRecord,
	existing: GithubInstallation | undefined,
): GithubInstallation | undefined {
	const installation = recordOf(payload.installation);
	const id = numberFrom(installation?.id);
	if (id === undefined) return undefined;
	const account = recordOf(installation?.account);
	const created = Date.parse(stringOf(installation?.created_at));
	return {
		id,
		account: stringOf(account?.login) || existing?.account || "",
		accountType: stringOf(account?.type) || existing?.accountType || "",
		createdAt: Number.isFinite(created) ? created : (existing?.createdAt ?? 0),
		repositories: existing?.repositories ?? [],
	};
}

/** Applies an `installation` webhook to the cached installations. */
export function applyInstallationEvent(
	installations: readonly GithubInstallation[],
	payload: unknown,
): GithubInstallation[] {
	const body = recordOf(payload);
	if (body === undefined) return [...installations];
	const action = stringOf(body.action);
	const installation = recordOf(body.installation);
	const id = numberFrom(installation?.id);
	if (id === undefined) return [...installations];
	if (action === "deleted" || action === "removed") return installations.filter((one) => one.id !== id);
	const existing = installations.find((one) => one.id === id);
	const next = installationFromPayload(body, existing);
	if (next === undefined) return [...installations];
	const repositories = Array.isArray(body.repositories) ? repositoriesOf(body.repositories) : next.repositories;
	return upsertInstallation(installations, { ...next, repositories });
}

/** Applies an `installation_repositories` webhook to the cached installations. */
export function applyInstallationRepositoriesEvent(
	installations: readonly GithubInstallation[],
	payload: unknown,
): GithubInstallation[] {
	const body = recordOf(payload);
	if (body === undefined) return [...installations];
	const installation = recordOf(body.installation);
	const id = numberFrom(installation?.id);
	if (id === undefined) return [...installations];
	const existing = installations.find((one) => one.id === id);
	const base = installationFromPayload(body, existing) ?? {
		id,
		account: "",
		accountType: "",
		createdAt: 0,
		repositories: [],
	};
	const added = repositoriesOf(body.repositories_added);
	const removed = new Set(repositoriesOf(body.repositories_removed).map((one) => one.name));
	const kept = base.repositories.filter((one) => !removed.has(one.name));
	const names = new Set(kept.map((one) => one.name));
	const repositories = [...kept];
	for (const repository of added) {
		if (names.has(repository.name)) continue;
		names.add(repository.name);
		repositories.push(repository);
	}
	return upsertInstallation(installations, { ...base, repositories });
}

/** Bounded recent list: newest first, at most `max`, ignoring a duplicate delivery id. */
export function pushDelivery(
	deliveries: readonly GithubDelivery[],
	delivery: GithubDelivery,
	max: number,
): { readonly items: readonly GithubDelivery[]; readonly added: boolean } {
	if (delivery.delivery !== "" && deliveries.some((one) => one.delivery === delivery.delivery))
		return { items: deliveries, added: false };
	return { items: [delivery, ...deliveries].slice(0, max), added: true };
}
