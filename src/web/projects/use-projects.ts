// Live data of projects for the page: the list below a place, one project's settings thing, its threads, and the
// reader's pins. Every hook answers plain rows with stable identity, so a list renders only for what changed.

import type { ChildRow, Context, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useHeldEach, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useCallback, useMemo } from "react";
import type { FileDiff, PullRead } from "../../contract.ts";
import {
	type Connections,
	PinnedProjects,
	type ProjectFields,
	type ProjectHow,
	type ProjectId,
	type ProjectInput,
	ProjectKind,
	type ProjectMemory,
	type ProjectReach,
	type ProjectScheduleInput,
	ProjectSpace,
	type ProjectTriggers,
	type ThreadFields,
	type ThreadHow,
	type ThreadId,
	ThreadKind,
	type TriggerInput,
} from "../../project-contract.ts";

const CHILDREN = ["children"] as const;
const INFO = ["info"] as const;
const NOTHING = [] as const;

export type ProjectRow = { readonly space: WorkspaceId; readonly name: string };

/** The projects right below `place` the reader is let in on, by name; `undefined` while they load. */
export function useProjects(place: WorkspaceId): readonly ProjectRow[] | undefined {
	const hold = useWorkspace(place, CHILDREN);
	const rows = hold.kind === "ready" ? hold.held.data.children.rows : undefined;
	return useMemo(
		() =>
			rows
				?.filter((row: ChildRow) => row.kind === ProjectSpace.name && row.presence.kind === "present")
				.map((row: ChildRow) => ({ space: row.workspace, name: row.name }))
				.sort((a, b) => a.name.localeCompare(b.name)),
		[rows],
	);
}

const PROJECT_READ = [
	"icon",
	"color",
	"instructions",
	"repositories",
	"coordinator",
	"problem",
	"coordinatorModel",
	"threadModel",
	"owner",
	"createdAt",
	"activityAt",
	"suggestions",
	"workflow",
	"reviewerModel",
	"autoMemory",
	"notes",
	"connections",
	"schedules",
	"triggers",
	"triggerRuns",
] as const satisfies readonly (
	| keyof ProjectFields
	| keyof ProjectHow
	| keyof ProjectMemory
	| keyof ProjectReach
	| keyof ProjectTriggers
)[];

type ProjectEdit = {
	configure(
		change: Partial<Pick<ProjectFields, "icon" | "color" | "instructions" | "repositories" | "threadModel">>,
		ctx: Context,
	): Promise<null>;
	say(args: { readonly text: string }, ctx: Context): Promise<null>;
	dismiss(args: Record<string, never>, ctx: Context): Promise<null>;
	/** How its threads work and with which models; the coordinator's counts from its next answer. */
	tune(
		change: Partial<Pick<ProjectHow, "workflow" | "reviewerModel" | "autoMemory">> &
			Partial<Pick<ProjectFields, "coordinatorModel">>,
		ctx: Context,
	): Promise<null>;
	/** Writes a note, or `id`'s over. */
	remember(note: { readonly id?: string; readonly title: string; readonly body: string }, ctx: Context): Promise<null>;
	forget(args: { readonly id: string }, ctx: Context): Promise<null>;
	connect(connections: Connections, ctx: Context): Promise<null>;
	putSchedule(input: ProjectScheduleInput, ctx: Context): Promise<{ readonly id: string }>;
	dropSchedule(args: { readonly id: string }, ctx: Context): Promise<null>;
	runSchedule(args: { readonly id: string }, ctx: Context): Promise<{ readonly thread: string }>;
	putTrigger(input: TriggerInput, ctx: Context): Promise<{ readonly id: string }>;
	dropTrigger(args: { readonly id: string }, ctx: Context): Promise<null>;
};

export type Project = ProjectFields &
	Pick<ProjectHow, "workflow" | "reviewerModel" | "autoMemory"> &
	ProjectMemory &
	ProjectReach &
	ProjectTriggers & {
		readonly space: WorkspaceId;
		/** What the reader may do; undefined for one who may only read. */
		readonly edit: ProjectEdit | undefined;
		/** The hold, for `useAction`. */
		readonly held: unknown;
	};

/** The project at `space`: `loading`, `missing` (gone, archived, or not the reader's), or itself, live. */
export function useProject(space: WorkspaceId): Project | "loading" | "missing" {
	const listed = useThings(space, { kind: ProjectKind });
	const thing = listed.kind === "ready" ? (listed.rows[0]?.thing as ProjectId | undefined) : undefined;
	const hold = useHeld(
		ProjectKind.contract,
		thing === undefined ? undefined : { workspace: space, thing },
		PROJECT_READ,
	);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const project = useMemo(
		() =>
			held === undefined
				? undefined
				: ({ ...held.data, space, edit: held.can.edit as ProjectEdit | undefined, held } as unknown as Project),
		[held, space],
	);
	if (project !== undefined) return project;
	if (listed.kind === "unavailable" || listed.kind === "failed") return "missing";
	if (listed.kind === "ready" && thing === undefined) return "missing";
	return hold.kind === "unavailable" || hold.kind === "failed" ? "missing" : "loading";
}

/** A project's name as its place has it, and how to change it (undefined for one who may not). */
export function useProjectName(space: WorkspaceId): {
	readonly name: string;
	readonly rename: ((name: string, ctx: Context) => Promise<unknown>) | undefined;
	readonly held: unknown;
} {
	const hold = useWorkspace(space, INFO);
	const held = hold.kind === "ready" ? hold.held : undefined;
	return useMemo(() => {
		const rename = held?.can.rename;
		return {
			name: held?.data.info.name ?? "",
			rename: rename === undefined ? undefined : (name: string, ctx: Context) => rename.setName({ name }, ctx),
			held,
		};
	}, [held]);
}

const THREAD_READ = [
	"title",
	"brief",
	"type",
	"repository",
	"model",
	"owner",
	"session",
	"status",
	"doing",
	"report",
	"changes",
	"pr",
	"tokens",
	"micros",
	"startedAt",
	"updatedAt",
	"workflow",
	"stage",
	"reviewer",
	"round",
	"merged",
	"proof",
	"repositories",
] as const satisfies readonly (keyof ThreadFields | keyof ThreadHow | "repositories")[];

type ThreadEdit = {
	reply(args: { readonly text: string }, ctx: Context): Promise<null>;
	stop(args: Record<string, never>, ctx: Context): Promise<null>;
	resolve(args: Record<string, never>, ctx: Context): Promise<null>;
	/** Merges its pull request, and puts the thread away. */
	merge(args: Record<string, never>, ctx: Context): Promise<null>;
};

export type Thread = ThreadFields &
	ThreadHow & {
		readonly id: ThreadId;
		/** Every repository the thread works in; its `repository` first when it has one. */
		readonly repositories: readonly string[];
		readonly diff: ((args: Record<string, never>, ctx: Context) => Promise<readonly FileDiff[]>) | undefined;
		/** Its pull request as GitHub has it now. */
		readonly pull: ((args: Record<string, never>, ctx: Context) => Promise<PullRead>) | undefined;
		readonly edit: ThreadEdit | undefined;
		readonly held: unknown;
	};

/** The threads of the project at `space`, the last to change first; `undefined` while they load. */
export function useThreads(space: WorkspaceId): readonly Thread[] | undefined {
	const listed = useThings(space, { kind: ThreadKind });
	const rows = listed.kind === "ready" ? listed.rows : undefined;
	const params = useMemo(
		() => (rows ?? []).map((row) => ({ workspace: space, thing: row.thing as ThreadId })),
		[space, rows],
	);
	const holds = useHeldEach(ThreadKind.contract, params, THREAD_READ);
	return useMemo(() => {
		if (rows === undefined) return undefined;
		const threads: Thread[] = [];
		for (let at = 0; at < rows.length; at++) {
			const hold = holds[at];
			if (hold?.kind !== "ready") continue;
			threads.push({
				...hold.held.data,
				id: rows[at]!.thing as ThingId as ThreadId,
				diff: (hold.held.can.read as { diff?: Thread["diff"] } | undefined)?.diff,
				pull: (hold.held.can.read as { pull?: Thread["pull"] } | undefined)?.pull,
				edit: hold.held.can.edit as ThreadEdit | undefined,
				held: hold.held,
			} as unknown as Thread);
		}
		return threads.sort((a, b) => b.updatedAt - a.updatedAt);
	}, [rows, holds]);
}

/** The reader's pinned projects, in their own order, and how to pin, unpin and reorder them. */
export function usePins() {
	const [pins, set] = usePreference(PinnedProjects);
	const toggle = useCallback(
		(space: string, ctx: Context) =>
			set(pins.includes(space) ? pins.filter((one) => one !== space) : [...pins, space], ctx),
		[pins, set],
	);
	return useMemo(() => ({ pins, toggle, reorder: set }), [pins, toggle, set]);
}

/**
 * Makes, archives and removes projects below `place`; each undefined for one who may not. `held` is for `useAction`.
 */
export function useProjectsAt(place: WorkspaceId) {
	const hold = useWorkspace(place, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	return useMemo(() => {
		const make = held?.can.make;
		const move = held?.can.move;
		return {
			held,
			make:
				make === undefined
					? undefined
					: async (name: string, input: ProjectInput, ctx: Context): Promise<WorkspaceId> =>
							(await make.makeWorkspace({ kind: ProjectSpace.name, name, input }, ctx)).workspace,
			archive:
				move === undefined
					? undefined
					: (space: WorkspaceId, ctx: Context) => move.archiveWorkspace({ workspace: space, archived: true }, ctx),
			/** Deletes a project with everything in it, for good. */
			remove:
				move === undefined
					? undefined
					: (space: WorkspaceId, ctx: Context) => move.removeWorkspace({ workspace: space }, ctx),
		};
	}, [held]);
}

/** `useAction` on a held object kept as `unknown` in this file's rows. */
export const useActionOn = (held: unknown) => useAction(held as Parameters<typeof useAction>[0]);
