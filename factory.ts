// What Rocket keeps for the whole Pi, outside any one task: the automations and their clock, and the API's keys. One
// store on the server, so there is one clock however many pages are open.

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
import { ApiKey, Automation, Failure, Project, Scope, TaskKind } from "./contract.ts";
import { folderOf } from "./evidence.ts";
import { rocketPlugin } from "./plugin.ts";
import { nextRun } from "./schedule.ts";

/** A key as stored: what the owner sees, and the SHA-256 of the key itself. */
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

/** Pushover's keys and the address notifications link to. Kept in the Pi's own database, never sent to a page. */
const Pushover = obj({ user: str(), token: str(), origin: str() });
type Pushover = Static<typeof Pushover>;
const SettingsTable = rocketPlugin.table("settings", {
	version: 1,
	columns: { id: str(), data: json(Pushover, { version: 1 }) },
	key: ["id"],
});
const Sent = obj({ ok: bool(), message: str() });

/** Who a key speaks for; `ok: false` for a key that is unknown or removed. */
const Verified = obj({ ok: bool(), id: str(), scope: Scope, workspace: str(), owner: str() });

export const RocketStore = rocketPlugin.local("store", {
	version: 5,
	params: {},
	members: {
		automations: arr(Automation),
		projects: arr(Project),
		putProject: method(Project, nul()),
		/** A repository's standing instructions, "" for none. */
		instructions: method(obj({ repository: str() }), str()),
		failures: arr(Failure),
		keys: arr(ApiKey),
		putAutomation: method(Automation, nul()),
		dropAutomation: method(obj({ id: str() }), nul()),
		/** Makes the automation's task now. */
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
		/** Removes the pictures and recordings kept for a task that is gone. */
		forget: method(obj({ task: str() }), nul()),
		/** Sends a Pushover notification, if Pushover is set up; never throws. */
		push: method(obj({ title: str(), message: str() }), Sent),
	},
});

/** A place as the server names it: a page calls the Pi's own place by one name on every Pi. */
export async function placeOf(root: Ctx<PiRoamPrincipal>, workspace: string): Promise<WorkspaceId> {
	if (workspace !== PI_WORKSPACE) return workspace as WorkspaceId;
	return (await root.get(Things, {})).pi({}, root);
}

/** How often the clock looks for automations that are due. */
const TICK_MS = 20_000;
const PREFIX = "rocket";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest();
const NOBODY = sha("rocket: no such key");

/** The automations of `list` that are due at `now`. */
export function due(list: readonly Automation[], now: number): readonly Automation[] {
	return list.filter((one) => one.enabled && one.nextAt > 0 && one.nextAt <= now);
}

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(RocketStore, (_params, self) => {
		const automationsTable = self.table(AutomationsTable);
		const keysTable = self.table(KeysTable);
		const failuresTable = self.table(FailuresTable);
		const failures = self.writable<readonly Failure[]>([]);
		const settingsTable = self.table(SettingsTable);
		const pushover = self.writable<Pushover | null>(null);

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
		const runtime = self.registry(ServerRuntime);
		const automations = self.writable<readonly Automation[]>([]);
		const projectsTable = self.table(ProjectsTable);
		const projects = self.writable<readonly Project[]>([]);
		// A repository's name is one whatever its case, as GitHub has it.
		const projectId = (repository: string) => repository.trim().toLowerCase();
		const keys = self.writable<readonly StoredKey[]>([]);
		const running = new Set<string>();
		let clock: ReturnType<typeof setInterval> | undefined;

		const put = async (one: Automation, ctx: Context) => {
			await self.tx((tx) => tx.put(automationsTable, { id: one.id, data: one }), ctx);
			automations.set([...automations.value.filter((other) => other.id !== one.id), one]);
		};

		/** Notes that `id`'s run failed (`error`), or that it ran (no error). */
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

		/** Makes `one`'s task for its owner, and notes the run. A run that can't start is noted and told to the caller. */
		const run = async (one: Automation, ctx: Context): Promise<string> => {
			let task: string;
			try {
				task = await runtime.value.host.root(async (root) => {
					const made = await makeThing(
						await root.get(Things, {}),
						TaskKind,
						{
							workspace: await placeOf(root, one.workspace),
							name: one.goal.split("\n")[0]!.slice(0, 80),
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
				void push(`An automation could not run: ${one.goal.split("\n")[0]!.slice(0, 80)}`, why);
				throw error;
			}
			await noteRun(one.id, undefined, ctx);
			const now = automations.value.find((other) => other.id === one.id);
			if (now !== undefined) await put({ ...now, lastAt: Date.now(), lastTask: task, runs: now.runs + 1 }, ctx);
			return task;
		};

		const tick = async () => {
			const now = Date.now();
			for (const one of due(automations.value, now)) {
				if (running.has(one.id)) continue;
				running.add(one.id);
				try {
					// The next run is written before this one starts: a restart never runs it twice.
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
				// Always one comparison, of equal length, whether or not the key is known.
				const same = timingSafeEqual(found === undefined ? NOBODY : Buffer.from(found.hash, "hex"), sha(token));
				if (found === undefined || !same) return { ok: false, id: "", scope: "read", workspace: "", owner: "" };
				const used = { ...found, key: { ...found.key, lastUsedAt: Date.now(), uses: found.key.uses + 1 } };
				keys.set(keys.value.map((stored) => (stored === found ? used : stored)));
				// The count is kept in memory and written with the key at most once a minute.
				if (used.key.lastUsedAt - found.key.lastUsedAt > 60_000)
					await self.tx((tx) => tx.put(keysTable, { id: used.key.id, data: used }), ctx);
				const { scope, workspace, owner } = found.key;
				return { ok: true, id: found.key.id, scope, workspace, owner };
			},
		};
	});
}

/** A new automation's id. */
export const newId = () => uuidv7();
