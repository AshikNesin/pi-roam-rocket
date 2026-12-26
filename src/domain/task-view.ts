// Unified pure task presentation helpers: status/stand classification, labels, repository normalization, and relative
// time. Single source of truth across sidebar, palette, board, home, and inbox views.

import type { Status } from "../contract.ts";

/** How a task stands for its person: its stored status, or `waiting` when an active session paused for input. */
export type Stand = Status | "waiting";

type TaskStand = { readonly status: Status; readonly waiting: boolean };

/** Effective stand of a task. Only `working` and `reviewing` tasks can be in the `waiting` stand. */
export const standOf = (task: TaskStand): Stand =>
	task.waiting && (task.status === "working" || task.status === "reviewing") ? "waiting" : task.status;

/** Whether a task currently requires a person's decision or reply. */
export const needsPerson = (task: TaskStand): boolean => {
	const stand = standOf(task);
	return stand === "ready" || stand === "waiting" || stand === "stopped";
};

/** Whether a task is actively running without waiting for a person. */
export const isMoving = (task: TaskStand): boolean => {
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
export const labelOf = (task: TaskStand & { readonly quick: boolean }): string => {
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
