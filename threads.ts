// Grouping, status summaries, and active-session state for a project's threads list.

import type { Proof, Status } from "./contract.ts";
import { plain } from "./words.ts";

/** How a task stands for its person: its status, or `waiting` when it should be moving and its session stopped. */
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

export const standOf = (task: Pick<ThreadSummary, "status" | "waiting">): Stand =>
	task.waiting && (task.status === "working" || task.status === "reviewing") ? "waiting" : task.status;

/** A pull request's number, from its address. */
export const pullOf = (pr: string) => /\/pull\/(\d+)/.exec(pr)?.[1];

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

/** Single-line muted status summary shown beneath a thread's title; null for resolved rows or when empty. */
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
