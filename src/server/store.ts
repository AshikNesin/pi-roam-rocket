// Pi-wide server store (`rocket.store` v5): automations and their scheduler clock, API keys, project instructions,
// and Pushover credentials. Stored table names and versions stay fixed across upgrades.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { rm } from "node:fs/promises";
import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	type Ctx,
	type FacetHost,
	invalid,
	json,
	method,
	nul,
	obj,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { ApiKey, Automation, Failure, Project, Scope, TaskKind } from "../contract.ts";
import { dueAutomations, nextRun } from "../domain/schedule.ts";
import { rocketPlugin } from "../plugin.ts";
import { folderOf } from "./evidence.ts";

/** Stored API key record: metadata visible to the owner plus SHA-256 of the raw token. */
const StoredKey = obj({ key: ApiKey, hash: str() });
type StoredKey = Static<typeof StoredKey>;

const AutomationsTable = rocketPlugin.table("automations", {
	version: 1,
	columns: { id: str(), data: json(Automation, { version: 1 }) },
	key: ["id"],
});
const KeysTable = rocketPlugin.table("keys", {
	version: 1,
	columns: { id: str(), data: json(StoredKey, { version: 1 }) },
	key: ["id"],
});
const ProjectsTable = rocketPlugin.table("projects", {
	version: 1,
	columns: { id: str(), data: json(Project, { version: 1 }) },
	key: ["id"],
});
const FailuresTable = rocketPlugin.table("automation-failures", {
	version: 1,
	columns: { id: str(), data: json(Failure, { version: 1 }) },
	key: ["id"],
});

/** Pushover credentials kept in the Pi's own database, never sent back to a page. */
const Pushover = obj({ user: str(), token: str(), origin: str() });
type Pushover = Static<typeof Pushover>;

const SettingsTable = rocketPlugin.table("settings", {
	version: 1,
	columns: { id: str(), data: json(Pushover, { version: 1 }) },
	key: ["id"],
});
const Sent = obj({ ok: bool(), message: str() });

/** API key verification result; `ok: false` for unknown or removed keys. */
const Verified = obj({ ok: bool(), id: str(), scope: Scope, workspace: str(), owner: str() });

export const RocketStore = rocketPlugin.local("store", {
	version: 5,
	params: {},
	members: {
		automations: arr(Automation),
		projects: arr(Project),
		putProject: method(Project, nul()),
		/** A repository's standing instructions, `""` for none. */
		instructions: method(obj({ repository: str() }), str()),
		failures: arr(Failure),
		keys: arr(ApiKey),
		putAutomation: method(Automation, nul()),
		dropAutomation: method(obj({ id: str() }), nul()),
		/** Runs an automation immediately and returns the created task id. */
		run: method(obj({ id: str() }), obj({ task: str() })),
		createKey: method(
			obj({ name: str(), scope: Scope, workspace: str(), owner: str() }),
			obj({ key: ApiKey, token: str() }),
		),
		dropKey: method(obj({ id: str() }), nul()),
		verify: method(obj({ token: str() }), Verified),
		pushover: bool(),
		setPushover: method(Pushover, nul()),
		removePushover: method(obj({}), nul()),
		/** Removes proof media kept for a deleted task. */
		forget: method(obj({ task: str() }), nul()),
		/** Sends a Pushover notification if configured; never throws. */
		push: method(obj({ title: str(), message: str() }), Sent),
	},
});

/** Resolves the Pi workspace alias `""` to its concrete workspace id. */
export async function placeOf(root: Ctx<PiRoamPrincipal>, workspace: string): Promise<WorkspaceId> {
	if (workspace !== PI_WORKSPACE) return workspace as WorkspaceId;
	return (await root.get(Things, {})).pi({}, root);
}

const TICK_MS = 20_000;
const PREFIX = "rocket";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest();
const NOBODY = sha("rocket: no such key");

/** Re-export for unit tests and scheduler callers. */
export const due = dueAutomations;

/** Generates a new automation id. */
export const newId = (): string => uuidv7();

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(RocketStore, (_params, self) => {
		const automationsTable = self.table(AutomationsTable);
		const keysTable = self.table(KeysTable);
		const failuresTable = self.table(FailuresTable);
		const settingsTable = self.table(SettingsTable);
		const projectsTable = self.table(ProjectsTable);

		const runtime = self.registry(ServerRuntime);
		const automations = self.writable<readonly Automation[]>([]);
		const failures = self.writable<readonly Failure[]>([]);
		const projects = self.writable<readonly Project[]>([]);
		const keys = self.writable<readonly StoredKey[]>([]);
		const pushover = self.writable<Pushover | null>(null);
		const running = new Set<string>();
		let clock: ReturnType<typeof setInterval> | undefined;

		const projectId = (repository: string) => repository.trim().toLowerCase();

		const push = async (title: string, message: string): Promise<Static<typeof Sent>> => {
			const to = pushover.value;
			if (to === null) return { ok: false, message: "Pushover is not set up." };
			try {
				const answered = await fetch(
					process.env.ROCKET_PUSHOVER_URL ?? "https://api.pushover.net/1/messages.json",
					{
						method: "POST",
						signal: AbortSignal.timeout(10_000),
						body: new URLSearchParams({
							token: to.token,
							user: to.user,
							title: title.slice(0, 250),
							message: (message.trim() === "" ? title : message).slice(0, 1000),
							...(to.origin !== "" ? { url: `${to.origin}/?app=rocket.app`, url_title: "Open Rocket" } : {}),
						}),
					},
				);
				if (answered.ok) return { ok: true, message: "Sent." };
				const said = (await answered.json().catch(() => ({}))) as { errors?: readonly string[] };
				return { ok: false, message: `Pushover refused it: ${said.errors?.join("; ") ?? answered.status}` };
			} catch (error) {
				return { ok: false, message: `Pushover could not be reached: ${String((error as Error).message)}` };
			}
		};

		const put = async (one: Automation, ctx: Context) => {
			await self.tx((tx) => tx.put(automationsTable, { id: one.id, data: one }), ctx);
			automations.set([...automations.value.filter((other) => other.id !== one.id), one]);
		};

		const noteRun = async (id: string, error: string | undefined, ctx: Context) => {
			if (error === undefined && !failures.value.some((one) => one.id === id)) return;
			const failed = error === undefined ? undefined : { id, error, at: Date.now() };
			await self.tx(
				(tx) =>
					failed === undefined ? tx.delete(failuresTable, { id }) : tx.put(failuresTable, { id, data: failed }),
				ctx,
			);
			failures.set([...failures.value.filter((one) => one.id !== id), ...(failed === undefined ? [] : [failed])]);
		};

		const run = async (one: Automation, ctx: Context): Promise<string> => {
			let task: string;
			try {
				task = await runtime.value.host.root(async (root) => {
					const made = await makeThing(
						await root.get(Things, {}),
						TaskKind,
						{
							workspace: await placeOf(root, one.workspace),
							name: one.goal.split("\n")[0]!,
							input: { goal: one.goal, repository: one.repository, model: one.model },
							by: { kind: "person", person: one.owner as PersonId },
						},
						root,
					);
					return made.thing as string;
				}, ctx);
			} catch (error) {
				const why = String((error as Error).message ?? error);
				await noteRun(one.id, why, ctx);
				void push(`An automation could not run: ${one.goal.split("\n")[0]!}`, why);
				throw error;
			}
			await noteRun(one.id, undefined, ctx);
			const now = automations.value.find((other) => other.id === one.id);
			if (now !== undefined) await put({ ...now, lastAt: Date.now(), lastTask: task, runs: now.runs + 1 }, ctx);
			return task;
		};

		const tick = async () => {
			const now = Date.now();
			for (const one of dueAutomations(automations.value, now)) {
				if (running.has(one.id)) continue;
				running.add(one.id);
				try {
					// Persist the next run before starting this one so a restart never fires it twice.
					await put({ ...one, nextAt: nextRun(one, now) }, BACKGROUND_CONTEXT);
					await run(one, BACKGROUND_CONTEXT);
				} catch (error) {
					console.error(`rocket: the automation "${one.goal.slice(0, 60)}" could not run:`, error);
				} finally {
					running.delete(one.id);
				}
			}
		};

		self.open(
			async (ctx) => {
				const [savedAutomations, savedKeys, savedFailures, savedSettings, savedProjects] = await self.tx(
					async (tx) =>
						[
							await tx.page(automationsTable, query(AutomationsTable), 500),
							await tx.page(keysTable, query(KeysTable), 500),
							await tx.page(failuresTable, query(FailuresTable), 500),
							await tx.page(settingsTable, query(SettingsTable), 5),
							await tx.page(projectsTable, query(ProjectsTable), 500),
						] as const,
					ctx,
				);
				failures.set(savedFailures.items.map((row) => row.data));
				projects.set(savedProjects.items.map((row) => row.data));
				pushover.set(savedSettings.items.find((row) => row.id === "pushover")?.data ?? null);
				automations.set(savedAutomations.items.map((row) => row.data));
				keys.set(savedKeys.items.map((row) => row.data));
				clock = setInterval(() => void tick(), TICK_MS);
				clock.unref?.();
			},
			() => clearInterval(clock),
		);

		return {
			automations: self.derive([automations], ([list]) => [...list].sort((a, b) => a.id.localeCompare(b.id))),
			failures: self.derive([failures], ([list]) => [...list]),
			keys: self.derive([keys], ([list]) => list.map((stored) => stored.key)),
			putAutomation: async (one, ctx) => {
				await put(one, ctx);
				return null;
			},
			dropAutomation: async ({ id }, ctx) => {
				await self.tx((tx) => tx.delete(automationsTable, { id }), ctx);
				automations.set(automations.value.filter((one) => one.id !== id));
				await noteRun(id, undefined, ctx);
				return null;
			},
			run: async ({ id }, ctx) => {
				const one = automations.value.find((other) => other.id === id);
				if (one === undefined) throw invalid("args", "rocket: no such automation");
				return { task: await run(one, ctx) };
			},
			createKey: async ({ name, scope, workspace, owner }, ctx) => {
				const id = randomBytes(6).toString("hex");
				const secret = randomBytes(32).toString("base64url");
				const token = `${PREFIX}_${id}_${secret}`;
				const key: ApiKey = {
					id,
					name: name.trim(),
					hint: `${PREFIX}_${id}_…${secret.slice(-4)}`,
					scope,
					workspace,
					owner,
					createdAt: Date.now(),
					lastUsedAt: 0,
					uses: 0,
				};
				const stored = { key, hash: sha(token).toString("hex") };
				await self.tx((tx) => tx.put(keysTable, { id, data: stored }), ctx);
				keys.set([...keys.value, stored]);
				return { key, token };
			},
			dropKey: async ({ id }, ctx) => {
				await self.tx((tx) => tx.delete(keysTable, { id }), ctx);
				keys.set(keys.value.filter((stored) => stored.key.id !== id));
				return null;
			},
			projects: self.derive([projects], ([list]) => [...list]),
			putProject: async (given, ctx) => {
				const id = projectId(given.repository);
				const data = { repository: given.repository.trim(), instructions: given.instructions.trim() };
				const others = projects.value.filter((one) => projectId(one.repository) !== id);
				if (data.instructions === "") await self.tx((tx) => tx.delete(projectsTable, { id }), ctx);
				else await self.tx((tx) => tx.put(projectsTable, { id, data }), ctx);
				projects.set(data.instructions === "" ? others : [...others, data]);
				return null;
			},
			instructions: async ({ repository }) =>
				projects.value.find((one) => projectId(one.repository) === projectId(repository))?.instructions ?? "",
			pushover: self.derive([pushover], ([now]) => now !== null),
			setPushover: async (given, ctx) => {
				const data = {
					user: given.user.trim(),
					token: given.token.trim(),
					origin: given.origin.replace(/\/+$/, ""),
				};
				await self.tx((tx) => tx.put(settingsTable, { id: "pushover", data }), ctx);
				pushover.set(data);
				return null;
			},
			removePushover: async (_args, ctx) => {
				await self.tx((tx) => tx.delete(settingsTable, { id: "pushover" }), ctx);
				pushover.set(null);
				return null;
			},
			forget: async ({ task }) => {
				await rm(folderOf(runtime.value.dataDir, task), { recursive: true, force: true });
				return null;
			},
			push: ({ title, message }) => push(title, message),
			verify: async ({ token }, ctx) => {
				const id = /^rocket_([a-f0-9]{12})_[A-Za-z0-9_-]{20,}$/.exec(token)?.[1];
				const found = keys.value.find((stored) => stored.key.id === id);
				// Always compare equal-length digests to avoid timing leaks on unknown key ids.
				const same = timingSafeEqual(found === undefined ? NOBODY : Buffer.from(found.hash, "hex"), sha(token));
				if (found === undefined || !same) return { ok: false, id: "", scope: "read", workspace: "", owner: "" };
				const used = { ...found, key: { ...found.key, lastUsedAt: Date.now(), uses: found.key.uses + 1 } };
				keys.set(keys.value.map((stored) => (stored === found ? used : stored)));
				// Persist usage count at most once per minute per key.
				if (used.key.lastUsedAt - found.key.lastUsedAt > 60_000)
					await self.tx((tx) => tx.put(keysTable, { id: used.key.id, data: used }), ctx);
				const { scope, workspace, owner } = found.key;
				return { ok: true, id: found.key.id, scope, workspace, owner };
			},
		};
	});
}
