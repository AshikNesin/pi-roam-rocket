// Rocket's contract: one kind, the task. A task is a goal for one GitHub repository, carried by one builder session
// to a reviewed pull request that a person merges.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";

/** The Rocket app (`rocket.app`). */
export const RocketApp = rocketPlugin.app("app");

/** How many times a reviewer sends a task back before a person decides. */
export const REVIEW_ROUNDS = 3;

/**
 * Where a task stands: `working` (the builder builds), `reviewing` (checks are green, a fresh reviewer reads the pull
 * request), `ready` (a person decides), `merged`, `stopped`.
 */
export const Status = oneOf("working", "reviewing", "ready", "merged", "stopped");
/** Where a task stands (see `Status`). */
export type Status = Static<typeof Status>;

const TaskState = {
	goal: str(),
	repository: str(),
	model: ModelChoiceOrNull,
	owner: str(),
	session: str(),
	reviewer: str(),
	status: Status,
	round: int(),
	pr: str(),
	note: str(),
	startedAt: int(),
};
/** A task's stored fields. */
export const TaskFields = obj(TaskState);
/** A task's stored fields (see `TaskFields`). */
export type TaskFields = Static<typeof TaskFields>;

/** One changed file of a pull request: its name and its diff as HTML for a shadow root (styles included, no script). */
export const FileDiff = obj({ name: str(), html: str() });
/** One changed file's drawn diff (see `FileDiff`). */
export type FileDiff = Static<typeof FileDiff>;

/** What a person gives: what to build, in which repository (owner/name), and optionally with which model. */
export const TaskInput = obj({
	goal: str({ min: 1, max: 20000 }),
	repository: str({ min: 3, max: 300 }),
	model: opt(ModelChoiceOrNull),
});
/** A task's make input (see `TaskInput`). */
export type TaskInput = Static<typeof TaskInput>;

/** A change to a task's fields, written by Rocket's own loop. */
export const TaskChange = obj({
	session: opt(str()),
	reviewer: opt(str()),
	status: opt(Status),
	round: opt(int()),
	pr: opt(str()),
	note: opt(str()),
});
/** A change to a task's fields (see `TaskChange`). */
export type TaskChange = Static<typeof TaskChange>;

/**
 * A task. Making one starts its builder session at once. People merge and stop; agents can do neither (their only way
 * forward is the `done` and `review` tools, which the server checks).
 */
export const TaskKind = rocketPlugin.thing("task", {
	version: 2,
	make: { atLeast: { people: editor, agents: admin } },
	state: TaskState,
	input: TaskInput,
	methods: {
		/** The pull request's diff, a file at a time, drawn by Diffs (diffs.com) on the server; none before there is one. */
		diff: method(obj({}), arr(FileDiff)),
		/** Merges the pull request of a ready task. */
		merge: method(obj({}), nul()),
		/** Stops the task's sessions. Writing to its builder in the chat picks it up again. */
		stop: method(obj({}), nul()),
		/** Rocket's own writes. */
		set: method(TaskChange, nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"goal",
				"repository",
				"model",
				"owner",
				"session",
				"reviewer",
				"status",
				"round",
				"pr",
				"note",
				"startedAt",
				"diff",
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "merge", "stop"],
			atLeast: { people: editor, agents: admin },
		},
		ops: { label: messages.message("tickOps"), gives: ["set"], atLeast: admin },
	},
});

/** A task's id. */
export type TaskId = IdOf<typeof TaskKind>;

/** What a tool call answers: whether it was taken, and what to do next. */
export const ToolAnswer = obj({ ok: bool(), message: str() });
/** A tool call's answer (see `ToolAnswer`). */
export type ToolAnswer = Static<typeof ToolAnswer>;

/**
 * What the two agent tools call. The task is found from the calling session (the admission), never from an argument:
 * a session can only move its own task.
 */
export const RocketRemote = rocketPlugin.remote("dispatch", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/** The builder: the pull request is open and its checks are green. */
		done: method(obj({ pr: str() }), ToolAnswer),
		/** The reviewer: the verdict, and the findings when it fails. */
		review: method(obj({ pass: bool(), findings: str() }), ToolAnswer),
	},
});
