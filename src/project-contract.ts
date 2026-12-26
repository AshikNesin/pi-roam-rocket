// Projects' public contract: the place a project is (`rocket.space`), its one fixed settings thing (`rocket.project`),
// its threads (`rocket.thread`), the remote its sessions report through (`rocket.project-dispatch`), the entry a
// thread's report is drawn from, and each person's pins. Design: docs/projects-design.md.

import {
	admin,
	agentTool,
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
import { FileDiff, ToolAnswer } from "./contract.ts";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";

/** The longest instructions a project keeps. */
export const INSTRUCTIONS_MAX = 16_000;
/** The most repositories a project names; the first is its primary one. */
export const REPOSITORIES_MAX = 20;
/** The most suggestions shown at once. */
export const SUGGESTIONS_MAX = 4;
/** The most threads of one project that work at the same time: a coordinator can't start more until one ends. */
export const RUNNING_MAX = 8;
/** The largest patch a thread's changes are kept as, and the pieces it travels in (characters). */
export const PATCH_MAX = 2_000_000;
export const PATCH_PIECE = 200_000;

/** A project's icons, by name: the page draws each. */
export const PROJECT_ICONS = [
	"box",
	"rocket",
	"orbit",
	"chart",
	"book",
	"bolt",
	"flask",
	"globe",
	"heart",
	"pen",
] as const;
export const ProjectIcon = oneOf(...PROJECT_ICONS);
export type ProjectIcon = Static<typeof ProjectIcon>;
/** A project's colours, by name: the page maps each to its palette. */
export const PROJECT_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export const ProjectColor = oneOf(...PROJECT_COLORS);
export type ProjectColor = Static<typeof ProjectColor>;

/** A prompt offered above the coordinator's composer: one press sends `prompt` as the person. */
export const Suggestion = obj({
	id: str({ max: 64 }),
	label: str({ min: 1, max: 60 }),
	prompt: str({ min: 1, max: 2000 }),
	/** The thread it is about ("" for none), and that thread's title, to tell two alike apart. */
	thread: str({ max: 128 }),
	title: str({ max: 200 }),
});
/** A prompt offered above the coordinator's composer (see `Suggestion`). */
export type Suggestion = Static<typeof Suggestion>;

const Repositories = arr(str({ min: 3, max: 300 }), { max: REPOSITORIES_MAX });

/** What a person gives to make a project: everything but its name may be left out. */
export const ProjectInput = obj({
	icon: opt(ProjectIcon),
	color: opt(ProjectColor),
	instructions: opt(str({ max: INSTRUCTIONS_MAX })),
	repositories: opt(Repositories),
	coordinatorModel: opt(ModelChoiceOrNull),
	threadModel: opt(ModelChoiceOrNull),
});
/** What a person gives to make a project (see `ProjectInput`). */
export type ProjectInput = Static<typeof ProjectInput>;

/** A project: a place holding its settings, its coordinator's session, and its threads with their sessions. */
export const ProjectSpace = rocketPlugin.workspace("space", {
	leaf: false,
	make: { atLeast: editor },
	input: ProjectInput,
});

const ProjectState = {
	icon: ProjectIcon,
	color: ProjectColor,
	instructions: str(),
	repositories: arr(str()),
	/** The coordinator's session; "" for the moment before it is made. */
	coordinator: str(),
	/** Why there is no coordinator, "" when nothing is wrong. */
	problem: str(),
	coordinatorModel: ModelChoiceOrNull,
	/** The model new threads start with; null for Pi Roam's session defaults. */
	threadModel: ModelChoiceOrNull,
	owner: str(),
	createdAt: int(),
	/** When a person or a thread last said something here. */
	activityAt: int(),
	suggestions: arr(Suggestion),
};
/** A project's stored fields. */
export const ProjectFields = obj(ProjectState);
/** A project's stored fields (see `ProjectFields`). */
export type ProjectFields = Static<typeof ProjectFields>;

/** A project's one fixed thing: what it is told, what it works on, and what it offers next. */
export const ProjectKind = rocketPlugin.thing("project", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: ProjectState,
	methods: {
		/** Changes what is given; the rest stays. A new thread model counts from the next thread. */
		configure: method(
			obj({
				icon: opt(ProjectIcon),
				color: opt(ProjectColor),
				instructions: opt(str({ max: INSTRUCTIONS_MAX })),
				repositories: opt(Repositories),
				threadModel: opt(ModelChoiceOrNull),
			}),
			nul(),
		),
		/** Sends `text` to the coordinator as the calling person (a pressed suggestion), and clears the suggestions. */
		say: method(obj({ text: str({ min: 1, max: 20_000 }) }), nul()),
		/** Puts the suggestions away without sending one. */
		dismiss: method(obj({}), nul()),
		/** Rocket's own writes. */
		set: method(
			obj({
				coordinator: opt(str()),
				problem: opt(str()),
				activityAt: opt(int()),
				suggestions: opt(arr(Suggestion, { max: SUGGESTIONS_MAX })),
			}),
			nul(),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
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
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickProject"),
			for: "people",
			gives: ["read", "configure", "say", "dismiss"],
			atLeast: editor,
		},
		ops: { label: messages.message("tickOps"), gives: ["set"], atLeast: admin },
	},
	input: ProjectFields,
});
/** A project's settings thing. */
export type ProjectId = IdOf<typeof ProjectKind>;

/** `work` does what it was asked; `research` changes nothing and ends with a written report. */
export const ThreadType = oneOf("work", "research");
export type ThreadType = Static<typeof ThreadType>;

/**
 * Where a thread stands: `working`; `done`, its turn ended and it waits for the next message; `needs`, it asked
 * something or failed; `stopped` by a person or the coordinator; `resolved`, put away.
 */
export const ThreadStatus = oneOf("working", "done", "needs", "stopped", "resolved");
/** Where a thread stands (see `ThreadStatus`). */
export type ThreadStatus = Static<typeof ThreadStatus>;

/** What a thread changed in its own copy of the repository, counted by git. */
export const Changes = obj({ files: int({ min: 0 }), added: int({ min: 0 }), removed: int({ min: 0 }) });
/** What a thread changed (see `Changes`). */
export type Changes = Static<typeof Changes>;

const ThreadState = {
	title: str(),
	brief: str(),
	type: ThreadType,
	repository: str(),
	model: ModelChoiceOrNull,
	owner: str(),
	/** The thread's session; "" for the moment before it is made. */
	session: str(),
	status: ThreadStatus,
	/** What it is doing right now, in a few words; "" while it does not work. */
	doing: str(),
	/** Its latest report, whole; for research, the report itself. */
	report: str(),
	changes: Changes,
	pr: str(),
	tokens: int(),
	micros: int(),
	startedAt: int(),
	updatedAt: int(),
};
/** A thread's stored fields. */
export const ThreadFields = obj(ThreadState);
/** A thread's stored fields (see `ThreadFields`). */
export type ThreadFields = Static<typeof ThreadFields>;

/** What starts a thread: it is told only `brief` and the project's instructions. */
export const ThreadInput = obj({
	title: str({ min: 1, max: 200 }),
	brief: str({ min: 1, max: 40_000 }),
	type: opt(ThreadType),
	/** `owner/name`; left out for the project's primary repository, "" for none. */
	repository: opt(str({ max: 300 })),
	model: opt(ModelChoiceOrNull),
});
/** What starts a thread (see `ThreadInput`). */
export type ThreadInput = Static<typeof ThreadInput>;

/** A thread: one piece of a project's work, in a session of its own. */
export const ThreadKind = rocketPlugin.thing("thread", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: ThreadState,
	methods: {
		/** Its changes, a file at a time, drawn on the server: its pull request's, else its own copy's. */
		diff: method(obj({}), arr(FileDiff)),
		/** Writes to it: queued behind a running turn. Picks a finished, stopped or resolved thread up again. */
		reply: method(obj({ text: str({ min: 1, max: 40_000 }) }), nul()),
		stop: method(obj({}), nul()),
		resolve: method(obj({}), nul()),
		/** Rocket's own writes. */
		set: method(
			obj({
				session: opt(str()),
				status: opt(ThreadStatus),
				doing: opt(str()),
				report: opt(str()),
				changes: opt(Changes),
				pr: opt(str()),
			}),
			nul(),
		),
		/** Adds one model response's tokens and cost. */
		spend: method(obj({ tokens: int({ min: 0 }), micros: int({ min: 0 }), doing: opt(str({ max: 300 })) }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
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
				"diff",
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickThread"),
			for: "people",
			gives: ["read", "reply", "stop", "resolve"],
			atLeast: editor,
		},
		ops: { label: messages.message("tickOps"), gives: ["set", "spend"], atLeast: admin },
	},
	input: ThreadInput,
});
/** A thread's id. */
export type ThreadId = IdOf<typeof ThreadKind>;

/** A thread as the coordinator's tools answer it. */
export const ThreadRow = obj({
	id: str(),
	title: str(),
	type: ThreadType,
	status: ThreadStatus,
	repository: str(),
	report: str(),
	changes: Changes,
	pr: str(),
	updatedAt: int(),
});
/** A thread as the coordinator's tools answer it (see `ThreadRow`). */
export type ThreadRow = Static<typeof ThreadRow>;

/** What a project's sessions say to the server, each call checked against the calling session's role. */
export const ProjectRemote = rocketPlugin.remote("project-dispatch", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/** Coordinator: starts a thread. */
		start: method(ThreadInput, obj({ ok: bool(), message: str(), thread: str() })),
		/** Coordinator: the project's threads, newest first, each report cut short. */
		threads: method(obj({}), arr(ThreadRow)),
		/** Coordinator: one thread with its whole latest report. */
		thread: method(obj({ thread: str() }), obj({ ok: bool(), message: str(), found: arr(ThreadRow, { max: 1 }) })),
		/** Coordinator: writes to a thread, stops one, or puts one away. */
		tell: method(obj({ thread: str(), text: str({ min: 1, max: 40_000 }) }), ToolAnswer),
		stop: method(obj({ thread: str() }), ToolAnswer),
		resolve: method(obj({ thread: str() }), ToolAnswer),
		/** Coordinator: what to offer its person next, in place of what is offered now. */
		suggest: method(
			obj({
				suggestions: arr(obj({ label: str({ min: 1, max: 60 }), prompt: str({ min: 1, max: 2000 }) }), {
					max: SUGGESTIONS_MAX,
				}),
			}),
			ToolAnswer,
		),
		/**
		 * Any: a message starts a turn. A thread works again; what a coordinator offered is out of date once a person
		 * wrote.
		 */
		heard: method(obj({ person: bool() }), nul()),
		/** Thread: a piece of the patch its next report names, in order. */
		patch: method(obj({ at: int({ min: 0 }), text: str({ max: PATCH_PIECE }) }), ToolAnswer),
		/** Thread: how it went. Its coordinator hears it when the turn ends. */
		report: method(
			obj({
				needsAnswer: bool(),
				summary: str({ min: 1, max: 40_000 }),
				pr: str({ max: 1000 }),
				changes: opt(Changes),
			}),
			ToolAnswer,
		),
		/** Any: one model response's tokens and cost, and what it is doing. */
		spent: method(obj({ tokens: int({ min: 0 }), micros: int({ min: 0 }), doing: opt(str({ max: 300 })) }), nul()),
		/** Any: its turn ended, with these last words; `failed` when it ended without an answer. */
		ended: method(obj({ said: str({ max: 40_000 }), failed: bool() }), nul()),
	},
});

/** A thread's report as the coordinator's chat draws it. */
export const ReportEntry = rocketPlugin.entry<{
	readonly thread: string;
	readonly title: string;
	readonly status: ThreadStatus;
	readonly summary: string;
	readonly changes: Changes;
	readonly pr: string;
}>("thread-report");

/** The coordinator's tools that a card is drawn for in its chat. */
export const START_THREAD = agentTool(ProjectKind.name, "start-thread");
export const TELL_THREAD = agentTool(ProjectKind.name, "tell-thread");

/** The projects a person pinned, by their place's id, in the person's own order. */
export const PinnedProjects = rocketPlugin.preference<string[]>("pinned-projects", {
	version: 1,
	schema: arr(str()),
	default: [],
});
