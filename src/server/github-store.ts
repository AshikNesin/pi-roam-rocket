// Rocket's GitHub App server store: the app record (only opaque Secrets tokens), cached installations and recent
// webhook deliveries, plus short-lived manifest/installation flows. Every row is versioned; nothing secret is stored
// here, only the metadata and Secrets tokens.

import { timingSafeEqual } from "node:crypto";
import type { FacetHost } from "@earendil-works/pi-roam/v1";
import {
	arr,
	bool,
	type Ctx,
	int,
	json,
	method,
	nul,
	obj,
	oneOf,
	type PiRoamPrincipal,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { type GitHubAppInfo, GitHubDelivery, GitHubInstallation, GitHubStatus } from "../contract.ts";
import {
	applyInstallationEvent as applyInstallation,
	applyInstallationRepositoriesEvent as applyInstallationRepositories,
	type GithubDelivery,
	type GithubInstallation as Installation,
	pushDelivery,
} from "../domain/github.ts";
import { rocketPlugin } from "../plugin.ts";

/** How many recent webhook deliveries Rocket keeps for the activity log and dedupe. */
export const GITHUB_DELIVERIES_MAX = 100;

/** The stored connection of Rocket's GitHub App, including the opaque Secrets tokens (never exposed to pages). */
export const StoredGithubApp = obj({
	id: int({ min: 1 }),
	slug: str(),
	name: str(),
	htmlUrl: str(),
	origin: str(),
	callbackUrl: str(),
	setupUrl: str(),
	webhookUrl: str(),
	installUrl: str(),
	createdAt: int(),
	pemToken: str(),
	webhookSecretToken: str(),
});
/** A stored GitHub App record (see StoredGithubApp). */
export type StoredGithubApp = Static<typeof StoredGithubApp>;

const StoredInstallations = obj({ items: arr(GitHubInstallation), refreshedAt: int() });
const StoredDeliveries = obj({ items: arr(GitHubDelivery) });

/** A short-lived manifest or installation flow; its binding is kept only as a SHA-256 hash. */
export const GithubFlow = obj({
	state: str(),
	purpose: oneOf("manifest", "install"),
	origin: str(),
	manifestName: str(),
	appId: int(),
	bindingHash: str(),
	createdAt: int(),
	expiresAt: int(),
});
/** A short-lived GitHub flow (see GithubFlow). */
export type GithubFlow = Static<typeof GithubFlow>;

const AppTable = rocketPlugin.table("github-app", {
	version: 1,
	columns: { id: str(), data: json(StoredGithubApp, { version: 1 }) },
	key: ["id"],
});

const InstallationsTable = rocketPlugin.table("github-installations", {
	version: 1,
	columns: { id: str(), data: json(StoredInstallations, { version: 1 }) },
	key: ["id"],
});

const DeliveriesTable = rocketPlugin.table("github-deliveries", {
	version: 1,
	columns: { id: str(), data: json(StoredDeliveries, { version: 1 }) },
	key: ["id"],
});

/** The GitHub App server store (rocket.github-store): app record, installations, deliveries and flows. */
export const RocketGithubStore = rocketPlugin.local("github-store", {
	version: 2,
	params: {},
	members: {
		/** Safe view for the owner: metadata, installations and recent deliveries, never a secret or token. */
		github: GitHubStatus,
		/** Safe copy of the current state for server-side dispatch, never a secret or token. */
		snapshot: method(obj({}), GitHubStatus),
		/** Rewrites one recent delivery's status and note (the trigger dispatcher's outcome). */
		updateDelivery: method(obj({ delivery: str(), status: str(), note: str() }), nul()),
		/** The stored app with its Secrets tokens; server code only. */
		getApp: method(obj({}), union([StoredGithubApp, nul()])),
		putApp: method(StoredGithubApp, nul()),
		setInstallUrl: method(obj({ url: str() }), nul()),
		setInstallations: method(StoredInstallations, nul()),
		upsertInstallationId: method(obj({ id: int({ min: 1 }) }), nul()),
		applyInstallationEvent: method(obj({ payload: unknown() }), nul()),
		applyInstallationRepositoriesEvent: method(obj({ payload: unknown() }), nul()),
		/** Adds a delivery to the bounded activity log; answers whether it was new (false: duplicate id). */
		addDelivery: method(GitHubDelivery, bool()),
		clearAll: method(obj({}), nul()),
		addFlow: method(GithubFlow, nul()),
		/** Verifies a flow's state, binding hash and purpose, consumes it (one use), and returns it; null otherwise. */
		takeFlow: method(
			obj({ state: str(), bindingHash: str(), purpose: oneOf("manifest", "install") }),
			union([GithubFlow, nul()]),
		),
	},
});

const safeApp = (app: StoredGithubApp): GitHubAppInfo => ({
	id: app.id,
	slug: app.slug,
	name: app.name,
	htmlUrl: app.htmlUrl,
	origin: app.origin,
	callbackUrl: app.callbackUrl,
	setupUrl: app.setupUrl,
	webhookUrl: app.webhookUrl,
	installUrl: app.installUrl,
	createdAt: app.createdAt,
});

const FLOWS_MAX = 50;

/** Serves Rocket's GitHub App store on host. */
export function serveGithubStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(RocketGithubStore, (_params, self) => {
		const appTable = self.table(AppTable);
		const installationsTable = self.table(InstallationsTable);
		const deliveriesTable = self.table(DeliveriesTable);
		const app = self.writable<StoredGithubApp | null>(null);
		const installations = self.writable<readonly Installation[]>([]);
		const refreshedAt = self.writable<number>(0);
		const deliveries = self.writable<readonly GithubDelivery[]>([]);
		const flows = new Map<string, Static<typeof GithubFlow>>();

		const pruneFlows = (now: number) => {
			for (const [state, flow] of flows) if (flow.expiresAt <= now) flows.delete(state);
		};

		self.open(
			async (ctx) => {
				await self.tx(async (tx) => {
					const savedApp = await tx.get(appTable, { id: "app" });
					const savedInstallations = await tx.get(installationsTable, { id: "installations" });
					const savedDeliveries = await tx.get(deliveriesTable, { id: "deliveries" });
					app.set(savedApp?.data ?? null);
					installations.set(savedInstallations?.data.items ?? []);
					refreshedAt.set(savedInstallations?.data.refreshedAt ?? 0);
					deliveries.set(savedDeliveries?.data.items ?? []);
				}, ctx);
			},
			() => {},
		);

		const saveInstallations = async (next: readonly Installation[], at: number, ctx: Ctx<PiRoamPrincipal>) => {
			installations.set(next);
			refreshedAt.set(at);
			await self.tx(
				(tx) =>
					tx.put(installationsTable, {
						id: "installations",
						data: {
							items: next.map((installation) => ({
								...installation,
								repositories: installation.repositories.map((repository) => ({ ...repository })),
							})),
							refreshedAt: at,
						},
					}),
				ctx,
			);
		};

		const safeStatus = (): GitHubStatus => ({
			app: app.value === null ? null : safeApp(app.value),
			installations: installations.value.map((installation) => ({
				...installation,
				repositories: installation.repositories.map((repository) => ({ ...repository })),
			})),
			deliveries: deliveries.value.map((delivery) => ({ ...delivery })),
			refreshedAt: refreshedAt.value,
		});

		return {
			github: self.derive([app, installations, refreshedAt, deliveries], () => safeStatus()),
			snapshot: async () => safeStatus(),
			updateDelivery: async ({ delivery, status, note }, ctx) => {
				if (delivery === "") return null;
				const current = deliveries.value.find((one) => one.delivery === delivery);
				if (current === undefined) return null;
				if (current.status === status && current.note === note) return null;
				const next = deliveries.value.map((one) => (one.delivery === delivery ? { ...one, status, note } : one));
				deliveries.set(next);
				await self.tx(
					(tx) =>
						tx.put(deliveriesTable, {
							id: "deliveries",
							data: { items: next.map((one) => ({ ...one })) },
						}),
					ctx,
				);
				return null;
			},
			getApp: async () => app.value,
			putApp: async (record, ctx) => {
				await self.tx((tx) => tx.put(appTable, { id: "app", data: record }), ctx);
				app.set(record);
				return null;
			},
			setInstallUrl: async ({ url }, ctx) => {
				const current = app.value;
				if (current === null) return null;
				const next = { ...current, installUrl: url };
				await self.tx((tx) => tx.put(appTable, { id: "app", data: next }), ctx);
				app.set(next);
				return null;
			},
			setInstallations: async ({ items, refreshedAt: at }, ctx) => {
				await saveInstallations(items, at, ctx);
				return null;
			},
			upsertInstallationId: async ({ id }, ctx) => {
				const current = installations.value;
				if (current.some((one) => one.id === id)) return null;
				const next = [...current, { id, account: "", accountType: "", createdAt: Date.now(), repositories: [] }];
				await saveInstallations(next, refreshedAt.value, ctx);
				return null;
			},
			applyInstallationEvent: async ({ payload }, ctx) => {
				const next = applyInstallation(installations.value, payload);
				await saveInstallations(next, refreshedAt.value, ctx);
				return null;
			},
			applyInstallationRepositoriesEvent: async ({ payload }, ctx) => {
				const next = applyInstallationRepositories(installations.value, payload);
				await saveInstallations(next, refreshedAt.value, ctx);
				return null;
			},
			addDelivery: async (entry, ctx) => {
				const pushed = pushDelivery(deliveries.value, entry, GITHUB_DELIVERIES_MAX);
				if (!pushed.added) return false;
				deliveries.set(pushed.items);
				await self.tx(
					(tx) =>
						tx.put(deliveriesTable, {
							id: "deliveries",
							data: { items: pushed.items.map((delivery) => ({ ...delivery })) },
						}),
					ctx,
				);
				return true;
			},
			clearAll: async (_args, ctx) => {
				installations.set([]);
				refreshedAt.set(0);
				deliveries.set([]);
				app.set(null);
				flows.clear();
				await self.tx((tx) => {
					tx.delete(appTable, { id: "app" });
					tx.delete(installationsTable, { id: "installations" });
					tx.delete(deliveriesTable, { id: "deliveries" });
				}, ctx);
				return null;
			},
			addFlow: async (flow) => {
				const now = Date.now();
				pruneFlows(now);
				if (flows.size >= FLOWS_MAX) {
					const oldest = flows.keys().next().value;
					if (oldest !== undefined) flows.delete(oldest);
				}
				flows.set(flow.state, flow);
				return null;
			},
			takeFlow: async ({ state, bindingHash, purpose }) => {
				const now = Date.now();
				pruneFlows(now);
				const flow = flows.get(state);
				if (flow === undefined || flow.purpose !== purpose) return null;
				const given = Buffer.from(bindingHash, "hex");
				const kept = Buffer.from(flow.bindingHash, "hex");
				if (given.length !== kept.length || given.length === 0) return null;
				if (!timingSafeEqual(given, kept)) return null;
				flows.delete(state);
				return flow;
			},
		};
	});
}
