// Server-side session and task helpers: creating sessions, sending/stopping turns, reading task snapshots, and
// mapping a session back to the task it builds or reviews using an attempt-scoped cache (no module-level leaks).

import {
	type Ctx,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type {
	Activity,
	Attention,
	Mode,
	Proof,
	ProofEntry,
	TaskChange,
	TaskFields,
	TaskId,
	Usage,
} from "../contract.ts";
import { TaskKind } from "../contract.ts";
import { rocketPlugin } from "../plugin.ts";

export type Root = Ctx<PiRoamPrincipal>;

export const EMPTY_TASK: TaskFields = {
	goal: "",
	repository: "",
	model: null,
	owner: "",
	session: "",
	reviewer: "",
	status: "working",
	round: 0,
	pr: "",
	note: "",
	startedAt: 0,
};
export const TASK_FIELDS = Object.keys(EMPTY_TASK) as (keyof TaskFields)[];
export const UNSPENT: Usage = { tokens: 0, micros: 0, endedAt: 0 };
export const USAGE_FIELDS = Object.keys(UNSPENT) as (keyof Usage)[];
export const MOVING: Attention = { waiting: false, said: "", waitingAt: 0 };
export const ATTENTION_FIELDS = Object.keys(MOVING) as (keyof Attention)[];
export const QUIET: Activity = { doing: "" };
export const BUILT: Mode = { quick: false };
export const UNPROVEN: Proof = { proof: [] };

export type TaskRef = { readonly workspace: WorkspaceId; readonly thing: string };

/**
 * Attempt-scoped cache mapping a Pi Roam session id to the Rocket task it works for (`null` for non-Rocket sessions).
 * Lives inside `defineFacet` rather than at module level so plugin reloads leave no stale closures behind.
 */
export class SessionTracker {
	readonly #works = new Map<SessionId, TaskRef | null>();

	forgetSession(session: SessionId): void {
		this.#works.delete(session);
	}

	forgetTask(task: string): void {
		for (const [session, ref] of this.#works) {
			if (ref?.thing === task) this.#works.delete(session);
		}
	}

	remember(session: SessionId, ref: TaskRef | null): void {
		if (this.#works.size > 5000) this.#works.clear();
		this.#works.set(session, ref);
	}

	async lookup(root: Root, session: SessionId): Promise<TaskRef | null> {
		let found = this.#works.get(session);
		if (found === undefined) {
			found = (await taskOf(root, session, "session")) ?? (await taskOf(root, session, "reviewer")) ?? null;
			this.remember(session, found);
		}
		return found;
	}
}

/** Sends `text` into `session` as Rocket, queued behind any running turn. */
export async function tell(root: Root, session: string, text: string): Promise<void> {
	const control = await root.get(SessionControl, { session: session as SessionId });
	try {
		await control.send(
			{
				text,
				author: { kind: "plugin", plugin: rocketPlugin.name, name: "Rocket" },
				requestId: `rocket:${uuidv7()}`,
				whenBusy: "followUp",
			},
			root,
		);
	} finally {
		control.release();
	}
}

/** Stops `session`'s running turn, if any. */
export async function halt(ctx: Root, session: string): Promise<void> {
	if (session === "") return;
	const control = await ctx.get(SessionControl, { session: session as SessionId });
	try {
		await control.stop({}, ctx);
	} finally {
		control.release();
	}
}

/**
 * Creates a session beside the task for `task.owner`, records its id via `note` before sending its first message so
 * immediate turn completion already maps back to the task.
 */
export async function startSession(
	root: Root,
	tracker: SessionTracker,
	workspace: WorkspaceId,
	task: TaskFields,
	name: string,
	prompt: string,
	note: (session: string) => Promise<unknown>,
): Promise<SessionId> {
	const made = await makeWorkspace(
		await root.get(Things, {}),
		SessionWorkspace,
		{
			workspace,
			name: name.slice(0, 90),
			input: { shared: false, ...(task.model !== null ? { model: task.model } : {}) },
			by: { kind: "person", person: task.owner as never },
		},
		root,
	);
	const session = sessionOf(made.workspace);
	tracker.forgetSession(session);
	await note(session);
	await tell(root, session, prompt);
	return session;
}

/** Runs `fn` with a task's current fields and server-level writers. */
export async function withTask<T>(
	root: Root,
	workspace: WorkspaceId,
	thing: string,
	fn: (
		task: TaskFields & Mode,
		set: (change: TaskChange) => Promise<null>,
		brief: () => Promise<string>,
		prove: (entry: Omit<ProofEntry, "at">) => Promise<null>,
	) => Promise<T>,
): Promise<T> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const read = withTicks(ref, "read");
		const ops = withTicks(ref, "ops");
		if (read === undefined || ops === undefined) throw invalid("args", "rocket: the task can't be opened");
		const task = Object.fromEntries(TASK_FIELDS.map((key) => [key, read[key].value])) as TaskFields;
		return await fn(
			{ ...task, quick: read.quick.value },
			(change) => ops.set(change, root),
			() => ops.brief({}, root),
			(entry) => ops.prove({ ...entry, at: Date.now() }, root),
		);
	} finally {
		ref.release();
	}
}

/** Finds the task in `session`'s parent workspace whose builder (`session`) or reviewer (`reviewer`) matches `session`. */
export async function taskOf(
	root: Root,
	session: SessionId,
	role: "session" | "reviewer",
): Promise<TaskRef | undefined> {
	let workspace: WorkspaceId | null;
	try {
		const place = await root.get(Workspace, { workspace: session as unknown as WorkspaceId });
		workspace = place.info.value.parent;
		place.release();
	} catch {
		return undefined;
	}
	if (workspace === null) return undefined;
	const list = await root.get(ThingsList, { workspace, kind: TaskKind.name, from: "" });
	try {
		const listed = await list.list.watch(root);
		try {
			for (const row of listed.value.rows) {
				const mine = await withTask(root, workspace, row.thing, async (task) => task[role] === session);
				if (mine) return { workspace, thing: row.thing };
			}
		} finally {
			await listed.stop();
		}
	} finally {
		list.release();
	}
	return undefined;
}

/** Task payload exposed by the HTTP and MCP APIs. */
export type Snapshot = Omit<TaskFields, "owner" | "model"> & Usage & Attention & Mode & Proof & { readonly id: string };

/** Reads a full task snapshot as the server. */
export async function snapshot(root: Root, workspace: WorkspaceId, thing: string): Promise<Snapshot> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const read = withTicks(ref, "read");
		if (read === undefined) throw invalid("args", "rocket: the task can't be opened");
		const {
			owner: _owner,
			model: _model,
			...task
		} = Object.fromEntries(
			[...TASK_FIELDS, ...USAGE_FIELDS, ...ATTENTION_FIELDS, "doing" as const].map((key) => [key, read[key].value]),
		) as TaskFields & Usage & Attention & Activity;
		return { id: thing, ...task, quick: read.quick.value, proof: read.proof.value };
	} finally {
		ref.release();
	}
}

/** Lists all task snapshots in `workspace`, newest first. */
export async function snapshots(root: Root, workspace: WorkspaceId): Promise<Snapshot[]> {
	const list = await root.get(ThingsList, { workspace, kind: TaskKind.name, from: "" });
	try {
		const listed = await list.list.watch(root);
		try {
			const tasks = await Promise.all(listed.value.rows.map((row) => snapshot(root, workspace, row.thing)));
			return tasks.sort((a, b) => b.startedAt - a.startedAt);
		} finally {
			await listed.stop();
		}
	} finally {
		list.release();
	}
}

/** Executes a person's `edit` action (`merge`, `stop`, or `reply`) on a task as the server. */
export async function actOnTask(
	root: Root,
	workspace: WorkspaceId,
	thing: string,
	what: "merge" | "stop" | "reply",
	args: { text?: string } = {},
): Promise<void> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const edit = withTicks(ref, "edit");
		if (edit === undefined) throw invalid("args", "rocket: the task can't be changed");
		if (what === "reply") await edit.reply({ text: args.text ?? "" }, root);
		else await edit[what]({}, root);
	} finally {
		ref.release();
	}
}
