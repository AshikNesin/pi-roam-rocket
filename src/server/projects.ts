// Projects on the server: the place and its settings thing, the coordinator's session, threads and their sessions,
// and the remote through which a project's sessions act. A thread never writes to its coordinator itself: it reports
// here, and the server tells the coordinator once the thread's turn has ended.
//
//   person ──▶ coordinator ──start──▶ thread ──report, turn ends──▶ server ──tells──▶ coordinator ──▶ person
//                                                                   └── offers what to do next (suggestions)

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	allow,
	appendedPath,
	arr,
	BACKGROUND_CONTEXT,
	type Context,
	constant,
	deny,
	evolveTable,
	type FacetHost,
	type IdOf,
	int,
	invalid,
	json,
	obj,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	query,
	type SessionId,
	sessionOf,
	str,
	ThingsList,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	makeThing,
	makeWorkspace,
	placedFolder,
	ServerRuntime,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	machineScratch,
	reachMachine,
	scratchRootOf,
} from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { PullRead, ToolAnswer } from "../contract.ts";
import { hasVisualMedia, uiChangedFiles } from "../domain/pr-visual.ts";
import {
	mergedText,
	mergeSuggestions,
	NO_CHANGES,
	reportText,
	soundWorkflow,
	suggestionsFor,
	WORKFLOWS,
} from "../domain/project.ts";
import { repositoryOf } from "../domain/readable.ts";
import { dueAutomations, knownZone, nextRun, parseTime } from "../domain/schedule.ts";
import { type Counted, countedOf } from "../domain/stats.ts";
import { pushTriggerRun, TRIGGER_BRIEF_MAX, TRIGGER_REASON_MAX, TRIGGER_TITLE_MAX } from "../domain/triggers.ts";
import { plain } from "../domain/words.ts";
import { rocketPlugin } from "../plugin.ts";
import {
	NOTES_MAX,
	type Note,
	PATCH_MAX,
	ProjectFields,
	ProjectHow,
	type ProjectId,
	type ProjectInput,
	ProjectKind,
	ProjectMemory,
	ProjectReach,
	ProjectRemote,
	type ProjectSchedule,
	type ProjectScheduleInput,
	ProjectSpace,
	type ProjectSummary,
	ProjectTriggers,
	ReportEntry,
	RUNNING_MAX,
	SCHEDULES_MAX,
	SUGGESTIONS_MAX,
	THREAD_REVIEW_ROUNDS,
	ThreadFields,
	ThreadHow,
	type ThreadInput,
	ThreadKind,
	type ThreadProof,
	type ThreadRow,
	TRIGGER_RUNS_MAX,
	TRIGGERS_MAX,
	type Trigger,
	type TriggerInput,
	type TriggerRun,
} from "../project-contract.ts";
import { drawDiff } from "./draw-diff.ts";
import { mergePr, parsePr, prChecks, prDetails, prDiff, prView, sameCommit } from "./github.ts";
import { findingsText, reviewOpening, threadOpening } from "./project-prompts.ts";
import { Owed, ProjectThreads } from "./project-threads.ts";
import { halt, type Root } from "./sessions.ts";
import { RocketStore } from "./store.ts";

const EMPTY_PROJECT: ProjectFields = {
	icon: "box",
	color: "gray",
	instructions: "",
	repositories: [],
	coordinator: "",
	problem: "",
	coordinatorModel: null,
	threadModel: null,
	owner: "",
	createdAt: 0,
	activityAt: 0,
	suggestions: [],
};

const EMPTY_THREAD: ThreadFields = {
	title: "",
	brief: "",
	type: "work",
	repository: "",
	model: null,
	owner: "",
	session: "",
	status: "working",
	doing: "",
	report: "",
	changes: NO_CHANGES,
	pr: "",
	tokens: 0,
	micros: 0,
	startedAt: 0,
	updatedAt: 0,
};

const EMPTY_HOW: ProjectHow = { workflow: WORKFLOWS.direct, reviewerModel: null, autoMemory: true, reviewers: [] };
const EMPTY_MEMORY: ProjectMemory = { notes: [] };
const EMPTY_REACH: ProjectReach = { connections: { canSend: false, canReceive: false }, schedules: [] };
const EMPTY_TRIGGERS: ProjectTriggers = { triggers: [], triggerRuns: [] };
const EMPTY_THREAD_HOW: ThreadHow = {
	workflow: WORKFLOWS.direct,
	stage: "",
	reviewer: "",
	round: 0,
	merged: false,
	proof: [],
};
const ThreadExtra = obj({ repositories: arr(str()) });
const EMPTY_THREAD_EXTRA: { repositories: string[] } = { repositories: [] };

/** Everything a project's or a thread's thing holds, whichever of its values keeps it. */
type ProjectWhole = ProjectFields & ProjectHow & ProjectMemory & ProjectReach & ProjectTriggers;
type ThreadWhole = ThreadFields & ThreadHow & { repositories: string[] };
const PROJECT_KEYS = Object.keys({
	...EMPTY_PROJECT,
	...EMPTY_HOW,
	...EMPTY_MEMORY,
	...EMPTY_REACH,
	...EMPTY_TRIGGERS,
});
const THREAD_KEYS = Object.keys({ ...EMPTY_THREAD, ...EMPTY_THREAD_HOW, ...EMPTY_THREAD_EXTRA });

/** The most hand-overs a thread keeps, and the most reviewers a project knows by their session. */
const PROOFS_KEPT = 20;
const REVIEWERS_KEPT = 200;

const said = (change: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));

/** One live member per stored field. */
function members<T extends object>(
	fields: T,
	self: { derive: (from: never, map: never) => unknown },
	value: Watchable<T>,
): { [K in keyof T]: () => Watchable<T[K]> } {
	const derive = self.derive.bind(self) as unknown as (
		from: readonly [Watchable<T>],
		map: (now: [T]) => unknown,
	) => unknown;
	return Object.fromEntries(
		Object.keys(fields).map((key) => [key, () => derive([value], ([now]) => now[key as keyof T])]),
	) as never;
}

/** Repositories as `owner/name`, each once; refuses what names none. */
function repositoriesOf(given: readonly string[]): string[] {
	const seen = new Map<string, string>();
	for (const one of given) {
		const repository = repositoryOf(one);
		if (repository === undefined) throw invalid("args", `rocket: ${one} is no repository: name it as owner/name`);
		if (!seen.has(repository.toLowerCase())) seen.set(repository.toLowerCase(), repository);
	}
	return [...seen.values()];
}

const patchFile = (dataDir: string, thread: string) =>
	join(dataDir, "rocket-threads", `${thread.replace(/[^\w.-]/g, "_")}.patch`);

/**
 * Sends `text` into a session, queued behind a running turn: as Rocket, or as the person who wrote it. The same
 * `requestId` is placed once, however often it is sent.
 */
async function send(
	root: Root,
	session: string,
	text: string,
	how: {
		readonly from: { readonly person: PersonId; readonly name: string } | { readonly as: string };
		readonly entry?: { readonly kind: string; readonly data: unknown };
		readonly requestId?: string;
	},
): Promise<void> {
	const { from, entry, requestId } = how;
	const control = await root.get(SessionControl, { session: session as SessionId });
	try {
		await control.send(
			{
				text,
				author:
					"person" in from
						? { kind: "person", person: from.person, name: from.name }
						: { kind: "plugin", plugin: rocketPlugin.name, name: from.as },
				...(entry === undefined ? {} : { entry }),
				requestId: requestId ?? `rocket:${randomUUID()}`,
				whenBusy: "followUp",
			},
			root,
		);
	} finally {
		control.release();
	}
}

type Held<K extends typeof ProjectKind | typeof ThreadKind> = Awaited<ReturnType<typeof hold<K>>>;

/** Holds a project's or a thread's thing as the server, with its state read and its writes. */
async function hold<K extends typeof ProjectKind | typeof ThreadKind>(
	root: Root,
	Kind: K,
	workspace: WorkspaceId,
	thing: string,
) {
	const ref = await root.get(Kind.contract as typeof ProjectKind.contract, { workspace, thing: thing as ProjectId });
	const read = withTicks(ref, "read");
	const edit = withTicks(ref, "edit");
	const ops = withTicks(ref, "ops");
	if (read === undefined || edit === undefined || ops === undefined) {
		ref.release();
		throw invalid("args", "rocket: the project can't be opened");
	}
	type Fields = K extends typeof ProjectKind ? ProjectWhole : ThreadWhole;
	const keys = (Kind as unknown) === ThreadKind ? THREAD_KEYS : PROJECT_KEYS;
	return {
		fields: () =>
			Object.fromEntries(
				keys.map((key) => [key, (read as unknown as Record<string, Watchable<unknown>>)[key]!.value]),
			) as Fields,
		edit: edit as unknown as {
			reply(args: { text: string }, ctx: Root): Promise<null>;
			stop(args: object, ctx: Root): Promise<null>;
			resolve(args: object, ctx: Root): Promise<null>;
			merge(args: object, ctx: Root): Promise<null>;
		},
		ops: ops as unknown as {
			set(change: Partial<Fields>, ctx: Root): Promise<null>;
			spend(args: { tokens: number; micros: number; doing?: string }, ctx: Root): Promise<null>;
			track(
				args: K extends typeof ProjectKind
					? { note?: Note; reviewer?: string }
					: Partial<Pick<ThreadHow, "stage" | "reviewer" | "round" | "merged">> & { proof?: ThreadProof },
				ctx: Root,
			): Promise<null>;
			forget(args: { id: string }, ctx: Root): Promise<null>;
			putSchedule(args: ProjectScheduleInput, ctx: Root): Promise<{ id: string }>;
			dropSchedule(args: { id: string }, ctx: Root): Promise<null>;
			runSchedule(args: { id: string }, ctx: Root): Promise<{ thread: string }>;
			putTrigger(args: TriggerInput, ctx: Root): Promise<{ id: string }>;
			dropTrigger(args: { id: string }, ctx: Root): Promise<null>;
			recordTrigger(args: TriggerRun, ctx: Root): Promise<null>;
		},
		release: () => ref.release(),
	};
}

/** Lists every non-archived project below `place` with its settings. */
export async function listProjects(
	root: Root,
	place?: WorkspaceId,
): Promise<
	{
		readonly space: WorkspaceId;
		readonly project: string;
		readonly name: string;
		readonly fields: ProjectWhole;
	}[]
> {
	const parent = place ?? (await (await root.get(Things, {})).pi({}, root));
	const ws = await root.get(Workspace, { workspace: parent });
	let rows: readonly {
		readonly workspace: WorkspaceId;
		readonly name: string;
		readonly kind: string;
		readonly presence: { readonly kind: string };
	}[];
	try {
		const watched = await ws.children.watch(root);
		try {
			rows = watched.value.rows;
		} finally {
			await watched.stop();
		}
	} finally {
		ws.release();
	}
	const out: {
		readonly space: WorkspaceId;
		readonly project: string;
		readonly name: string;
		readonly fields: ProjectWhole;
	}[] = [];
	for (const row of rows) {
		if (row.kind !== ProjectSpace.name || row.presence.kind !== "present") continue;
		const project = (await thingsOf(root, row.workspace, ProjectKind.name))[0];
		if (project === undefined) continue;
		try {
			const fields = await within(root, ProjectKind, row.workspace, project, async (held) => held.fields());
			out.push({ space: row.workspace, project, name: row.name, fields });
		} catch {
			// Skip spaces that cannot be opened.
		}
	}
	return out.sort((a, b) => b.fields.activityAt - a.fields.activityAt);
}

/** Creates a project below `place` on behalf of `owner` (for HTTP API / MCP). */
export async function createProject(
	root: Root,
	place: WorkspaceId,
	name: string,
	input: ProjectInput,
	owner: PersonId,
): Promise<{ readonly space: WorkspaceId; readonly name: string; readonly fields: ProjectWhole }> {
	const trimmed = name.trim();
	if (trimmed === "") throw invalid("args", "rocket: give the project a name");
	const made = await makeWorkspace(
		await root.get(Things, {}),
		ProjectSpace,
		{ workspace: place, name: trimmed, input, by: { kind: "person", person: owner } },
		root,
	);
	const project = (await thingsOf(root, made.workspace, ProjectKind.name))[0];
	if (project === undefined) throw invalid("args", "rocket: project settings missing");
	const fields = await within(root, ProjectKind, made.workspace, project, async (held) => held.fields());
	return { space: made.workspace, name: trimmed, fields };
}

/** The project's settings thing in `space`; undefined when there is no such project, or no such place. */
async function projectThingOf(root: Root, space: WorkspaceId): Promise<string | undefined> {
	try {
		return (await thingsOf(root, space, ProjectKind.name))[0];
	} catch {
		return undefined;
	}
}

/** Sends a message to a project's coordinator as `owner` (for HTTP API / MCP). */
export async function messageProjectCoordinator(
	root: Root,
	space: WorkspaceId,
	text: string,
	owner: PersonId,
): Promise<{ readonly ok: true; readonly space: WorkspaceId }> {
	const project = await projectThingOf(root, space);
	if (project === undefined) throw invalid("args", `rocket: no such project ${space}`);
	await within(root, ProjectKind, space, project, async (held) => {
		const { coordinator } = held.fields();
		if (coordinator === "") throw invalid("args", "rocket: the coordinator is still being set up");
		await send(root, coordinator, text.trim(), { from: { person: owner, name: "API" } });
		await held.ops.set({ suggestions: [], activityAt: Date.now() }, root);
	});
	return { ok: true, space };
}

/** Lists threads in a project (for HTTP API / MCP). */
export async function listProjectThreads(root: Root, space: WorkspaceId): Promise<ThreadRow[]> {
	const project = await projectThingOf(root, space);
	if (project === undefined) throw invalid("args", `rocket: no such project ${space}`);
	return threadsOf(root, space);
}

/** Starts a thread in a project as `owner` (for HTTP API / MCP). */
export async function startProjectThread(
	root: Root,
	space: WorkspaceId,
	input: ThreadInput,
	owner: PersonId,
): Promise<ThreadRow> {
	const project = await projectThingOf(root, space);
	if (project === undefined) throw invalid("args", `rocket: no such project ${space}`);
	const made = await makeThing(
		await root.get(Things, {}),
		ThreadKind,
		{ workspace: space, name: input.title.trim(), input, by: { kind: "person", person: owner } },
		root,
	);
	return within(root, ThreadKind, space, made.thing as string, async (held) =>
		rowOf(made.thing as string, held.fields()),
	);
}

/** What one matching project trigger did, for the webhook dispatcher's delivery note. */
export type TriggeredRunResult = {
	readonly outcome: TriggerRun["outcome"];
	readonly thread: string;
	readonly reason: string;
	/** True when this trigger already ran for the delivery; nothing was recorded again. */
	readonly duplicate?: boolean;
};

/**
 * Runs one matched project trigger: starts a thread (respecting the working-thread cap) or tells the coordinator,
 * then records the outcome in the project's bounded trigger run log. Never throws.
 */
export async function runProjectTrigger(
	root: Root,
	space: WorkspaceId,
	request: {
		readonly trigger: Trigger;
		readonly title: string;
		readonly brief: string;
		readonly repository: string;
		readonly event: string;
		readonly action: string;
		readonly repo: string;
		readonly delivery: string;
		readonly at: number;
	},
): Promise<TriggeredRunResult> {
	const project = await projectThingOf(root, space);
	if (project === undefined) return { outcome: "error", thread: "", reason: "The project was not found." };
	let fields: ProjectWhole;
	try {
		fields = await within(root, ProjectKind, space, project, async (held) => held.fields());
	} catch (error) {
		return { outcome: "error", thread: "", reason: String((error as Error).message).slice(0, TRIGGER_REASON_MAX) };
	}
	if (
		request.delivery !== "" &&
		fields.triggerRuns.some((one) => one.delivery === request.delivery && one.trigger === request.trigger.id)
	)
		return { outcome: "skipped", thread: "", reason: "Already ran for this delivery.", duplicate: true };

	let outcome: TriggerRun["outcome"] = "skipped";
	let thread = "";
	let reason = "";
	const brief = request.brief.trim();
	const title = request.title.trim().slice(0, TRIGGER_TITLE_MAX) || "GitHub trigger";
	if (brief === "") {
		outcome = "skipped";
		reason = "The template rendered empty.";
	} else if (request.trigger.do === "tell-coordinator") {
		const owner = fields.owner as PersonId;
		if (fields.coordinator === "") {
			outcome = "skipped";
			reason = "The coordinator is still being set up.";
		} else if (owner === "") {
			outcome = "error";
			reason = "The project has no owner.";
		} else {
			try {
				await messageProjectCoordinator(root, space, brief, owner);
				outcome = "told";
			} catch (error) {
				outcome = "error";
				reason = String((error as Error).message)
					.replace(/^rocket: /, "")
					.slice(0, TRIGGER_REASON_MAX);
			}
		}
	} else {
		try {
			const working = (await threadsOf(root, space)).filter((one) => one.status === "working").length;
			if (working >= RUNNING_MAX) {
				outcome = "skipped";
				reason = `${working} threads are working already.`;
			} else {
				const owner = fields.owner as PersonId;
				if (owner === "") {
					outcome = "error";
					reason = "The project has no owner.";
				} else {
					const made = await makeThing(
						await root.get(Things, {}),
						ThreadKind,
						{
							workspace: space,
							name: title,
							input: {
								title,
								brief: brief.slice(0, TRIGGER_BRIEF_MAX),
								type: request.trigger.type === "research" ? "research" : "work",
								repository: request.repository,
								...(request.trigger.workflow === "" ? {} : { workflow: request.trigger.workflow }),
							},
							by: { kind: "person", person: owner },
						},
						root,
					);
					thread = made.thing as string;
					outcome = "started";
				}
			}
		} catch (error) {
			outcome = "error";
			reason = String((error as Error).message)
				.replace(/^rocket: /, "")
				.slice(0, TRIGGER_REASON_MAX);
		}
	}
	const run: TriggerRun = {
		trigger: request.trigger.id,
		name: request.trigger.name.slice(0, 120),
		event: request.event.slice(0, 64),
		action: request.action.slice(0, 64),
		delivery: request.delivery.slice(0, 128),
		repo: request.repo.slice(0, 300),
		outcome,
		thread: thread.slice(0, 128),
		reason: reason.slice(0, TRIGGER_REASON_MAX),
		at: request.at,
	};
	try {
		await within(root, ProjectKind, space, project, async (held) => {
			await held.ops.recordTrigger(run, root);
			if (outcome === "started") await held.ops.set({ activityAt: request.at }, root);
		});
	} catch {
		// The project went while the action ran: the action's own result still goes back.
	}
	return { outcome, thread, reason };
}

/** What `startThreadAnywhere` needs of the store: where quick starts go, remembered. */
export type QuickStore = {
	quick(args: { readonly space?: string }, ctx: Context): Promise<{ readonly space: string }>;
};

export const QUICK_NAME = "Quick tasks";

/**
 * The project quick starts go to when none is named: "Quick tasks" below `place`, made the first time and remembered in
 * the store. A remembered project that is gone (archived or removed) is made anew.
 */
export async function quickProject(
	root: Root,
	place: WorkspaceId,
	owner: PersonId,
	store: QuickStore,
	ctx: Context,
): Promise<WorkspaceId> {
	const known = (await store.quick({}, ctx)).space;
	if (known !== "" && (await listProjects(root, place)).some((one) => one.space === known))
		return known as WorkspaceId;
	const made = await createProject(root, place, QUICK_NAME, {}, owner);
	await store.quick({ space: made.space }, ctx);
	return made.space;
}

/** A thread with the project it is in, as every-project listings give it. */
export type ThreadAnywhere = ThreadRow & { readonly project: WorkspaceId; readonly projectName: string };

/** Every thread below `place` (or the Pi), the last to change first, each with its project. */
export async function listThreads(root: Root, place?: WorkspaceId): Promise<ThreadAnywhere[]> {
	const out: ThreadAnywhere[] = [];
	for (const one of await listProjects(root, place)) {
		for (const thread of await threadsOf(root, one.space))
			out.push({ ...thread, project: one.space, projectName: one.name });
	}
	return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Starts a thread in the project `input.project` names, else in the quick project (made on first use), as `owner`.
 * For Home's quick start, the HTTP API and MCP.
 */
export async function startThreadAnywhere(
	root: Root,
	place: WorkspaceId,
	input: ThreadInput & { readonly project?: string },
	owner: PersonId,
	store: QuickStore,
	ctx: Context,
): Promise<ThreadAnywhere> {
	const { project, ...thread } = input;
	const space =
		project !== undefined && project.trim() !== ""
			? (project.trim() as WorkspaceId)
			: await quickProject(root, place, owner, store, ctx);
	const row = await startProjectThread(root, space, thread, owner);
	return {
		...row,
		project: space,
		projectName: (await listProjects(root, place)).find((one) => one.space === space)?.name ?? "",
	};
}

/**
 * Every thread below `place` (or the Pi), as Stats counts it: where it stands, what it spent, and when it merged.
 * A merged thread's merge is the last of its hand-overs, or its last change when none reviewed it.
 */
export async function threadStats(root: Root, place?: WorkspaceId): Promise<Counted[]> {
	const counted: Counted[] = [];
	for (const one of await listProjects(root, place)) {
		for (const thread of await thingsOf(root, one.space, ThreadKind.name)) {
			const fields = await within(root, ThreadKind, one.space, thread, async (held) => held.fields());
			counted.push(countedOf(fields));
		}
	}
	return counted;
}

/** Builds and validates a `ProjectSchedule` from `input`. */
function buildSchedule(
	input: ProjectScheduleInput,
	existing: ProjectSchedule | undefined,
	now: number,
): ProjectSchedule {
	const title = input.title.trim();
	const brief = input.brief.trim();
	if (title === "") throw invalid("args", "rocket: give the schedule a title");
	if (brief === "") throw invalid("args", "rocket: give the schedule a brief");
	const hours = input.hours ?? existing?.hours ?? 24;
	const at = (input.at ?? existing?.at ?? "09:00").trim();
	const zone = (input.zone ?? existing?.zone ?? "UTC").trim() || "UTC";
	if (input.every !== "hours" && parseTime(at) === undefined)
		throw invalid("args", `rocket: ${at} is not a 24-hour HH:MM time`);
	if (!knownZone(zone)) throw invalid("args", `rocket: unknown time zone ${zone}`);
	const enabled = input.enabled ?? existing?.enabled ?? true;
	const when = { every: input.every, hours, at, zone };
	return {
		id: existing?.id ?? input.id ?? noteId(),
		title,
		brief,
		type: input.type ?? existing?.type ?? "work",
		every: input.every,
		hours,
		at,
		zone,
		enabled,
		nextAt: enabled ? nextRun(when, now) : 0,
		lastAt: existing?.lastAt ?? 0,
		lastThread: existing?.lastThread ?? "",
		runs: existing?.runs ?? 0,
	};
}

/** Builds and validates a `Trigger` from `input`. */
function buildTrigger(input: TriggerInput, existing: Trigger | undefined): Trigger {
	const name = input.name.trim();
	if (name === "") throw invalid("args", "rocket: give the trigger a name");
	if (name.length > 120) throw invalid("args", "rocket: a trigger's name is at most 120 characters");
	const rawRepo = (input.repository ?? existing?.repository ?? "").trim();
	let repository = "";
	if (rawRepo !== "") {
		const normalized = repositoryOf(rawRepo);
		if (normalized === undefined) throw invalid("args", `rocket: ${rawRepo} is no repository: name it as owner/name`);
		repository = normalized;
	}
	const action = (input.action ?? existing?.action ?? "").trim().toLowerCase();
	if (action.length > 64) throw invalid("args", "rocket: a trigger's action is at most 64 characters");
	if (action !== "" && !/^[a-z0-9_]+$/.test(action))
		throw invalid("args", "rocket: a trigger's action is a GitHub action name (letters, digits, underscores)");
	const rawLabels = input.labels ?? existing?.labels ?? [];
	const labels: string[] = [];
	const seenLabels = new Set<string>();
	for (const raw of rawLabels) {
		const label = raw.trim();
		if (label === "") continue;
		if (label.length > 50) throw invalid("args", "rocket: a trigger label is at most 50 characters");
		const key = label.toLowerCase();
		if (seenLabels.has(key)) continue;
		seenLabels.add(key);
		labels.push(label);
	}
	if (labels.length > 10) throw invalid("args", "rocket: a trigger matches at most 10 labels");
	const author = (input.author ?? existing?.author ?? "").trim();
	if (author.length > 100) throw invalid("args", "rocket: an author login is at most 100 characters");
	const branch = (input.branch ?? existing?.branch ?? "").trim();
	if (branch.length > 200) throw invalid("args", "rocket: a branch name is at most 200 characters");
	const title = (input.title ?? existing?.title ?? "").trim();
	if (title.length > TRIGGER_TITLE_MAX)
		throw invalid("args", `rocket: a trigger's title template is at most ${TRIGGER_TITLE_MAX} characters`);
	const brief = input.brief.trim();
	if (brief === "") throw invalid("args", "rocket: give the trigger a brief");
	if (brief.length > TRIGGER_BRIEF_MAX)
		throw invalid("args", `rocket: a trigger's brief is at most ${TRIGGER_BRIEF_MAX} characters`);
	return {
		id: existing?.id ?? input.id ?? noteId(),
		name,
		enabled: input.enabled ?? existing?.enabled ?? true,
		repository,
		event: input.event,
		action,
		labels,
		author,
		branch,
		do: input.do,
		type: input.type ?? existing?.type ?? "work",
		workflow: input.workflow ?? existing?.workflow ?? "",
		title,
		brief,
		ignoreBots: input.ignoreBots ?? existing?.ignoreBots ?? true,
	};
}

async function thingsOf(root: Root, workspace: WorkspaceId, kind: string): Promise<string[]> {
	const list = await root.get(ThingsList, { workspace, kind: kind as never, from: "" });
	try {
		const listed = await list.list.watch(root);
		try {
			return listed.value.rows.map((row) => row.thing as string);
		} finally {
			await listed.stop();
		}
	} finally {
		list.release();
	}
}

/** Runs `fn` with thing `thing` held, and gives it back. */
async function within<K extends typeof ProjectKind | typeof ThreadKind, T>(
	root: Root,
	Kind: K,
	workspace: WorkspaceId,
	thing: string,
	fn: (held: Held<K>) => Promise<T>,
): Promise<T> {
	const held = await hold(root, Kind, workspace, thing);
	try {
		return await fn(held);
	} finally {
		held.release();
	}
}

async function threadsOf(root: Root, space: WorkspaceId): Promise<ThreadRow[]> {
	const rows = await Promise.all(
		(await thingsOf(root, space, ThreadKind.name)).map((id) =>
			within(root, ThreadKind, space, id, async (held) => rowOf(id, held.fields())),
		),
	);
	return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

const rowOf = (id: string, thread: ThreadWhole): ThreadRow => ({
	id,
	title: thread.title,
	type: thread.type,
	status: thread.status,
	repository: thread.repository,
	report: thread.report,
	changes: thread.changes,
	pr: thread.pr,
	merged: thread.merged,
	reviewing: thread.stage === "reviewing",
	updatedAt: thread.updatedAt,
});

/** Which part a session has in its project. */
type Part =
	| { readonly role: "coordinator"; readonly space: WorkspaceId; readonly project: string }
	| { readonly role: "reviewer"; readonly space: WorkspaceId; readonly project: string; readonly thread: string }
	| { readonly role: "thread"; readonly space: WorkspaceId; readonly project: string; readonly thread: string };

/** The part of `session` in the project it is in; undefined for any other session. */
async function partOf(root: Root, session: SessionId): Promise<Part | undefined> {
	let space: WorkspaceId | null;
	try {
		const place = await root.get(Workspace, { workspace: session as unknown as WorkspaceId });
		space = place.info.value.parent;
		place.release();
	} catch {
		return undefined;
	}
	if (space === null) return undefined;
	const project = (await thingsOf(root, space, ProjectKind.name))[0];
	if (project === undefined) return undefined;
	const boss = await within(root, ProjectKind, space, project, async (held) => held.fields().coordinator);
	if (boss === session) return { role: "coordinator", space, project };
	for (const thread of await thingsOf(root, space, ThreadKind.name)) {
		const own = await within(root, ThreadKind, space, thread, async (held) => held.fields());
		if (own.session === session) return { role: "thread", space, project, thread };
		if (own.reviewer === session) return { role: "reviewer", space, project, thread };
	}
	return undefined;
}

/** Makes a session in `space` for `owner`, on `model` or the place's own default. */
async function makeSession(
	root: Root,
	space: WorkspaceId,
	name: string,
	owner: string,
	model: ProjectFields["threadModel"],
): Promise<SessionId> {
	const made = await makeWorkspace(
		await root.get(Things, {}),
		SessionWorkspace,
		{
			workspace: space,
			name: name.slice(0, 90),
			input: { shared: false, ...(model !== null ? { model } : {}) },
			by: { kind: "person", person: owner as PersonId },
		},
		root,
	);
	return sessionOf(made.workspace);
}

const noteId = () => randomUUID().slice(0, 8);

/** Puts `session` on `model`: its main conversation now, and what it starts later. */
async function setSessionModel(root: Root, session: string, model: ProjectFields["coordinatorModel"]): Promise<void> {
	const workspace = session as unknown as WorkspaceId;
	const agent = (await thingsOf(root, workspace, AgentKind.name))[0];
	if (agent === undefined) throw invalid("args", "rocket: the coordinator's session can't be reached");
	const ref = await root.get(AgentKind.contract, { workspace, thing: agent as IdOf<typeof AgentKind> });
	try {
		const configure = withTicks(ref, "configure");
		if (configure === undefined) throw invalid("args", "rocket: the coordinator's model can't be changed");
		await configure.setModel({ model }, root);
		const main = configure.main.value;
		if (main !== null) await configure.setModel({ conversation: main, model }, root);
	} finally {
		ref.release();
	}
}

/** The last word on a thread's pull request: whether a reviewer passed it since the thread last handed it over. */
const passedReview = ({ proof }: Pick<ThreadHow, "proof">): boolean => {
	const last = proof.at(-1);
	return last?.by === "reviewer" && last.pass;
};

/** Merges a thread's pull request on GitHub: exactly the commit its reviewer passed, where one did. */
async function mergeThread(thread: Pick<ThreadWhole, "pr" | "proof">): Promise<void> {
	const pr = parsePr(thread.pr);
	if (pr === undefined) throw invalid("args", "rocket: the thread has no pull request to merge");
	const reviewed = passedReview(thread) ? (thread.proof.at(-1)?.commit ?? "") : "";
	try {
		await mergePr(pr.repository, pr.number, reviewed);
	} catch (error) {
		const why = String((error as Error).message);
		throw invalid(
			"args",
			/head (branch|commit|sha)[^\n]*(modified|match|expected)/i.test(why)
				? "rocket: the pull request changed after its review: it has to be reviewed again"
				: `rocket: GitHub refused the merge: ${why}`,
		);
	}
}

/** Where `session` works, read from its agent thing; undefined when it has none or can't be read. */
async function sessionLocation(root: Root, session: string): Promise<Location | undefined> {
	if (session === "") return undefined;
	try {
		const workspace = session as WorkspaceId;
		const agent = (await thingsOf(root, workspace, AgentKind.name))[0];
		if (agent === undefined) return undefined;
		const ref = await root.get(AgentKind.contract, { workspace, thing: agent as IdOf<typeof AgentKind> });
		try {
			return (ref.location.value as Location | null) ?? undefined;
		} finally {
			ref.release();
		}
	} catch {
		return undefined;
	}
}

/** The host of machine `machine` as the server reaches it in `workspace`; undefined when it isn't there. */
async function hostOn(
	root: Root,
	keep: MachineKeep,
	workspace: WorkspaceId,
	machine: MachineId,
): Promise<MachineHost | undefined> {
	try {
		const things = await root.get(Things, {});
		return await reachMachine(things, keep, workspace, machine as never, root);
	} catch {
		return undefined;
	}
}

/**
 * Whether `location` is the scratch folder Pi Roam made for `session` on `host`: a folder named by the session's id
 * directly in the machine's scratch root. A folder someone chose is never one.
 */
async function ownScratch(host: MachineHost, location: Location, session: string, root: Root): Promise<boolean> {
	if (session === "" || session.includes("/") || session.includes("\\")) return false;
	const rawRoot = scratchRootOf(host);
	const placed = await placedFolder(host.env, rawRoot, root).catch(() => undefined);
	const rootPath = placed?.ok === true ? placed.value : rawRoot;
	const expected = appendedPath(rootPath, session);
	const rawExpected = appendedPath(rawRoot, session);
	if (expected === undefined) return false;
	return location.folder === expected || (rawExpected !== undefined && location.folder === rawExpected);
}

/**
 * Removes the scratch folder Pi Roam made for a finished thread's session, when that session still works in it.
 * Conservative: skips anything uncertain, never throws, and leaves a failed removal as it is.
 */
async function dropThreadScratch(
	root: Root,
	keep: MachineKeep,
	space: WorkspaceId,
	thread: Pick<ThreadWhole, "session" | "status" | "stage" | "merged">,
): Promise<void> {
	try {
		if (thread.session === "") return;
		if (thread.status === "working" || thread.stage === "reviewing") return;
		if (thread.status !== "resolved" && !(thread.status === "done" && thread.merged)) return;
		const location = await sessionLocation(root, thread.session);
		if (location === undefined) return;
		const host = await hostOn(root, keep, space, location.machine);
		if (host === undefined) return;
		if (!(await ownScratch(host, location, thread.session, root))) return;
		await host.env.remove(location.folder, { recursive: true, force: true }, root);
	} catch {
		// A scratch folder that stays is not a failed merge or put-away.
	}
}

/**
 * Makes sure the scratch folder Pi Roam made for a resumed thread's session exists again, if it was put back when the
 * thread was put away. Does nothing for a folder someone chose or a session with no location, and never throws.
 */
async function ensureThreadScratch(root: Root, keep: MachineKeep, space: WorkspaceId, session: string): Promise<void> {
	try {
		if (session === "") return;
		const location = await sessionLocation(root, session);
		if (location === undefined) return;
		const host = await hostOn(root, keep, space, location.machine);
		if (host === undefined) return;
		if (!(await ownScratch(host, location, session, root))) return;
		await machineScratch(space, location.machine, session, root);
	} catch {
		// A folder that can't be made now leaves the resumed turn as it is.
	}
}

export function serveProjects(host: FacetHost<PiRoamPrincipal>): void {
	const Settings = rocketPlugin.thingValue(ProjectKind, "project-state", {
		version: 1,
		schema: ProjectFields,
		empty: EMPTY_PROJECT,
	});
	const How = rocketPlugin.thingValue(ProjectKind, "project-how", {
		version: 1,
		schema: ProjectHow,
		empty: EMPTY_HOW,
	});
	const Memory = rocketPlugin.thingValue(ProjectKind, "project-memory", {
		version: 1,
		schema: ProjectMemory,
		empty: EMPTY_MEMORY,
	});
	const Reach = rocketPlugin.thingValue(ProjectKind, "project-reach", {
		version: 1,
		schema: ProjectReach,
		empty: EMPTY_REACH,
	});
	const Triggers = rocketPlugin.thingValue(ProjectKind, "project-triggers", {
		version: 1,
		schema: ProjectTriggers,
		empty: EMPTY_TRIGGERS,
	});
	const ThreadsHow = rocketPlugin.thingValue(ThreadKind, "thread-how", {
		version: 1,
		schema: ThreadHow,
		empty: EMPTY_THREAD_HOW,
	});
	const ThreadsExtra = rocketPlugin.thingValue(ThreadKind, "thread-extra", {
		version: 1,
		schema: ThreadExtra,
		empty: EMPTY_THREAD_EXTRA,
	});
	const State = rocketPlugin.thingValue(ThreadKind, "thread-state", {
		version: 1,
		schema: ThreadFields,
		empty: EMPTY_THREAD,
	});

	workspaceServer(host, ProjectSpace, {
		making: async ({ input, by }) => {
			if (by.kind !== "person") throw invalid("args", "rocket: a person makes a project");
			const now = Date.now();
			return {
				things: [
					{
						kind: ProjectKind,
						name: "Project settings",
						fixed: true,
						input: {
							...EMPTY_PROJECT,
							...said({
								icon: input.icon,
								color: input.color,
								instructions: input.instructions?.trim(),
								coordinatorModel: input.coordinatorModel,
								threadModel: input.threadModel,
							}),
							repositories: repositoriesOf(input.repositories ?? []),
							owner: by.person,
							createdAt: now,
							activityAt: now,
						},
					},
				],
			};
		},
	});

	thingServer(host, ProjectKind, {
		values: [Settings, How, Memory, Reach, Triggers],
		accepts: { 1: {}, 2: {}, 3: {} },
		implement: ({ thing, workspace, self }) => {
			const state = Settings.at(self, thing);
			const how = How.at(self, thing);
			const memory = Memory.at(self, thing);
			const reach = Reach.at(self, thing);
			const triggers = Triggers.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			return {
				...members(EMPTY_PROJECT, self as never, state.value),
				...members(EMPTY_HOW, self as never, how.value),
				...members(EMPTY_MEMORY, self as never, memory.value),
				...members(EMPTY_REACH, self as never, reach.value),
				...members(EMPTY_TRIGGERS, self as never, triggers.value),
				connect: (connections, ctx) => reach.update((now) => ({ ...now, connections }), ctx),
				putSchedule: async (input, ctx) => {
					const current = reach.value.value.schedules;
					const existing = input.id !== undefined ? current.find((one) => one.id === input.id) : undefined;
					if (input.id !== undefined && existing === undefined)
						throw invalid("args", `rocket: no such schedule ${input.id}`);
					if (existing === undefined && current.length >= SCHEDULES_MAX)
						throw invalid("args", `rocket: a project keeps at most ${SCHEDULES_MAX} schedules`);
					const built = buildSchedule(input, existing, Date.now());
					await reach.update(
						(now) => ({
							...now,
							schedules:
								existing === undefined
									? [...now.schedules, built]
									: now.schedules.map((one) => (one.id === built.id ? built : one)),
						}),
						ctx,
					);
					return { id: built.id };
				},
				dropSchedule: ({ id }, ctx) =>
					reach.update((now) => ({ ...now, schedules: now.schedules.filter((one) => one.id !== id) }), ctx),
				putTrigger: async (input, ctx) => {
					const current = triggers.value.value.triggers;
					const existing = input.id !== undefined ? current.find((one) => one.id === input.id) : undefined;
					if (input.id !== undefined && existing === undefined)
						throw invalid("args", `rocket: no such trigger ${input.id}`);
					if (existing === undefined && current.length >= TRIGGERS_MAX)
						throw invalid("args", `rocket: a project keeps at most ${TRIGGERS_MAX} triggers`);
					const built = buildTrigger(input, existing);
					await triggers.update(
						(now) => ({
							...now,
							triggers:
								existing === undefined
									? [...now.triggers, built]
									: now.triggers.map((one) => (one.id === built.id ? built : one)),
						}),
						ctx,
					);
					return { id: built.id };
				},
				dropTrigger: ({ id }, ctx) =>
					triggers.update((now) => ({ ...now, triggers: now.triggers.filter((one) => one.id !== id) }), ctx),
				recordTrigger: (run, ctx) =>
					triggers.update(
						(now) => ({
							...now,
							triggerRuns: pushTriggerRun(now.triggerRuns, run, TRIGGER_RUNS_MAX),
						}),
						ctx,
					),
				runSchedule: async ({ id }, ctx) => {
					const one = reach.value.value.schedules.find((other) => other.id === id);
					if (one === undefined) throw invalid("args", `rocket: no such schedule ${id}`);
					const owner = state.value.value.owner as PersonId;
					const now = Date.now();
					const made = await runtime.value.host.root(
						async (root) =>
							makeThing(
								await root.get(Things, {}),
								ThreadKind,
								{
									workspace,
									name: one.title,
									input: { title: one.title, brief: one.brief, type: one.type },
									by: { kind: "person", person: owner },
								},
								root,
							),
						ctx,
					);
					const thread = made.thing as string;
					const nextAt = one.enabled ? nextRun(one, now) : 0;
					await reach.update(
						(curr) => ({
							...curr,
							schedules: curr.schedules.map((item) =>
								item.id === id
									? { ...item, lastAt: now, lastThread: thread, runs: item.runs + 1, nextAt }
									: item,
							),
						}),
						ctx,
					);
					await state.update((curr) => ({ ...curr, activityAt: now }), ctx);
					return { thread };
				},
				tune: async ({ workflow, coordinatorModel, reviewerModel, autoMemory }, ctx) => {
					const { coordinator } = state.value.value;
					// The session first: a model it can't have is refused, and nothing is kept of it.
					if (coordinatorModel !== undefined && coordinator !== "")
						await runtime.value.host.root((root) => setSessionModel(root, coordinator, coordinatorModel), ctx);
					if (coordinatorModel !== undefined) await state.update((now) => ({ ...now, coordinatorModel }), ctx);
					const given = said({
						reviewerModel,
						autoMemory,
						workflow: workflow === undefined ? undefined : soundWorkflow(workflow),
					});
					if (Object.keys(given).length > 0) await how.update((now) => ({ ...now, ...given }), ctx);
					return null;
				},
				remember: async ({ id, title, body }, ctx) => {
					const { notes } = memory.value.value;
					if (title.trim() === "") throw invalid("args", "rocket: give the note a title");
					if (id !== undefined && !notes.some((one) => one.id === id))
						throw invalid("args", "rocket: that note is gone");
					if (id === undefined && notes.length >= NOTES_MAX)
						throw invalid("args", `rocket: a project keeps ${NOTES_MAX} notes; delete one first`);
					const note: Note = {
						id: id ?? noteId(),
						title: title.trim(),
						body: body.trim(),
						by: "person",
						from: "",
						at: Date.now(),
					};
					return memory.update(
						(now) => ({
							notes:
								id === undefined ? [...now.notes, note] : now.notes.map((one) => (one.id === id ? note : one)),
						}),
						ctx,
					);
				},
				forget: ({ id }, ctx) => memory.update((now) => ({ notes: now.notes.filter((one) => one.id !== id) }), ctx),
				track: async ({ note, reviewer }, ctx) => {
					if (note !== undefined) await memory.update((now) => ({ notes: [...now.notes, note] }), ctx);
					if (reviewer !== undefined)
						await how.update(
							(now) => ({ ...now, reviewers: [...now.reviewers, reviewer].slice(-REVIEWERS_KEPT) }),
							ctx,
						);
					return null;
				},
				configure: ({ repositories, instructions, ...change }, ctx) => {
					const given = {
						...said(change),
						...(instructions === undefined ? {} : { instructions: instructions.trim() }),
						...(repositories === undefined ? {} : { repositories: repositoriesOf(repositories) }),
					};
					return state.update((now) => ({ ...now, ...given }), ctx);
				},
				say: async ({ text }, ctx) => {
					const { coordinator } = state.value.value;
					if (coordinator === "") throw invalid("args", "rocket: the coordinator is still being set up");
					const { principal } = ctx;
					if (principal?.kind !== "person") throw invalid("args", "rocket: a person writes to the coordinator");
					await runtime.value.host.root((root) => send(root, coordinator, text, { from: principal }), ctx);
					return state.update((now) => ({ ...now, suggestions: [], activityAt: Date.now() }), ctx);
				},
				dismiss: (_args, ctx) => state.update((now) => ({ ...now, suggestions: [] }), ctx),
				set: (change, ctx) => state.update((now) => ({ ...now, ...said(change) }), ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Settings.start(thing, input, ctx);
		},
		// Runs again after a failure or a restart: a coordinator already there is kept.
		made: async ({ thing, workspace }, ctx) => {
			await within(ctx, ProjectKind, workspace, thing, async (held) => {
				const project = held.fields();
				if (project.coordinator !== "") return;
				try {
					const coordinator = await makeSession(
						ctx,
						workspace,
						"Coordinator",
						project.owner,
						project.coordinatorModel,
					);
					await held.ops.set({ coordinator, problem: "" }, ctx);
				} catch (error) {
					await held.ops.set({ problem: String((error as Error).message) }, ctx);
				}
			});
		},
	});

	thingServer(host, ThreadKind, {
		values: [State, ThreadsHow, ThreadsExtra],
		accepts: { 1: {}, 2: {} },
		implement: ({ thing, workspace, self }) => {
			const state = State.at(self, thing);
			const how = ThreadsHow.at(self, thing);
			const extra = ThreadsExtra.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			const threads = self.get(ProjectThreads, {});
			const dropScratch = async (ctx: Root) => {
				const fields = { ...state.value.value, ...how.value.value };
				await runtime.value.host.root((root) => dropThreadScratch(root, keep.value, workspace, fields), ctx);
			};
			const ensureScratch = async (ctx: Root, session: string) =>
				runtime.value.host.root((root) => ensureThreadScratch(root, keep.value, workspace, session), ctx);
			const change = async (given: Partial<ThreadFields>, ctx: Root) => {
				await state.update((now) => ({ ...now, ...given, updatedAt: Date.now() }), ctx);
				if (given.status === "working") await threads.owe({ thread: thing, space: workspace }, ctx);
				if (given.status === "stopped" || given.status === "resolved")
					await threads.forgive({ thread: thing, patch: false }, ctx);
				return null;
			};
			/** Ends a review under way: what it would say is out of date. */
			const endReview = async (ctx: Root) => {
				const { stage, reviewer } = how.value.value;
				if (stage !== "reviewing") return;
				await how.update((now) => ({ ...now, stage: "" as const }), ctx);
				await runtime.value.host.root((root) => halt(root, reviewer), ctx);
			};
			const isMerged = async (ctx: Root) => {
				await how.update((now) => ({ ...now, merged: true }), ctx);
				if (state.value.value.status !== "working") await change({ status: "resolved", doing: "" }, ctx);
				await dropScratch(ctx);
			};
			/**
			 * Tells the coordinator of a merge it did not make itself. On the server's own time, and never in the way of
			 * the merge: that is done, whether or not the coordinator can be told.
			 */
			const tellMerged = () =>
				void runtime.value.host
					.root((root) => sayMerged(root, workspace, thing), BACKGROUND_CONTEXT)
					.catch(() => {});
			return {
				...members(EMPTY_THREAD, self as never, state.value),
				...members(EMPTY_THREAD_HOW, self as never, how.value),
				...members(EMPTY_THREAD_EXTRA, self as never, extra.value),
				pull: async (_args, ctx): Promise<PullRead> => {
					// Only this thread's own: the caller never names one, so Read can't become a way into GitHub.
					const pr = parsePr(state.value.value.pr);
					if (pr === undefined) return { kind: "none" };
					try {
						const view = await prView(pr.repository, pr.number);
						// Merged on GitHub itself: known here the first time anyone looks.
						if (view.status === "merged" && !how.value.value.merged) {
							await isMerged(ctx);
							tellMerged();
						}
						const { number, title, url, status, checks } = view;
						return { kind: "read", number, title, url, status, ...checks };
					} catch {
						return { kind: "unavailable" };
					}
				},
				merge: async (_args, ctx) => {
					if (how.value.value.merged) return null;
					if (state.value.value.status === "working")
						throw invalid("args", "rocket: the thread is still working on it");
					await mergeThread({ ...state.value.value, ...how.value.value });
					await isMerged(ctx);
					if (ctx.principal?.kind === "person") tellMerged();
					return null;
				},
				track: ({ proof, ...given }, ctx) =>
					how.update(
						(now) => ({
							...now,
							...said(given),
							...(proof === undefined ? {} : { proof: [...now.proof, proof].slice(-PROOFS_KEPT) }),
						}),
						ctx,
					),
				diff: async () => {
					const pr = parsePr(state.value.value.pr);
					if (pr !== undefined) return drawDiff(await prDiff(pr.repository, pr.number));
					const kept = await readFile(patchFile(runtime.value.dataDir, thing), "utf8").catch(() => "");
					return drawDiff(kept);
				},
				reply: async ({ text }, ctx) => {
					const { session, status } = state.value.value;
					if (session === "") throw invalid("args", "rocket: the thread is still being set up");
					await endReview(ctx);
					await how.update((now) => ({ ...now, round: 0 }), ctx);
					// A thread put away had its scratch folder removed: make its folder again before it starts work.
					if (status !== "working") await ensureScratch(ctx, session);
					// Marked first: a quick answer must find the report owed.
					await change({ status: "working", doing: "" }, ctx);
					await runtime.value.host.root(
						(root) => send(root, session, text.trim(), { from: { as: "Project" } }),
						ctx,
					);
					return null;
				},
				stop: async (_args, ctx) => {
					if (state.value.value.status !== "working") return null;
					// Marked first, so the turn ending because of this isn't told to the coordinator as a report.
					await change({ status: "stopped", doing: "" }, ctx);
					await endReview(ctx);
					await runtime.value.host.root((root) => halt(root, state.value.value.session), ctx);
					return null;
				},
				resolve: async (_args, ctx) => {
					const working = state.value.value.status === "working";
					await change({ status: "resolved", doing: "" }, ctx);
					await endReview(ctx);
					if (working) await runtime.value.host.root((root) => halt(root, state.value.value.session), ctx);
					await dropScratch(ctx);
					return null;
				},
				set: async (given, ctx) => {
					await change(said(given) as Partial<ThreadFields>, ctx);
					if (state.value.value.status === "resolved") await dropScratch(ctx);
					return null;
				},
				spend: async ({ tokens, micros, doing }, ctx) => {
					if (tokens === 0 && micros === 0 && (doing === undefined || doing === state.value.value.doing))
						return null;
					return state.update(
						(now) => ({
							...now,
							tokens: now.tokens + tokens,
							micros: now.micros + micros,
							...(doing !== undefined && now.status === "working" ? { doing } : {}),
						}),
						ctx,
					);
				},
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			if (by.kind !== "person") throw invalid("args", "rocket: a person or the coordinator starts a thread");
			const project = (await thingsOf(ctx, workspace, ProjectKind.name))[0];
			if (project === undefined) throw invalid("args", "rocket: a thread is started in a project");
			const settings = await within(ctx, ProjectKind, workspace, project, async (held) => held.fields());
			const repository =
				input.repository === undefined
					? (settings.repositories[0] ?? "")
					: input.repository.trim() === ""
						? ""
						: repositoriesOf([input.repository])[0]!;
			const now = Date.now();
			await State.start(
				thing,
				{
					...EMPTY_THREAD,
					title: input.title.trim(),
					brief: input.brief.trim(),
					type: input.type ?? "work",
					repository,
					model: input.model ?? settings.threadModel,
					owner: by.person,
					startedAt: now,
					updatedAt: now,
				},
				ctx,
			);
			// Research changes nothing, so there is nothing to hand over but its report.
			const workflow =
				input.type === "research"
					? WORKFLOWS.direct
					: input.workflow === undefined
						? settings.workflow
						: soundWorkflow(WORKFLOWS[input.workflow]);
			await ThreadsHow.start(thing, { ...EMPTY_THREAD_HOW, workflow }, ctx);
			const extraRepos = repositoriesOf(input.repositories ?? []).filter(
				(one) => one.toLowerCase() !== repository.toLowerCase(),
			);
			await ThreadsExtra.start(thing, { repositories: extraRepos }, ctx);
		},
		made: async ({ thing, workspace }, ctx) => {
			await within(ctx, ThreadKind, workspace, thing, async (held) => {
				const thread = held.fields();
				if (thread.session !== "") return;
				try {
					const session = await makeSession(ctx, workspace, thread.title, thread.owner, thread.model);
					await held.ops.set({ session, status: "working" }, ctx);
					await send(ctx, session, threadOpening(thread), { from: { as: "Project" } });
				} catch (error) {
					await held.ops.set(
						{ status: "needs", report: `The thread could not start: ${String((error as Error).message)}` },
						ctx,
					);
				}
			});
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(ProjectThreads, {})).forgive({ thread: thing, patch: true }, ctx);
		},
	});

	serveThreads(host);
	serveRemote(host);
}

const OwedTableV1 = rocketPlugin.table("owed-reports", {
	version: 1,
	columns: { id: str(), data: json(Owed, { version: 1 }) },
	key: ["id"],
});
/**
 * The reports owed, kept over a restart. `begun`: when the thread was first set to work since the coordinator last
 * heard of it; `since` moves on when its review starts.
 */
const OwedTable = evolveTable(OwedTableV1, (t) => t.add("begun", opt(int())));

/**
 * How often, and how long after a thread was set to work, one is asked whether its turn ended without our hearing.
 * `ROCKET_SWEEP_MS` and `ROCKET_GRACE_MS` override them for tests that exercise a turn whose end was lost, so the test
 * need not wait the production quarter minute; production keeps these defaults.
 */
const SWEEP_MS = 10_000;
const GRACE_MS = 15_000;
const envMs = (name: string, fallback: number): number => {
	const given = process.env[name];
	if (given === undefined || given.trim() === "") return fallback;
	const value = Number(given);
	return Number.isFinite(value) && value >= 0 ? value : fallback;
};

function serveThreads(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ProjectThreads, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const keep = self.registry(MachineConnections);
		const table = self.table(OwedTable);
		const owed = new Map<string, Owed & { readonly begun: number }>();
		/** Each thread's hand-over under way: the next waits for it. */
		const settling = new Map<string, Promise<unknown>>();
		/** The coordinators whose turn now a person started. */
		const asked = new Set<string>();
		/** Project schedules currently firing so overlapping ticks never double-fire. */
		const runningSchedules = new Set<string>();
		let clock: ReturnType<typeof setInterval> | undefined;

		const settleNow = async (thread: string, words: string, failed: boolean) => {
			const one = owed.get(thread);
			if (one === undefined) return;
			const { space, since, begun } = one;
			const told = await runtime.value.host.root(
				(root) => handOver(root, keep.value, space as WorkspaceId, thread, words, failed, since, begun),
				BACKGROUND_CONTEXT,
			);
			// Set to work again meanwhile, or in review now: that owes a report of its own.
			if (told && owed.get(thread)?.since === since) {
				owed.delete(thread);
				await self.tx((tx) => tx.delete(table, { id: thread }), BACKGROUND_CONTEXT);
			}
		};
		const settle = (thread: string, words: string, failed: boolean): Promise<void> => {
			const before = settling.get(thread) ?? Promise.resolve();
			const mine = before.catch(() => {}).then(() => settleNow(thread, words, failed));
			settling.set(thread, mine);
			return mine.finally(() => {
				if (settling.get(thread) === mine) settling.delete(thread);
			});
		};

		const sweep = async (grace: number) => {
			for (const one of [...owed.values()]) {
				if (Date.now() - one.since < grace || settling.has(one.thread)) continue;
				try {
					const ended = await runtime.value.host.root((root) => endOf(root, one), BACKGROUND_CONTEXT);
					if (ended !== undefined) await settle(one.thread, ended.said, ended.failed);
				} catch {
					// Its session can't be asked now (its place is archived, its machine away): asked again next time.
				}
			}
		};

		const tickSchedules = async () => {
			const now = Date.now();
			let projects: Awaited<ReturnType<typeof listProjects>>;
			try {
				projects = await runtime.value.host.root((root) => listProjects(root), BACKGROUND_CONTEXT);
			} catch {
				return;
			}
			for (const proj of projects) {
				for (const sched of dueAutomations(proj.fields.schedules, now)) {
					const key = `${proj.space}:${sched.id}`;
					if (runningSchedules.has(key)) continue;
					runningSchedules.add(key);
					void runtime.value.host
						.root(
							(root) =>
								within(root, ProjectKind, proj.space, proj.project, (held) =>
									held.ops.runSchedule({ id: sched.id }, root),
								),
							BACKGROUND_CONTEXT,
						)
						.catch(() => {})
						.finally(() => runningSchedules.delete(key));
				}
			}
		};

		self.open(
			async (ctx) => {
				const kept = await self.tx((tx) => tx.page(table, query(OwedTable), 500), ctx);
				for (const { data, begun } of kept.items) owed.set(data.thread, { ...data, begun: begun ?? data.since });
				const sweepMs = envMs("ROCKET_SWEEP_MS", SWEEP_MS);
				const graceMs = envMs("ROCKET_GRACE_MS", GRACE_MS);
				clock = setInterval(() => {
					void sweep(graceMs);
					void tickSchedules();
				}, sweepMs);
				clock.unref?.();
			},
			() => clearInterval(clock),
		);

		return {
			addPatch: async ({ thread, at, text }) => {
				const file = patchFile(runtime.value.dataDir, thread);
				await mkdir(dirname(file), { recursive: true, mode: 0o700 });
				const had = at === 0 ? "" : await readFile(file, "utf8").catch(() => "");
				if (had.length !== at) return "The pieces of the patch came out of order.";
				if (at + text.length > PATCH_MAX) return "The patch is too large to keep.";
				await writeFile(file, had + text, { mode: 0o600 });
				return "";
			},
			owe: async ({ thread, space }, ctx) => {
				const before = owed.get(thread);
				const since = Math.max(Date.now(), (before?.since ?? 0) + 1);
				const begun = before?.begun ?? since;
				const data = { thread, space, since };
				await self.tx((tx) => tx.put(table, { id: thread, data, begun }), ctx);
				owed.set(thread, { ...data, begun });
				return null;
			},
			settle: async ({ thread, said: words, failed }) => {
				await settle(thread, words, failed);
				return null;
			},
			turn: async ({ session, person }) => {
				if (person) asked.add(session);
				else asked.delete(session);
				return null;
			},
			asked: async ({ session }) => asked.has(session),
			forgive: async ({ thread, patch }, ctx) => {
				if (owed.delete(thread)) await self.tx((tx) => tx.delete(table, { id: thread }), ctx);
				if (patch) await rm(patchFile(runtime.value.dataDir, thread), { force: true });
				return null;
			},
			sweep: async ({ grace }) => {
				await sweep(grace);
				return null;
			},
		};
	});
}

/** How the turn of a thread that owes a report ended, as its session tells it; undefined while it works. */
async function endOf(
	root: Root,
	{ thread, space, since }: Owed,
): Promise<{ said: string; failed: boolean } | undefined> {
	const {
		session: own,
		reviewer,
		stage,
		status,
	} = await within(root, ThreadKind, space as WorkspaceId, thread, async (held) => held.fields());
	const session = stage === "reviewing" ? reviewer : own;
	if (session === "") return undefined;
	const control = await root.get(SessionControl, { session: session as SessionId });
	try {
		const { state, answers } = await control.answer({ entries: 20 }, root);
		if (state === "working") return undefined;
		// It reported before its turn ended: only the telling is missing.
		if (status !== "working") return { said: "", failed: false };
		const last = answers.at(-1);
		return last !== undefined && last.at >= since
			? { said: last.text, failed: false }
			: { said: "The turn ended without an answer.", failed: true };
	} finally {
		control.release();
	}
}

/**
 * Hands a thread's turn over: its last words stand in when it reported nothing; its pull request goes to a reviewer, or
 * is merged, where its workflow says so; what may come next is offered; and the coordinator is told. Answers whether
 * nothing is owed any more: a review that starts here owes the report instead.
 */
async function handOver(
	root: Root,
	keep: MachineKeep,
	space: WorkspaceId,
	id: string,
	words: string,
	failed: boolean,
	since: number,
	begun: number,
): Promise<boolean> {
	const project = (await thingsOf(root, space, ProjectKind.name))[0];
	if (project === undefined) return true;
	const next = await within(root, ThreadKind, space, id, async (held) => {
		const now = held.fields();
		if (now.status === "stopped" || now.status === "resolved") return "nothing";
		if (now.stage === "reviewing") {
			// Its reviewer's turn ended, and there is no verdict: a person decides.
			await held.ops.track({ stage: "" }, root);
			const why = `The reviewer stopped without a verdict${words.trim() === "" ? "." : `:\n${words.trim()}`}`;
			await held.ops.set({ status: "needs", doing: "", report: `${now.report}\n\n${why}`.trim() }, root);
			await callFor(root, { ...now, report: `${now.report}\n\n${why}`.trim() });
			return "tell";
		}
		if (now.status === "working" || failed) {
			await held.ops.set({ status: failed ? "needs" : "done", doing: "", report: words.trim() }, root);
			if (failed) await callFor(root, { ...now, status: "needs", report: words.trim() });
			return "tell";
		}
		// It asked its person in its report, or could not be merged: its person hears of it.
		if (now.status === "needs") await callFor(root, now);
		if (now.status !== "done" || now.pr === "" || now.merged) return "tell";
		if (now.workflow.review && !passedReview(now)) return "review";
		if (now.workflow.merge !== "auto") return "tell";
		try {
			await mergeThread(now);
			await held.ops.track({ merged: true }, root);
			await held.ops.set({ status: "resolved" }, root);
		} catch (error) {
			const why = String((error as Error).message).replace(/^rocket: /, "");
			await held.ops.set({ status: "needs", report: `${now.report}\n\nIt could not be merged: ${why}` }, root);
		}
		return "tell";
	});
	if (next === "nothing") return true;
	if (next === "review" && (await startReview(root, space, project, id))) return false;
	const thread = { ...(await within(root, ThreadKind, space, id, async (held) => held.fields())), id };
	// A turn that ended with its pull request already merged (seen on GitHub while it worked) is done now.
	await dropThreadScratch(root, keep, space, thread);
	return within(root, ProjectKind, space, project, async (held) => {
		const { coordinator, suggestions, notes } = held.fields();
		const learned = notes.filter((one) => one.from === id && one.at >= begun).map((one) => one.title);
		// Offered before the coordinator is told: they are there even when its model fails.
		await held.ops.set(
			{
				activityAt: Date.now(),
				suggestions: mergeSuggestions(
					suggestionsFor(thread),
					suggestions.filter((one) => one.thread !== id),
					SUGGESTIONS_MAX,
				),
			},
			root,
		);
		if (coordinator === "") return false;
		await send(root, coordinator, reportText({ ...thread, learned }), {
			from: { as: "Thread" },
			requestId: `rocket:report:${id}:${since}`,
			entry: {
				kind: ReportEntry.kind,
				data: {
					thread: id,
					title: thread.title,
					status: thread.status,
					summary: thread.report.slice(0, 4000),
					changes: thread.changes,
					pr: thread.pr,
					merged: thread.merged,
					learned,
				},
			},
		});
		return true;
	});
}

/** Tells the coordinator that a thread's pull request was merged by its person, or on GitHub; placed once. */
async function sayMerged(root: Root, space: WorkspaceId, id: string): Promise<void> {
	const project = (await thingsOf(root, space, ProjectKind.name))[0];
	if (project === undefined) return;
	const thread = await within(root, ThreadKind, space, id, async (held) => held.fields());
	await within(root, ProjectKind, space, project, async (held) => {
		const { coordinator, suggestions } = held.fields();
		await held.ops.set({ activityAt: Date.now(), suggestions: suggestions.filter((one) => one.thread !== id) }, root);
		if (coordinator === "") return;
		await send(root, coordinator, mergedText({ ...thread, id }), {
			from: { as: "Thread" },
			requestId: `rocket:merged:${id}:${thread.pr}`,
			entry: {
				kind: ReportEntry.kind,
				data: {
					thread: id,
					title: thread.title,
					status: thread.status,
					summary: "",
					changes: NO_CHANGES,
					pr: thread.pr,
					merged: true,
				},
			},
		});
	});
}

/**
 * Tells the owner's phone, where Pushover is set up, that a thread needs its person. Never in the way of the
 * hand-over: a Pushover that can't be reached is left to the next one.
 */
async function callFor(root: Root, thread: ThreadWhole): Promise<void> {
	const store = await root.get(RocketStore, {});
	try {
		await store.push(
			{
				title: `Needs you: ${thread.title}`,
				message: plain(thread.report).slice(0, 900) || "Its report is empty.",
			},
			root,
		);
	} catch {
		// Nothing rests on a notification.
	} finally {
		store.release();
	}
}

/** Has a fresh session read the thread's pull request. False when it could not start: the thread then needs its person. */
async function startReview(root: Root, space: WorkspaceId, project: string, id: string): Promise<boolean> {
	const thread = await within(root, ThreadKind, space, id, async (held) => held.fields());
	const { owner, reviewerModel } = await within(root, ProjectKind, space, project, async (held) => held.fields());
	return within(root, ThreadKind, space, id, async (held) => {
		try {
			const model = reviewerModel ?? thread.model;
			const reviewer = await makeSession(root, space, `Review: ${thread.title}`, owner, model);
			// Known as a reviewer before its first turn: its role and its tool come from that.
			await within(root, ProjectKind, space, project, (own) => own.ops.track({ reviewer }, root));
			await held.ops.track({ stage: "reviewing", reviewer, round: thread.round + 1 }, root);
			await held.ops.set({ status: "working", doing: "" }, root);
			await send(root, reviewer, reviewOpening(thread), { from: { as: "Project" } });
			return true;
		} catch (error) {
			const why = `The review could not start: ${String((error as Error).message)}`;
			const report = `${thread.report}\n\n${why}`.trim();
			await held.ops.track({ stage: "" }, root);
			await held.ops.set({ status: "needs", doing: "", report }, root);
			await callFor(root, { ...thread, report });
			return false;
		}
	});
}

/** Why a pull request can't be handed over yet; undefined when it is open with its checks green or unreadable. */
async function handable(pull: { readonly repository: string; readonly number: number }, url: string) {
	let seen: Awaited<ReturnType<typeof prChecks>>;
	try {
		seen = await prChecks(pull.repository, pull.number);
	} catch {
		// GitHub unreachable or `gh` unavailable: fail open so an outage never blocks every hand-over.
		return undefined;
	}
	if (!seen.open) return "That pull request is not open.";
	if (seen.checks === "failed")
		return "Its checks are failing. Read them with `gh pr checks`, fix, push, then report again.";
	if (seen.checks === "pending")
		return `Its checks are still running. Wait with \`gh pr checks ${url} --watch\`, then report again.`;
	return undefined;
}

type VisualGap = { readonly ui: readonly string[]; readonly url: string };

/**
 * A UI pull request whose description has no screenshots or video. Undefined when the pull request is not UI, has
 * visual proof, is offline, or GitHub cannot be read: the visual check fails open.
 */
async function visualGap(
	pull: { readonly repository: string; readonly number: number },
	fallbackUrl: string,
): Promise<VisualGap | undefined> {
	let details: Awaited<ReturnType<typeof prDetails>>;
	try {
		details = await prDetails(pull.repository, pull.number);
	} catch {
		return undefined;
	}
	if (details === undefined) return undefined;
	const ui = uiChangedFiles(details.files);
	if (ui.length === 0 || hasVisualMedia(details.body)) return undefined;
	return { ui, url: details.url === "" ? fallbackUrl : details.url };
}

function uiList(ui: readonly string[]): string {
	const shown = ui.slice(0, 3).join(", ");
	return ui.length > 3 ? `${shown} (+${ui.length - 3} more)` : shown;
}

/** The thread-facing refusal when a UI pull request needs visual proof. */
function visualRefusal(gap: VisualGap): string {
	const more = uiList(gap.ui);
	return `This pull request changes visible UI (${more}) but its description has no screenshots or video. Add before/after screenshots and, when interaction or motion matters, a short video/recording, plus what changed and how you checked it to the PR description — for example \`gh pr edit ${gap.url} --body-file .pr/pr.md --attach .pr/before.png --attach .pr/after.png\` (or upload with \`uploads.sh\` and embed the URL) — then report again.`;
}

/** The reviewer-facing refusal when passing a UI pull request that lacks visual proof. */
function reviewerVisualRefusal(gap: VisualGap): string {
	return `This pull request changes visible UI (${uiList(gap.ui)}) but its description has no screenshots or video: that is a finding, not a pass. Fail it and say what visual proof (before/after screenshots and, when interaction or motion matters, a short video/recording) must be added to the description.`;
}

const refused = (message: string): ToolAnswer => ({ ok: false, message });
const taken = (message = ""): ToolAnswer => ({ ok: true, message });

function serveRemote(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ProjectRemote,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			const asServer = <T>(ctx: Root, fn: (root: Root) => Promise<T>) => runtime.value.host.root(fn, ctx);

			/** Runs `fn` for the project's coordinator, on one of its own threads. */
			const onThread = (
				ctx: Root,
				thread: string,
				fn: (held: Held<typeof ThreadKind>, root: Root) => Promise<ToolAnswer>,
			) =>
				asServer(ctx, async (root) => {
					const part = await partOf(root, session);
					if (part?.role !== "coordinator") return refused("Only a project's coordinator does this.");
					if (!(await thingsOf(root, part.space, ThreadKind.name)).includes(thread))
						return refused(`This project has no thread ${thread}.`);
					return within(root, ThreadKind, part.space, thread, (held) => fn(held, root));
				});

			return {
				start: (input, ctx) =>
					asServer(ctx, async (root) => {
						const no = (message: string) => ({ ok: false, message, thread: "" });
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return no("Only a project's coordinator starts threads.");
						const running = (await threadsOf(root, part.space)).filter((one) => one.status === "working").length;
						if (running >= RUNNING_MAX)
							return no(`${running} threads are working already. Start this one when one of them reports.`);
						const owner = await within(
							root,
							ProjectKind,
							part.space,
							part.project,
							async (held) => held.fields().owner,
						);
						try {
							const made = await makeThing(
								await root.get(Things, {}),
								ThreadKind,
								{
									workspace: part.space,
									name: input.title.trim(),
									input,
									by: { kind: "person", person: owner as PersonId },
								},
								root,
							);
							return {
								ok: true,
								message: "Started. It reports to you when its turn ends: don't wait for it.",
								thread: made.thing as string,
							};
						} catch (error) {
							return no(String((error as Error).message));
						}
					}),

				threads: (_args, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return [];
						return (await threadsOf(root, part.space)).map((one) => ({
							...one,
							report: one.report.slice(0, 400),
						}));
					}),

				thread: ({ thread }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						const found =
							part?.role === "coordinator"
								? (await threadsOf(root, part.space)).filter((one) => one.id === thread)
								: [];
						return found.length === 0
							? { ok: false, message: `This project has no thread ${thread}.`, found: [] }
							: { ok: true, message: "", found };
					}),

				tell: ({ thread, text }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						await held.edit.reply({ text }, root);
						return taken("Sent. It reports to you when its turn ends.");
					}),
				stop: ({ thread }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						await held.edit.stop({}, root);
						return taken("Stopped.");
					}),
				resolve: ({ thread }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						await held.edit.resolve({}, root);
						return taken("Put away. Telling it something picks it up again.");
					}),

				merge: ({ thread }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						const now = held.fields();
						if (now.merged) return refused("It is merged already.");
						if (now.pr === "") return refused("It has no pull request. Tell the thread to open one first.");
						if (now.status === "working") return refused("It is still being worked on.");
						if (now.workflow.review && !passedReview(now))
							return refused(
								"Its review has not passed. Your person can still merge it from the thread itself.",
							);
						// Not the model's to decide: only a turn its person started may merge.
						const asked = await (await root.get(ProjectThreads, {})).asked({ session }, root);
						if (now.workflow.merge === "ask" && !asked)
							return refused("Your person decides when to merge. Tell them it is ready, and end your turn.");
						try {
							await held.edit.merge({}, root);
						} catch (error) {
							return refused(String((error as Error).message).replace(/^rocket: /, ""));
						}
						return taken("Merged, and the thread is put away.");
					}),

				projects: (_args, ctx) =>
					asServer(ctx, async (root): Promise<ProjectSummary[]> => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return [];
						const all = await listProjects(root);
						return all
							.filter((one) => one.space !== part.space)
							.map((one) => ({
								id: one.space,
								name: one.name,
								repositories: [...one.fields.repositories],
								canReceive: one.fields.connections.canReceive,
							}));
					}),

				messageProject: ({ project: targetSpace, text }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator")
							return refused("Only a project's coordinator messages other projects.");
						if (targetSpace === part.space) return refused("That is this project itself.");
						const sender = await within(root, ProjectKind, part.space, part.project, async (held) =>
							held.fields(),
						);
						if (!sender.connections.canSend)
							return refused(
								"This project is not allowed to message other projects. Enable it in Settings → Connections.",
							);
						const all = await listProjects(root);
						const selfRow = all.find((one) => one.space === part.space);
						const target = all.find((one) => one.space === targetSpace);
						if (target === undefined) return refused(`There is no project ${targetSpace}.`);
						if (!target.fields.connections.canReceive)
							return refused(`Project "${target.name}" does not accept messages from other projects.`);
						if (target.fields.coordinator === "")
							return refused(`Project "${target.name}" does not have a coordinator yet.`);
						const senderName = selfRow?.name ?? "Project";
						await send(
							root,
							target.fields.coordinator,
							`Message from project "${senderName}" (${part.space}):\n\n${text.trim()}`,
							{ from: { as: `Project: ${senderName}` } },
						);
						await within(root, ProjectKind, target.space, target.project, (held) =>
							held.ops.set({ activityAt: Date.now() }, root),
						);
						return taken(`Sent to "${target.name}".`);
					}),

				schedule: (input, ctx) =>
					asServer(ctx, async (root) => {
						const no = (message: string) => ({ ok: false, message, id: "" });
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return no("Only a project's coordinator schedules threads.");
						try {
							const { id } = await within(root, ProjectKind, part.space, part.project, (held) =>
								held.ops.putSchedule(input, root),
							);
							return { ok: true, message: "Scheduled.", id };
						} catch (error) {
							return no(String((error as Error).message).replace(/^rocket: /, ""));
						}
					}),

				schedules: (_args, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return [];
						return within(root, ProjectKind, part.space, part.project, async (held) => [
							...held.fields().schedules,
						]);
					}),

				unschedule: ({ id }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return refused("Only a project's coordinator removes schedules.");
						const exists = await within(root, ProjectKind, part.space, part.project, async (held) =>
							held.fields().schedules.some((one) => one.id === id),
						);
						if (!exists) return refused(`There is no schedule ${id}.`);
						await within(root, ProjectKind, part.space, part.project, (held) =>
							held.ops.dropSchedule({ id }, root),
						);
						return taken("Removed.");
					}),

				trigger: (input, ctx) =>
					asServer(ctx, async (root) => {
						const no = (message: string) => ({ ok: false, message, id: "" });
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return no("Only a project's coordinator adds triggers.");
						try {
							const { id } = await within(root, ProjectKind, part.space, part.project, (held) =>
								held.ops.putTrigger(input, root),
							);
							return { ok: true, message: "Trigger saved.", id };
						} catch (error) {
							return no(String((error as Error).message).replace(/^rocket: /, ""));
						}
					}),

				triggers: (_args, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return [];
						return within(root, ProjectKind, part.space, part.project, async (held) => [
							...held.fields().triggers,
						]);
					}),

				untrigger: ({ id }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return refused("Only a project's coordinator removes triggers.");
						const exists = await within(root, ProjectKind, part.space, part.project, async (held) =>
							held.fields().triggers.some((one) => one.id === id),
						);
						if (!exists) return refused(`There is no trigger ${id}.`);
						await within(root, ProjectKind, part.space, part.project, (held) =>
							held.ops.dropTrigger({ id }, root),
						);
						return taken("Removed.");
					}),

				remember: ({ title, body }, ctx) =>
					asServer(ctx, async (root) => {
						const no = (message: string) => ({ ok: false, message, note: "" });
						const part = await partOf(root, session);
						if (part === undefined) return no("Only a project's sessions keep notes.");
						return within(root, ProjectKind, part.space, part.project, async (held) => {
							const { autoMemory, notes } = held.fields();
							if (!autoMemory) return no("Your person keeps this project's notes themselves.");
							if (title.trim() === "") return no("Give the note a title.");
							if (notes.length >= NOTES_MAX)
								return no("The project's memory is full: forget what no longer holds.");
							const id = noteId();
							await held.ops.track(
								{
									note: {
										id,
										title: title.trim(),
										body: body.trim(),
										by: part.role === "coordinator" ? "coordinator" : "thread",
										from: part.role === "coordinator" ? "" : part.thread,
										at: Date.now(),
									},
								},
								root,
							);
							return { ok: true, message: "Kept.", note: id };
						});
					}),

				forget: ({ note }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part === undefined) return refused("Only a project's sessions keep notes.");
						return within(root, ProjectKind, part.space, part.project, async (held) => {
							const { autoMemory, notes } = held.fields();
							const found = notes.find((one) => one.id === note);
							if (!autoMemory) return refused("Your person keeps this project's notes themselves.");
							if (found === undefined) return refused(`There is no note ${note}.`);
							if (found.by === "person")
								return refused("Your person wrote that note. If it no longer holds, tell them.");
							await held.ops.forget({ id: note }, root);
							return taken("Forgotten.");
						});
					}),

				review: ({ pass, commit, checked, findings }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "reviewer") return refused("Only a thread's reviewer gives a verdict.");
						return within(root, ThreadKind, part.space, part.thread, async (held) => {
							const now = held.fields();
							const pr = parsePr(now.pr);
							if (now.stage !== "reviewing" || pr === undefined)
								return refused("This review is over: nothing waits for a verdict. End your turn.");
							if (!pass && findings.trim() === "") return refused("Say what must change, or pass it.");
							if (pass && checked.length === 0) return refused("Say what you checked, how, and what you saw.");
							let seen: Awaited<ReturnType<typeof prChecks>>;
							try {
								seen = await prChecks(pr.repository, pr.number);
							} catch (error) {
								return refused(`The pull request could not be read: ${String((error as Error).message)}`);
							}
							if (seen.commit !== "" && !sameCommit(commit, seen.commit))
								return refused(
									`The pull request is at ${seen.commit} now, not ${commit}. Check that commit out, read what changed, and report on it.`,
								);
							if (pass && seen.checks !== "passed")
								return refused(
									seen.checks === "failed"
										? "Its checks are failing on GitHub: that is a finding, not a pass."
										: `Its checks are still running. Wait with \`gh pr checks ${now.pr} --watch\`, then report again.`,
								);
							if (pass) {
								const gap = await visualGap(pr, now.pr);
								if (gap !== undefined) return refused(reviewerVisualRefusal(gap));
							}
							await held.ops.track(
								{
									stage: "",
									proof: {
										by: "reviewer",
										at: Date.now(),
										round: now.round,
										pass,
										commit: seen.commit,
										checked,
										note: pass ? "" : findings.trim(),
									},
								},
								root,
							);
							if (pass) {
								await held.ops.set({ status: "done", doing: "" }, root);
								return taken("Recorded: passed. End your turn.");
							}
							if (now.round >= THREAD_REVIEW_ROUNDS) {
								const why = `The reviewer still objects after ${now.round} rounds:\n${findings.trim()}`;
								await held.ops.set(
									{ status: "needs", doing: "", report: `${now.report}\n\n${why}`.trim() },
									root,
								);
								return taken("Recorded: a person decides now. End your turn.");
							}
							await held.ops.set({ status: "working", doing: "" }, root);
							await send(root, now.session, findingsText(findings.trim()), { from: { as: "Reviewer" } });
							return taken("Recorded: sent back. End your turn.");
						});
					}),

				suggest: ({ suggestions }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return refused("Only a project's coordinator offers prompts.");
						await within(root, ProjectKind, part.space, part.project, (held) =>
							held.ops.set(
								{
									suggestions: suggestions.map((one, at) => ({
										id: `coordinator:${Date.now()}:${at}`,
										...one,
										thread: "",
										title: "",
									})),
								},
								root,
							),
						);
						return taken("Offered.");
					}),

				heard: ({ person }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role === "thread")
							await within(root, ThreadKind, part.space, part.thread, async (held) => {
								const now = held.fields();
								if (now.status !== "working") {
									// Put away and picked up again (also from the session's own chat): its scratch folder is made again.
									if (now.session !== "") await ensureThreadScratch(root, keep.value, part.space, now.session);
									await held.ops.set({ status: "working", doing: "" }, root);
								}
							});
						else if (part?.role === "coordinator")
							await (await root.get(ProjectThreads, {})).turn({ session, person }, root);
						if (part?.role === "coordinator" && person)
							await within(root, ProjectKind, part.space, part.project, (held) =>
								held.ops.set({ suggestions: [], activityAt: Date.now() }, root),
							);
						return null;
					}),

				patch: ({ at, text }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "thread") return refused("Only a project's thread reports changes.");
						const why = await (await root.get(ProjectThreads, {})).addPatch(
							{ thread: part.thread, at, text },
							root,
						);
						return why === "" ? taken() : refused(why);
					}),

				report: ({ needsAnswer, summary, pr, changes, checked, untested }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "thread") return refused("Only a project's thread reports.");
						return within(root, ThreadKind, part.space, part.thread, async (held) => {
							const now = held.fields();
							if (now.status === "stopped" || now.status === "resolved")
								return refused("This thread was stopped. End your turn.");
							const url = pr.trim();
							const pull = parsePr(url);
							if (url !== "" && pull === undefined)
								return refused(
									"Give the pull request's URL (https://github.com/owner/name/pull/1), or leave it empty.",
								);
							const { workflow } = now;
							// What the project wants of a change is held to here, and not left to the brief.
							if (!needsAnswer && now.type === "work") {
								const changed = (changes ?? NO_CHANGES).files > 0 || pull !== undefined;
								if (workflow.pullRequest && changed && pull === undefined)
									return refused(
										"This project wants its changes as a pull request: commit them on a branch, push, open one with `gh pr create`, wait for its checks, then report again with its URL.",
									);
								if (workflow.proof && changed && checked.length === 0)
									return refused(
										"This project wants proof: say in `checked` what you made sure of, how (the command or the steps) and what you saw.",
									);
								if (workflow.pullRequest && pull !== undefined) {
									const why = await handable(pull, url);
									if (why !== undefined) return refused(why);
									const gap = await visualGap(pull, url);
									if (gap !== undefined) return refused(visualRefusal(gap));
								}
							}
							// Another pull request than the one it had: that one's merge says nothing of it.
							if (url !== "" && url !== now.pr) await held.ops.track({ merged: false }, root);
							if (checked.length > 0 || pull !== undefined)
								await held.ops.track(
									{
										proof: {
											by: "thread",
											at: Date.now(),
											round: now.round + 1,
											pass: true,
											commit: "",
											checked,
											note: untested.trim(),
										},
									},
									root,
								);
							await held.ops.set(
								{
									status: needsAnswer ? "needs" : "done",
									doing: "",
									report: summary.trim(),
									...(url === "" ? {} : { pr: url }),
									...(changes === undefined ? {} : { changes }),
								},
								root,
							);
							return taken(
								workflow.review && pull !== undefined && !needsAnswer
									? "Recorded. End your turn now: a reviewer reads the pull request next, and findings come to you as a message."
									: "Recorded. End your turn now: the coordinator hears it then.",
							);
						});
					}),

				spent: (used, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role === "thread" || part?.role === "reviewer")
							await within(root, ThreadKind, part.space, part.thread, (held) => held.ops.spend(used, root));
						return null;
					}),

				ended: ({ said: words, failed }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "thread" && part?.role !== "reviewer") return null;
						const now = await within(root, ThreadKind, part.space, part.thread, async (held) => held.fields());
						// Only whoever has the thread in hand ends its turn: a reviewer that sent it back does not, and
						// neither does the thread while its pull request is read.
						const reviewing = now.stage === "reviewing";
						if (part.role === "reviewer" ? !reviewing && now.status === "working" : reviewing) return null;
						const verdict = part.role === "reviewer" && !reviewing;
						return (await root.get(ProjectThreads, {})).settle(
							{ thread: part.thread, said: verdict ? "" : words, failed: failed && part.role === "thread" },
							root,
						);
					}),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("rocket: a session's agents only"),
				),
		},
	);
}
