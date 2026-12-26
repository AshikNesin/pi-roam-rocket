// Pi-wide server store (`rocket.store` v9): API keys, Pushover credentials, the project quick starts go to, and the
// owner's global instructions. (Version 6 also kept automations; a project's schedules are kept on the project now, and
// the rows version 6 stored are left where they are.) Stored table names and versions stay fixed across upgrades.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
	allow,
	arr,
	bool,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	json,
	method,
	nul,
	obj,
	opt,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { ApiKey, INSTRUCTIONS_MAX, RocketGlobal, Scope } from "../contract.ts";
import { rocketPlugin } from "../plugin.ts";

/** Stored API key record: metadata visible to the owner plus SHA-256 of the raw token. */
const StoredKey = obj({ key: ApiKey, hash: str() });
type StoredKey = Static<typeof StoredKey>;

const KeysTable = rocketPlugin.table("keys", {
	version: 1,
	columns: { id: str(), data: json(StoredKey, { version: 1 }) },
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
/** Where quick starts go when no project is named; one row, `quick`, until the first one makes the project. */
const Quick = obj({ space: str() });
const QuickTable = rocketPlugin.table("quick", {
	version: 1,
	columns: { id: str(), data: json(Quick, { version: 1 }) },
	key: ["id"],
});

/** The owner's global instructions, one row `global` in their own table. */
const GlobalInstructions = obj({ text: str() });
const GlobalInstructionsTable = rocketPlugin.table("global-instructions", {
	version: 1,
	columns: { id: str(), data: json(GlobalInstructions, { version: 1 }) },
	key: ["id"],
});

const Sent = obj({ ok: bool(), message: str() });

/** API key verification result; `ok: false` for unknown or removed keys. */
const Verified = obj({ ok: bool(), id: str(), scope: Scope, workspace: str(), owner: str() });

export const RocketStore = rocketPlugin.local("store", {
	version: 9,
	params: {},
	members: {
		keys: arr(ApiKey),
		createKey: method(
			obj({ name: str(), scope: Scope, workspace: str(), owner: str() }),
			obj({ key: ApiKey, token: str() }),
		),
		dropKey: method(obj({ id: str() }), nul()),
		verify: method(obj({ token: str() }), Verified),
		pushover: bool(),
		setPushover: method(Pushover, nul()),
		removePushover: method(obj({}), nul()),
		/** Sends a Pushover notification if configured; never throws. */
		push: method(obj({ title: str(), message: str() }), Sent),
		/** The place of the project quick starts go to ("" until one was made), or remembers `space` when given. */
		quick: method(obj({ space: opt(str()) }), Quick),
		/** The owner's standing instructions for every project's sessions; "" for none. */
		globalInstructions: str(),
		setGlobalInstructions: method(obj({ text: str({ max: INSTRUCTIONS_MAX }) }), nul()),
		clearGlobalInstructions: method(obj({}), nul()),
	},
});

/** Resolves the Pi workspace alias `""` to its concrete workspace id. */
export async function placeOf(root: Ctx<PiRoamPrincipal>, workspace: string): Promise<WorkspaceId> {
	if (workspace !== PI_WORKSPACE) return workspace as WorkspaceId;
	return (await root.get(Things, {})).pi({}, root);
}

const PREFIX = "rocket";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest();
const NOBODY = sha("rocket: no such key");

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(RocketStore, (_params, self) => {
		const keysTable = self.table(KeysTable);
		const settingsTable = self.table(SettingsTable);
		const quickTable = self.table(QuickTable);
		const instructionsTable = self.table(GlobalInstructionsTable);

		const keys = self.writable<readonly StoredKey[]>([]);
		const pushover = self.writable<Pushover | null>(null);
		const quick = self.writable<string>("");
		const instructions = self.writable<string>("");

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

		self.open(
			async (ctx) => {
				const [savedKeys, savedSettings, savedQuick, savedInstructions] = await self.tx(
					async (tx) =>
						[
							await tx.page(keysTable, query(KeysTable), 500),
							await tx.page(settingsTable, query(SettingsTable), 5),
							await tx.page(quickTable, query(QuickTable), 5),
							await tx.page(instructionsTable, query(GlobalInstructionsTable), 5),
						] as const,
					ctx,
				);
				pushover.set(savedSettings.items.find((row) => row.id === "pushover")?.data ?? null);
				keys.set(savedKeys.items.map((row) => row.data));
				quick.set(savedQuick.items.find((row) => row.id === "quick")?.data.space ?? "");
				instructions.set(savedInstructions.items.find((row) => row.id === "global")?.data.text ?? "");
			},
			() => {},
		);

		return {
			keys: self.derive([keys], ([list]) => list.map((stored) => stored.key)),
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
			push: ({ title, message }) => push(title, message),
			quick: async ({ space }, ctx) => {
				if (space !== undefined && space !== quick.value) {
					await self.tx((tx) => tx.put(quickTable, { id: "quick", data: { space } }), ctx);
					quick.set(space);
				}
				return { space: quick.value };
			},
			globalInstructions: self.derive([instructions], ([text]) => text),
			setGlobalInstructions: async ({ text }, ctx) => {
				const trimmed = text.trim();
				if (trimmed === "") {
					await self.tx((tx) => tx.delete(instructionsTable, { id: "global" }), ctx);
					instructions.set("");
					return null;
				}
				await self.tx((tx) => tx.put(instructionsTable, { id: "global", data: { text: trimmed } }), ctx);
				instructions.set(trimmed);
				return null;
			},
			clearGlobalInstructions: async (_args, ctx) => {
				await self.tx((tx) => tx.delete(instructionsTable, { id: "global" }), ctx);
				instructions.set("");
				return null;
			},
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

/** Serves `RocketGlobal` on `host`: what a session's worker reads of the Pi-wide store. */
export function serveGlobal(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		RocketGlobal,
		(_params, _principal, _admitted, self) => {
			const store = self.get(RocketStore, {});
			return { globalInstructions: store.globalInstructions };
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({}) : deny("rocket: a session's worker only")),
		},
	);
}
