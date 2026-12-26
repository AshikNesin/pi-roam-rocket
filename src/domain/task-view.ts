// Unified pure task presentation helpers: status/stand classification, labels, repository normalization, relative time,
// and project thread grouping. Single source of truth across sidebar, palette, board, home, inbox, and project views.

import type { Proof, Status } from "../contract.ts";
import { plain } from "./words.ts";

/** How a task stands for its person: its stored status, or `waiting` when an active session paused for input. */
export type Stand = Status | "waiting";

export type ThreadSummary = {
	readonly status: Status;
	readonly waiting: boolean;
	readonly session: string;
	readonly reviewer: string;
	readonly doing: string;
	readonly note: string;
	readonly said: string;
	readonly round: number;
	readonly quick: boolean;
	readonly proof: Proof["proof"];
};

/** Effective stand of a task. Only `working` and `reviewing` tasks can be in the `waiting` stand. */
export const standOf = (task: Pick<ThreadSummary, "status" | "waiting">): Stand =>
	task.waiting && (task.status === "working" || task.status === "reviewing") ? "waiting" : task.status;

/** Whether a task currently requires a person's decision or reply. */
export const needsPerson = (task: Pick<ThreadSummary, "status" | "waiting">): boolean => {
	const stand = standOf(task);
	return stand === "ready" || stand === "waiting" || stand === "stopped";
};

/** Whether a task is actively running without waiting for a person. */
export const isMoving = (task: Pick<ThreadSummary, "status" | "waiting">): boolean => {
	const stand = standOf(task);
	return stand === "working" || stand === "reviewing";
};

const STAND_LABELS: Readonly<Record<Stand, string>> = {
	waiting: "Waiting on you",
	working: "Building",
	reviewing: "In review",
	ready: "Ready for you",
	merged: "Merged",
	stopped: "Stopped",
};

const QUICK_STAND_LABELS: Readonly<Partial<Record<Stand, string>>> = {
	working: "Working",
	waiting: "Your turn",
	merged: "Done",
};

/** Human-readable status label for a task, accounting for quick-task wording. */
export const labelOf = (task: Pick<ThreadSummary, "status" | "waiting" | "quick">): string => {
	const stand = standOf(task);
	return (task.quick ? QUICK_STAND_LABELS[stand] : undefined) ?? STAND_LABELS[stand];
};

/** Normalizes a repository input (`owner/name` or GitHub URL) to `owner/name`; returns `undefined` if invalid. */
export function repositoryOf(given: string): string | undefined {
	const repository = given
		.trim()
		.replace(/^https?:\/\/github\.com\//, "")
		.replace(/(\.git|\/)$/, "");
	return /^[\w.-]+\/[\w.-]+$/.test(repository) ? repository : undefined;
}

/** First line of a task's goal, used as its title and session name. */
export const titleOf = (goal: string): string => goal.trim().split("\n")[0] ?? "";

/** Short repository name (`shop` for `acme/shop`, `Scratch` for `""`). */
export const nameOf = (repository: string): string =>
	repository === "" ? "Scratch" : (repository.split("/")[1] ?? repository);

/** Pull request number extracted from its URL, if present. */
export const pullOf = (pr: string): string | undefined => /\/pull\/(\d+)/.exec(pr)?.[1];

/** Compact relative age: "now", "5m", "3h", "2d". */
export function ago(at: number, now = Date.now()): string {
	const minutes = Math.max(0, Math.round((now - at) / 60_000));
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
	return `${Math.round(minutes / (60 * 24))}d`;
}

export type ThreadGroupKey = "ready" | "working" | "idle" | "resolved";

export type ThreadGroup<T> = {
	readonly key: ThreadGroupKey;
	readonly title: string;
	readonly tasks: readonly T[];
};

const PROJECT_THREAD_GROUPS: readonly {
	readonly key: ThreadGroupKey;
	readonly title: string;
	readonly has: readonly Stand[];
}[] = [
	{ key: "ready", title: "Ready for review", has: ["ready"] },
	{ key: "working", title: "Working", has: ["working", "reviewing"] },
	{ key: "idle", title: "Idle", has: ["waiting", "stopped"] },
	{ key: "resolved", title: "Resolved", has: ["merged"] },
];

/** Groups a project's threads into collapsible status buckets, omitting empty groups. */
export function projectThreadGroups<T extends Pick<ThreadSummary, "status" | "waiting">>(
	tasks: readonly T[],
): readonly ThreadGroup<T>[] {
	return PROJECT_THREAD_GROUPS.map((group) => ({
		key: group.key,
		title: group.title,
		tasks: tasks.filter((task) => group.has.includes(standOf(task))),
	})).filter((group) => group.tasks.length > 0);
}

/** Whether a thread currently has an active, attached agent session. */
export function hasActiveSession(task: Pick<ThreadSummary, "status" | "waiting" | "session" | "reviewer">): boolean {
	const stand = standOf(task);
	return (
		(task.session !== "" || task.reviewer !== "") &&
		(stand === "working" || stand === "reviewing" || stand === "waiting")
	);
}

function firstLine(text: string): string {
	for (const line of plain(text).split("\n")) {
		const trimmed = line.trim();
		if (trimmed !== "") return trimmed;
	}
	return "";
}

/** Single-line muted status summary shown beneath a thread's title; `null` for resolved rows or when empty. */
export function threadSubtitle(
	task: Pick<ThreadSummary, "status" | "waiting" | "doing" | "note" | "said" | "round" | "quick" | "proof">,
): { readonly text: string; readonly live: boolean } | null {
	const stand = standOf(task);
	if (stand === "merged") return null;
	if (stand === "working" || stand === "reviewing") {
		if (task.doing !== "") return { text: task.doing, live: true };
		if (stand === "reviewing")
			return { text: task.round > 1 ? `In review · round ${task.round}` : "In review", live: false };
		const note = firstLine(task.note);
		if (note !== "") return { text: note, live: false };
		if (task.round > 0) return { text: `Fixing review round ${task.round}`, live: false };
		return null;
	}
	if (stand === "ready") {
		const note = firstLine(task.note);
		if (note !== "") return { text: note, live: false };
		const said = firstLine(task.said);
		if (said !== "") return { text: said, live: false };
		const last = task.proof.at(-1);
		if (last?.by === "reviewer" && last.pass) {
			return {
				text: last.github.length > 0 ? "Checks green · review passed" : "Review passed · ready to merge",
				live: false,
			};
		}
		return null;
	}
	if (stand === "waiting") {
		const said = firstLine(task.said);
		if (said !== "") return { text: said, live: false };
		return { text: task.quick ? "Your turn" : "Waiting on you", live: false };
	}
	const note = firstLine(task.note);
	return { text: note !== "" ? note : "Stopped", live: false };
}
