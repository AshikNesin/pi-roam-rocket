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
import { Checked, Every, FileDiff, INSTRUCTIONS_MAX, PullRead, ToolAnswer } from "./contract.ts";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";

/** The longest instructions a project keeps (the same limit as Rocket's global instructions). */
export { INSTRUCTIONS_MAX };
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

/**
 * What a thread does besides the work itself. `pullRequest`: every change is handed over as one, its checks green.
 * `review`: a second agent reads the pull request first, and its findings go back to the thread. `proof`: a report says
 * what was checked. `merge`: `auto` merges by itself once all that passed (checks, and the review where there is one);
 * `ask` leaves it to a person.
 */
export const Workflow = obj({ pullRequest: bool(), review: bool(), proof: bool(), merge: oneOf("ask", "auto") });
/** What a thread does besides the work itself (see `Workflow`). */
export type Workflow = Static<typeof Workflow>;
/**
 * The workflows by name: what a coordinator picks for one thread, and what the page offers. `yolo` is `reviewed`
 * with `merge: "auto"`: the reviewer checks the change against its brief first, then it is merged by itself.
 */
export const Preset = oneOf("direct", "pull-request", "reviewed", "yolo");
export type Preset = Static<typeof Preset>;

/** The most notes a project keeps, and the longest a note's parts are. */
export const NOTES_MAX = 200;
export const NOTE_TITLE = 160;
export const NOTE_BODY = 8_000;
/** The most schedules a project keeps. */
export const SCHEDULES_MAX = 40;
/** The most GitHub triggers a project keeps, and how many recent trigger runs it remembers. */
export const TRIGGERS_MAX = 20;
export const TRIGGER_RUNS_MAX = 50;
/** How many times a reviewer sends a thread back before its person decides. */
export const THREAD_REVIEW_ROUNDS = 3;

/** Cross-project messaging switches: both sender's `canSend` and receiver's `canReceive` must be on. */
export const Connections = obj({ canSend: bool(), canReceive: bool() });
/** Cross-project messaging switches (see `Connections`). */
export type Connections = Static<typeof Connections>;

/** One scheduled thread on a project. */
export const ProjectSchedule = obj({
	id: str({ max: 64 }),
	title: str({ min: 1, max: 200 }),
	brief: str({ min: 1, max: 40_000 }),
	type: oneOf("work", "research"),
	every: Every,
	hours: int({ min: 1, max: 168 }),
	at: str({ max: 16 }),
	zone: str({ max: 80 }),
	enabled: bool(),
	nextAt: int(),
	lastAt: int(),
	lastThread: str({ max: 128 }),
	runs: int({ min: 0 }),
});
/** One scheduled thread on a project (see `ProjectSchedule`). */
export type ProjectSchedule = Static<typeof ProjectSchedule>;

/** What creates or edits a project schedule. */
export const ProjectScheduleInput = obj({
	id: opt(str({ max: 64 })),
	title: str({ min: 1, max: 200 }),
	brief: str({ min: 1, max: 40_000 }),
	type: opt(oneOf("work", "research")),
	every: Every,
	hours: opt(int({ min: 1, max: 168 })),
	at: opt(str({ max: 16 })),
	zone: opt(str({ max: 80 })),
	enabled: opt(bool()),
});
/** What creates or edits a project schedule (see `ProjectScheduleInput`). */
export type ProjectScheduleInput = Static<typeof ProjectScheduleInput>;

/** Cross-project connections and schedules; what v2 did not keep. */
export const ProjectReach = obj({ connections: Connections, schedules: arr(ProjectSchedule) });
export type ProjectReach = Static<typeof ProjectReach>;
/** The GitHub events a project trigger may act on. */
export const TriggerEvent = oneOf("issues", "issue_comment", "pull_request", "pull_request_review");
/** A GitHub event a trigger may act on (see `TriggerEvent`). */
export type TriggerEvent = Static<typeof TriggerEvent>;

/** What a matching trigger does: start a thread, or tell the project's coordinator. */
export const TriggerAction = oneOf("start-thread", "tell-coordinator");
/** What a matching trigger does (see `TriggerAction`). */
export type TriggerAction = Static<typeof TriggerAction>;

/** A trigger's optional workflow override; "" follows the project's workflow. */
export const TriggerWorkflow = oneOf("", "direct", "pull-request", "reviewed", "yolo");
/** A trigger's optional workflow override (see `TriggerWorkflow`). */
export type TriggerWorkflow = Static<typeof TriggerWorkflow>;

/** One per-project GitHub trigger: a matching webhook starts a thread or tells the coordinator. */
export const Trigger = obj({
	id: str({ max: 64 }),
	name: str({ min: 1, max: 120 }),
	enabled: bool(),
	/** `owner/name` from the App's installed repositories, or "" for any installed repository. */
	repository: str({ max: 300 }),
	event: TriggerEvent,
	/** An action filter such as "opened", "labeled" or "created"; "" for any. */
	action: str({ max: 64 }),
	/** Every label named here must be on the issue or pull request. */
	labels: arr(str({ max: 50 }), { max: 10 }),
	/** The issue/PR/comment/review author login to match; "" for any. */
	author: str({ max: 100 }),
	/** The pull request's head branch to match; "" for any. */
	branch: str({ max: 200 }),
	do: TriggerAction,
	type: oneOf("work", "research"),
	workflow: TriggerWorkflow,
	/** Optional title template; empty uses the default title. */
	title: str({ max: 200 }),
	/** Template for the thread brief (start-thread) or coordinator message (tell-coordinator). */
	brief: str({ max: 40_000 }),
	ignoreBots: bool(),
});
/** One per-project GitHub trigger (see `Trigger`). */
export type Trigger = Static<typeof Trigger>;

/** What creates or edits a project trigger. */
export const TriggerInput = obj({
	id: opt(str({ max: 64 })),
	name: str({ min: 1, max: 120 }),
	enabled: opt(bool()),
	repository: opt(str({ max: 300 })),
	event: TriggerEvent,
	action: opt(str({ max: 64 })),
	labels: opt(arr(str({ max: 50 }), { max: 10 })),
	author: opt(str({ max: 100 })),
	branch: opt(str({ max: 200 })),
	do: TriggerAction,
	type: opt(oneOf("work", "research")),
	workflow: opt(TriggerWorkflow),
	title: opt(str({ max: 200 })),
	brief: str({ min: 1, max: 40_000 }),
	ignoreBots: opt(bool()),
});
/** What creates or edits a project trigger (see `TriggerInput`). */
export type TriggerInput = Static<typeof TriggerInput>;

/** One recent trigger run: what fired, and what came of it. */
export const TriggerRun = obj({
	trigger: str({ max: 64 }),
	name: str({ max: 120 }),
	event: str({ max: 64 }),
	action: str({ max: 64 }),
	delivery: str({ max: 128 }),
	repo: str({ max: 300 }),
	outcome: oneOf("started", "told", "skipped", "error"),
	thread: str({ max: 128 }),
	reason: str({ max: 500 }),
	at: int({ min: 0 }),
});
/** One recent trigger run (see `TriggerRun`). */
export type TriggerRun = Static<typeof TriggerRun>;

/** What a project's triggers and their recent runs hold. */
export const ProjectTriggers = obj({
	triggers: arr(Trigger, { max: TRIGGERS_MAX }),
	triggerRuns: arr(TriggerRun, { max: TRIGGER_RUNS_MAX }),
});
/** A project's triggers and recent runs (see `ProjectTriggers`). */
export type ProjectTriggers = Static<typeof ProjectTriggers>;

/** Another project as the coordinator's `projects` tool lists it. */
export const ProjectSummary = obj({
	id: str(),
	name: str(),
	repositories: arr(str()),
	canReceive: bool(),
});
export type ProjectSummary = Static<typeof ProjectSummary>;

/** One thing a project remembers: who wrote it, and the thread it came from ("" for none). */
export const Note = obj({
	id: str({ max: 64 }),
	title: str({ min: 1, max: NOTE_TITLE }),
	body: str({ max: NOTE_BODY }),
	by: oneOf("person", "coordinator", "thread"),
	from: str({ max: 128 }),
	at: int(),
});
/** One thing a project remembers (see `Note`). */
export type Note = Static<typeof Note>;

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

/** How a project's threads work and with which models; what the first version did not keep. */
const ProjectHowState = {
	workflow: Workflow,
	/** The model reviewers start with; null for the thread's own. */
	reviewerModel: ModelChoiceOrNull,
	/** Whether the project's agents write notes themselves; people always may. */
	autoMemory: bool(),
	/** The sessions that review, newest last: their part in the project is another. */
	reviewers: arr(str()),
};
/** How a project's threads work (see `ProjectHowState`). */
export const ProjectHow = obj(ProjectHowState);
export type ProjectHow = Static<typeof ProjectHow>;
/** What a project remembers, the oldest first. */
export const ProjectMemory = obj({ notes: arr(Note) });
export type ProjectMemory = Static<typeof ProjectMemory>;

const PROJECT_READ_V1 = [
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
] as const;

/** Version 1: the project as it shipped. Kept as the base its later versions are made from. */
const ProjectKindV1 = rocketPlugin.thing("project", {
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
			gives: [...PROJECT_READ_V1],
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
/**
 * A project's one fixed thing: what it is told, what it works on, what it offers next. Version 2 adds how its threads
 * work, and what it remembers.
 */
const ProjectKindV2 = ProjectKindV1.evolve((e) =>
	e
		.addState("workflow", Workflow)
		.addState("reviewerModel", ModelChoiceOrNull)
		.addState("autoMemory", bool())
		.addState("reviewers", arr(str()))
		.addState("notes", arr(Note))
		/** Changes how threads work and with which models. The coordinator's takes effect at its next answer. */
		.addMethod(
			"tune",
			obj({
				workflow: opt(Workflow),
				coordinatorModel: opt(ModelChoiceOrNull),
				reviewerModel: opt(ModelChoiceOrNull),
				autoMemory: opt(bool()),
			}),
			nul(),
		)
		/** Writes a note as the calling person: a new one, or `id`'s over. */
		.addMethod(
			"remember",
			obj({
				id: opt(str({ max: 64 })),
				title: str({ min: 1, max: NOTE_TITLE }),
				body: str({ max: NOTE_BODY }),
			}),
			nul(),
		)
		.addMethod("forget", obj({ id: str({ max: 64 }) }), nul())
		/** Rocket's own writes: a note an agent keeps, and the sessions that review. */
		.addMethod("track", obj({ note: opt(Note), reviewer: opt(str()) }), nul())
		.changeTick("read", {
			gives: [...PROJECT_READ_V1, "workflow", "reviewerModel", "autoMemory", "reviewers", "notes"],
		})
		.changeTick("edit", { gives: ["read", "configure", "say", "dismiss", "tune", "remember", "forget"] })
		.changeTick("ops", { gives: ["set", "track", "forget"] }),
);
/**
 * Version 3 adds cross-project messaging switches (`connections`) and scheduled threads (`schedules`).
 */
const ProjectKindV3 = ProjectKindV2.evolve((e) =>
	e
		.addState("connections", Connections)
		.addState("schedules", arr(ProjectSchedule))
		/** Sets whether this project may message other projects, and whether they may message it. */
		.addMethod("connect", Connections, nul())
		/** Adds or updates a project schedule. */
		.addMethod("putSchedule", ProjectScheduleInput, obj({ id: str() }))
		/** Removes a project schedule by id. */
		.addMethod("dropSchedule", obj({ id: str({ max: 64 }) }), nul())
		/** Runs a project schedule right now, starting a thread and returning its id. */
		.addMethod("runSchedule", obj({ id: str({ max: 64 }) }), obj({ thread: str() }))
		.changeTick("read", {
			gives: [
				...PROJECT_READ_V1,
				"workflow",
				"reviewerModel",
				"autoMemory",
				"reviewers",
				"notes",
				"connections",
				"schedules",
			],
		})
		.changeTick("edit", {
			gives: [
				"read",
				"configure",
				"say",
				"dismiss",
				"tune",
				"remember",
				"forget",
				"connect",
				"putSchedule",
				"dropSchedule",
				"runSchedule",
			],
		})
		.changeTick("ops", { gives: ["set", "track", "forget", "putSchedule", "dropSchedule", "runSchedule"] }),
);
/**
 * Version 4 adds per-project GitHub triggers and their bounded recent run log (`triggers`, `triggerRuns`).
 */
export const ProjectKind = ProjectKindV3.evolve((e) =>
	e
		.addState("triggers", arr(Trigger, { max: TRIGGERS_MAX }))
		.addState("triggerRuns", arr(TriggerRun, { max: TRIGGER_RUNS_MAX }))
		/** Adds or updates a project GitHub trigger. */
		.addMethod("putTrigger", TriggerInput, obj({ id: str() }))
		/** Removes a project GitHub trigger by id. */
		.addMethod("dropTrigger", obj({ id: str({ max: 64 }) }), nul())
		/** Records one trigger run in the bounded recent activity log. */
		.addMethod("recordTrigger", TriggerRun, nul())
		.changeTick("read", {
			gives: [
				...PROJECT_READ_V1,
				"workflow",
				"reviewerModel",
				"autoMemory",
				"reviewers",
				"notes",
				"connections",
				"schedules",
				"triggers",
				"triggerRuns",
			],
		})
		.changeTick("edit", {
			gives: [
				"read",
				"configure",
				"say",
				"dismiss",
				"tune",
				"remember",
				"forget",
				"connect",
				"putSchedule",
				"dropSchedule",
				"runSchedule",
				"putTrigger",
				"dropTrigger",
			],
		})
		.changeTick("ops", {
			gives: [
				"set",
				"track",
				"forget",
				"putSchedule",
				"dropSchedule",
				"runSchedule",
				"putTrigger",
				"dropTrigger",
				"recordTrigger",
			],
		}),
);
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
	/** Extra `owner/name` repositories to clone alongside the primary one. */
	repositories: opt(Repositories),
	model: opt(ModelChoiceOrNull),
	/** Left out for the project's own workflow. */
	workflow: opt(Preset),
});
/** What starts a thread (see `ThreadInput`). */
export type ThreadInput = Static<typeof ThreadInput>;

/** What a thread, or the reviewer of its pull request, says it checked. */
export const ThreadProof = obj({
	by: oneOf("thread", "reviewer"),
	at: int(),
	round: int(),
	/** A reviewer's verdict; true for a thread. */
	pass: bool(),
	/** The commit a reviewer read; "" for a thread. */
	commit: str(),
	checked: arr(Checked),
	/** What a thread did not check, or what a reviewer wants changed; "" for nothing. */
	note: str(),
});
/** What a thread or its reviewer checked (see `ThreadProof`). */
export type ThreadProof = Static<typeof ThreadProof>;

/** How a thread's work is handed over; what the first version did not keep. */
const ThreadHowState = {
	/** The workflow it started with: a later change of the project's does not reach it. */
	workflow: Workflow,
	/** `reviewing` while a reviewer reads its pull request (its status is `working` then); "" otherwise. */
	stage: oneOf("", "reviewing"),
	/** The reviewer's session, the last one's once it ended; "" before the first. */
	reviewer: str(),
	/** How many reviews it had since a person or the coordinator last wrote to it. */
	round: int(),
	/** Whether its pull request is merged. */
	merged: bool(),
	proof: arr(ThreadProof),
};
/** How a thread's work is handed over (see `ThreadHowState`). */
export const ThreadHow = obj(ThreadHowState);
export type ThreadHow = Static<typeof ThreadHow>;

const THREAD_READ_V1 = [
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
] as const;

/** Version 1: the thread as it shipped. Kept as the base its later versions are made from. */
const ThreadKindV1 = rocketPlugin.thing("thread", {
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
			gives: [...THREAD_READ_V1],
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
/**
 * A thread: one piece of a project's work, in a session of its own. Version 2 adds the workflow: its review, its proof,
 * its pull request's live status, and merging it.
 */
const ThreadKindV2 = ThreadKindV1.evolve((e) =>
	e
		.addState("workflow", Workflow)
		.addState("stage", oneOf("", "reviewing"))
		.addState("reviewer", str())
		.addState("round", int())
		.addState("merged", bool())
		.addState("proof", arr(ThreadProof))
		/** Its pull request as GitHub has it now. */
		.addMethod("pull", obj({}), PullRead)
		/** Merges its pull request, as the calling person, and puts the thread away. */
		.addMethod("merge", obj({}), nul())
		/** Rocket's own writes. */
		.addMethod(
			"track",
			obj({
				stage: opt(oneOf("", "reviewing")),
				reviewer: opt(str()),
				round: opt(int()),
				merged: opt(bool()),
				proof: opt(ThreadProof),
			}),
			nul(),
		)
		.changeTick("read", {
			gives: [...THREAD_READ_V1, "workflow", "stage", "reviewer", "round", "merged", "proof", "pull"],
		})
		.changeTick("edit", { gives: ["read", "reply", "stop", "resolve", "merge"] })
		.changeTick("ops", { gives: ["set", "spend", "track"] }),
);
/** Version 3 adds extra repositories to clone alongside the primary one. */
export const ThreadKind = ThreadKindV2.evolve((e) =>
	e.addState("repositories", arr(str())).changeTick("read", {
		gives: [...THREAD_READ_V1, "workflow", "stage", "reviewer", "round", "merged", "proof", "pull", "repositories"],
	}),
);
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
	merged: bool(),
	/** Whether a reviewer reads its pull request now. */
	reviewing: bool(),
	updatedAt: int(),
});
/** A thread as the coordinator's tools answer it (see `ThreadRow`). */
export type ThreadRow = Static<typeof ThreadRow>;

/** What a project's sessions say to the server, each call checked against the calling session's role. */
export const ProjectRemote = rocketPlugin.remote("project-dispatch", {
	version: 4,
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
		/** Coordinator: merges a thread's pull request, where its workflow or its person's own words allow it. */
		merge: method(obj({ thread: str() }), ToolAnswer),
		/** Coordinator: lists other non-archived projects and whether they accept messages. */
		projects: method(obj({}), arr(ProjectSummary)),
		/** Coordinator: sends a message to another project's coordinator when both switches allow it. */
		messageProject: method(
			obj({ project: str({ min: 1, max: 128 }), text: str({ min: 1, max: 20_000 }) }),
			ToolAnswer,
		),
		/** Coordinator: creates or updates a scheduled thread on this project. */
		schedule: method(ProjectScheduleInput, obj({ ok: bool(), message: str(), id: str() })),
		/** Coordinator: lists this project's schedules. */
		schedules: method(obj({}), arr(ProjectSchedule)),
		/** Coordinator: removes a schedule on this project. */
		unschedule: method(obj({ id: str({ min: 1, max: 64 }) }), ToolAnswer),
		/** Coordinator: creates or updates a GitHub trigger on this project. */
		trigger: method(TriggerInput, obj({ ok: bool(), message: str(), id: str() })),
		/** Coordinator: lists this project's GitHub triggers. */
		triggers: method(obj({}), arr(Trigger)),
		/** Coordinator: removes a GitHub trigger on this project. */
		untrigger: method(obj({ id: str({ min: 1, max: 64 }) }), ToolAnswer),
		/** Any, while the project's agents may write notes: keeps one, or drops one. */
		remember: method(
			obj({ title: str({ min: 1, max: NOTE_TITLE }), body: str({ max: NOTE_BODY }) }),
			obj({ ok: bool(), message: str(), note: str() }),
		),
		forget: method(obj({ note: str() }), ToolAnswer),
		/** Reviewer: the verdict on `commit` of the pull request, what it checked, and the findings when it fails. */
		review: method(
			obj({
				pass: bool(),
				commit: str({ max: 64 }),
				checked: arr(Checked, { max: 40 }),
				findings: str({ max: 20_000 }),
			}),
			ToolAnswer,
		),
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
				checked: arr(Checked, { max: 40 }),
				untested: str({ max: 4000 }),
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
	/** Whether the pull request is merged, and what the thread noted for the project; missing from older reports. */
	readonly merged?: boolean;
	readonly learned?: string[];
}>("thread-report");

/** The coordinator's tools that a card is drawn for in its chat. */
export const START_THREAD = agentTool(ProjectKind.name, "start-thread");
export const MERGE_THREAD = agentTool(ProjectKind.name, "merge-thread");
export const REMEMBER = agentTool(ProjectKind.name, "remember");
export const TELL_THREAD = agentTool(ProjectKind.name, "tell-thread");
export const MESSAGE_PROJECT = agentTool(ProjectKind.name, "message-project");
export const SCHEDULE_THREAD = agentTool(ProjectKind.name, "schedule");

/** The projects a person pinned, by their place's id, in the person's own order. */
export const PinnedProjects = rocketPlugin.preference<string[]>("pinned-projects", {
	version: 1,
	schema: arr(str()),
	default: [],
});
