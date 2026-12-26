// Shared typed page view-model for Rocket tasks, derived directly from `TaskKind.contract` without `any`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { Activity, Attention, FileDiff, Mode, Proof, PullRead, TaskFields, Usage } from "../contract.ts";
import { standOf } from "../domain/task-view.ts";

/** Every readable state member Rocket subscribes to on a `TaskKind` hold. */
export const TASK_READ = [
	"goal",
	"repository",
	"model",
	"session",
	"reviewer",
	"status",
	"round",
	"pr",
	"note",
	"startedAt",
	"tokens",
	"micros",
	"endedAt",
	"waiting",
	"said",
	"doing",
	"quick",
	"proof",
	"request",
] as const;

export type TaskReadCap = {
	readonly diff: (args: Record<string, never>, ctx: Context) => Promise<readonly FileDiff[]>;
	readonly evidence: (
		args: { readonly id: string; readonly from: number },
		ctx: Context,
	) => Promise<{ readonly bytes: Uint8Array<ArrayBuffer>; readonly size: number }>;
	readonly pull: (args: Record<string, never>, ctx: Context) => Promise<PullRead>;
};

export type TaskEditCap = {
	readonly merge: (args: Record<string, never>, ctx: Context) => Promise<null>;
	readonly stop: (args: Record<string, never>, ctx: Context) => Promise<null>;
	readonly reply: (args: { readonly text: string }, ctx: Context) => Promise<null>;
};

export type TaskCan = {
	readonly read?: TaskReadCap;
	readonly edit?: TaskEditCap;
};

/** Snapshot of one held Rocket task on the page, including its live hold handle for `useAction(task.held)`. */
export type Task = Pick<
	TaskFields & Usage & Attention & Activity & Mode & Proof & { readonly request: string },
	(typeof TASK_READ)[number]
> & {
	readonly id: string;
	readonly can: TaskCan;
	/** Underlying Pi Roam held snapshot, passed to `useAction` to keep the hold alive during calls. */
	readonly held: unknown;
};

/** Whether the signed-in person can close this quick task right now. */
export const canCloseQuick = (task: Task): boolean =>
	task.quick && standOf(task) === "waiting" && task.can.edit !== undefined;
