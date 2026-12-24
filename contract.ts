// The rocket plugin's contract: the launchpad (the factory place), projects, tasks, runs, misses, the merge request,
// the CI entry kind and the remote object the run session's agents' tools call.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";

/** The rocket app (`rocket.app`). */
export const RocketApp = rocketPlugin.app("app");

/** A project's repository (owner/name). */
export const RepoName = str({ max: 300 });
/** A project's sandbox machine id. */
export const MachineName = str({ max: 200 });
/** A task's title / goal. */
export const Goal = str({ max: 20000 });
/** One observable done-when check. */
export const Check = str({ max: 2000 });

/** A run's station. */
export const Station = oneOf("spec", "implement", "self-verify", "gates", "review", "human-gate", "merged", "stopped");
export type Station = Static<typeof Station>;

/** A risk tier: what attention a PR gets. */
export const Tier = oneOf("low", "medium", "high");
export type Tier = Static<typeof Tier>;

/** A run's outcome. */
export const Outcome = oneOf("running", "awaiting-human", "merged", "stopped", "reverted");
export type Outcome = Static<typeof Outcome>;

/** The launchpad: the factory place. Opens with the Rocket app. */
export const Launchpad = rocketPlugin.workspace("launchpad", {
	leaf: false,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
});

// ---- Project ----------------------------------------------------------------------------------------------------

const ProjectState = {
	repository: RepoName,
	machine: MachineName,
	folder: str(),
	model: ModelChoiceOrNull,
	protectedPaths: arr(str()),
	rulesPath: str(),
	allowHost: bool(),
};
/** A project's stored fields. */
export const ProjectFields = obj(ProjectState);
/** A project's stored fields (see `ProjectFields`). */
export type ProjectFields = Static<typeof ProjectFields>;

/** A project's make input. */
export const ProjectInput = obj({
	repository: RepoName,
	machine: MachineName,
	folder: opt(str()),
	model: opt(ModelChoiceOrNull),
	protectedPaths: opt(arr(str())),
	rulesPath: opt(str()),
	allowHost: opt(bool()),
});
/** A project's make input (see `ProjectInput`). */
export type ProjectInput = Static<typeof ProjectInput>;

/**
 * A project: its repository, sandbox machine, model and high-tier paths. Its name is the project tag on every task.
 * People at Editor make one; agents never do.
 */
export const ProjectKind = rocketPlugin.thing("project", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: ProjectState,
	input: ProjectInput,
	methods: {
		update: method(
			obj({
				repository: opt(RepoName),
				machine: opt(MachineName),
				folder: opt(str()),
				model: opt(ModelChoiceOrNull),
				protectedPaths: opt(arr(str())),
				rulesPath: opt(str()),
				allowHost: opt(bool()),
			}),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["repository", "machine", "folder", "model", "protectedPaths", "rulesPath", "allowHost"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "update"],
			atLeast: { people: editor, agents: admin },
		},
	},
});

/** A project's id. */
export type ProjectId = IdOf<typeof ProjectKind>;
/** A project's id as a schema. */
export const ProjectId = str<ProjectId>();

// ---- Task -------------------------------------------------------------------------------------------------------

const TaskState = {
	goal: Goal,
	doneWhen: arr(Check),
	outOfScope: str(),
	project: ProjectId,
	projectName: str(),
	repository: str(),
	owner: str(),
	status: oneOf("queued", "active", "done", "stopped"),
	tier: str(),
};
/** A task's stored fields. */
export const TaskFields = obj(TaskState);
/** A task's stored fields (see `TaskFields`). */
export type TaskFields = Static<typeof TaskFields>;

/** A task's make input: a goal, 1 to 3 done-when checks and an out-of-scope line. */
export const TaskInput = obj({
	goal: Goal,
	doneWhen: arr(Check, { max: 3 }),
	outOfScope: str({ max: 2000 }),
	project: ProjectId,
	owner: opt(PersonId),
});
/** A task's make input (see `TaskInput`). */
export type TaskInput = Static<typeof TaskInput>;

/**
 * A task: the unit of intent. Its done-when checks (1 to 3) are the contract: agents may never edit them.
 */
export const TaskKind = rocketPlugin.thing("task", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: TaskState,
	input: TaskInput,
	methods: {
		/** Starts a run for this queued task now (the queue timer does the same). */
		startRun: method(obj({}), obj({ run: str() })),
		/** Cancels a queued task. */
		cancel: method(obj({}), nul()),
		/** Requeues a stopped task. */
		requeue: method(obj({}), nul()),
		/** Moves the task to `status` (Rocket's own loop does this). */
		setStatus: method(obj({ status: oneOf("queued", "active", "done", "stopped") }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["goal", "doneWhen", "outOfScope", "project", "projectName", "repository", "owner", "status", "tier"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "cancel", "requeue", "setStatus"],
			atLeast: { people: editor, agents: admin },
		},
		start: {
			label: messages.message("tickStart"),
			gives: ["read", "startRun"],
			atLeast: { people: editor, agents: admin },
		},
	},
});

/** A task's id. */
export type TaskId = IdOf<typeof TaskKind>;
/** A task's id as a schema. */
export const TaskId = str<TaskId>();

// ---- Run --------------------------------------------------------------------------------------------------------

/** One done-when check's observed result. */
export const CheckEvidence = obj({ index: int({ min: 0 }), observed: str() });
/** One observed result (see `CheckEvidence`). */
export type CheckEvidence = Static<typeof CheckEvidence>;
/** One command the agent ran and its output. */
export const CommandEvidence = obj({ command: str(), output: str() });
/** One command (see `CommandEvidence`). */
export type CommandEvidence = Static<typeof CommandEvidence>;
/** One review finding: fixed or answered in its `answer` (empty: still open). */
export const Finding = obj({ round: int(), title: str(), detail: str(), answer: str() });
/** One review finding (see `Finding`). */
export type Finding = Static<typeof Finding>;

const RunState = {
	task: TaskId,
	project: ProjectId,
	projectName: str(),
	title: str(),
	repository: str(),
	owner: str(),
	session: str(),
	reviewerSession: str(),
	machine: str(),
	model: str(),
	station: Station,
	round: int(),
	failedRounds: int(),
	reviewRound: int(),
	restated: arr(str()),
	stamp: str(),
	checkEvidence: arr(CheckEvidence),
	commands: arr(CommandEvidence),
	screenshots: arr(str()),
	files: arr(str()),
	tier: Tier,
	tierRaisedBy: str(),
	pr: str(),
	prNumber: int(),
	headSha: str(),
	ci: oneOf("none", "pending", "passed", "failed"),
	ciUrl: str(),
	findings: arr(Finding),
	outcome: Outcome,
	awaiting: bool(),
	cost: num(),
	changesOpened: bool(),
	revertedAt: int(),
	startedAt: int(),
	endedAt: int(),
	stopReason: str(),
};
/** A run's stored fields. */
export const RunFields = obj(RunState);
/** A run's stored fields (see `RunFields`). */
export type RunFields = Static<typeof RunFields>;

/** A run's initial state, made with its task. */
export const RunInput = obj({
	task: TaskId,
	project: ProjectId,
	projectName: str(),
	title: str(),
	repository: str(),
	owner: str(),
	machine: str(),
	model: str(),
	startedAt: int(),
});
/** A run's make input (see `RunInput`). */
export type RunInput = Static<typeof RunInput>;

/**
 * A run: one task carried through the seven stations by one Pi Roam session. Its station, round, evidence, tier and
 * outcome live here; the run page draws them.
 */
export const RunKind = rocketPlugin.thing("run", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: RunState,
	input: RunInput,
	methods: {
		attachSession: method(obj({ session: str() }), nul()),
		restate: method(obj({ checks: arr(str()) }), nul()),
		evidenceCheck: method(obj({ index: int({ min: 0 }), observed: str() }), nul()),
		evidenceCommand: method(obj({ command: str(), output: str() }), nul()),
		evidenceScreenshot: method(obj({ path: str() }), nul()),
		selfVerified: method(obj({ summary: str() }), nul()),
		openPr: method(
			obj({
				url: str(),
				number: int(),
				sha: str(),
				branch: str(),
				files: arr(str()),
				tier: Tier,
				by: str(),
			}),
			nul(),
		),
		raiseTier: method(obj({ tier: Tier, by: str() }), nul()),
		ciResult: method(obj({ status: oneOf("passed", "failed"), url: str() }), nul()),
		startReview: method(obj({ session: str() }), nul()),
		reviewResult: method(
			obj({ verdict: oneOf("pass", "fail"), findings: arr(obj({ title: str(), detail: str() })) }),
			nul(),
		),
		answerFinding: method(obj({ index: int({ min: 0 }), answer: str() }), nul()),
		parkMerge: method(obj({}), nul()),
		mergeDenied: method(obj({}), nul()),
		merged: method(obj({}), nul()),
		revert: method(obj({}), nul()),
		stop: method(obj({ reason: str() }), nul()),
		markChangesOpened: method(obj({}), nul()),
		failRound: method(obj({ reason: str() }), obj({ stopped: bool() })),
		reopen: method(obj({ reason: str() }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"task",
				"project",
				"projectName",
				"title",
				"repository",
				"owner",
				"session",
				"reviewerSession",
				"machine",
				"model",
				"station",
				"round",
				"failedRounds",
				"reviewRound",
				"restated",
				"stamp",
				"checkEvidence",
				"commands",
				"screenshots",
				"files",
				"tier",
				"tierRaisedBy",
				"pr",
				"prNumber",
				"headSha",
				"ci",
				"ciUrl",
				"findings",
				"outcome",
				"awaiting",
				"cost",
				"changesOpened",
				"revertedAt",
				"startedAt",
				"endedAt",
				"stopReason",
			],
			atLeast: viewer,
		},
		control: {
			label: messages.message("tickControl"),
			gives: ["read", "revert", "markChangesOpened"],
			atLeast: { people: editor, agents: admin },
		},
		// Rocket's own loop writes the run's state (the server is granted every tick; nobody else is Admin here).
		ops: {
			label: messages.message("tickControl"),
			gives: [
				"attachSession",
				"restate",
				"evidenceCheck",
				"evidenceCommand",
				"evidenceScreenshot",
				"selfVerified",
				"openPr",
				"raiseTier",
				"ciResult",
				"startReview",
				"reviewResult",
				"answerFinding",
				"parkMerge",
				"mergeDenied",
				"merged",
				"revert",
				"stop",
				"markChangesOpened",
				"failRound",
				"reopen",
			],
			atLeast: admin,
		},
	},
});

/** A run's id. */
export type RunId = IdOf<typeof RunKind>;
/** A run's id as a schema. */
export const RunId = str<RunId>();

// ---- Miss -------------------------------------------------------------------------------------------------------

/** The levels a constraint can take, highest workable first. */
export const MissLevel = oneOf("architecture", "types", "lint", "test", "prose");
/** A constraint's level (see `MissLevel`). */
export type MissLevel = Static<typeof MissLevel>;

const MissState = {
	sourceRun: RunId,
	whatWentWrong: str(),
	level: MissLevel,
	constraintTask: str(),
	proof: str(),
	status: oneOf("open", "constraint-made", "resolved"),
};
/** A miss's stored fields. */
export const MissFields = obj(MissState);
/** A miss's stored fields (see `MissFields`). */
export type MissFields = Static<typeof MissFields>;

/** A miss's make input. */
export const MissInput = obj({
	sourceRun: RunId,
	whatWentWrong: str({ min: 1, max: 4000 }),
	level: opt(MissLevel),
});
/** A miss's make input (see `MissInput`). */
export type MissInput = Static<typeof MissInput>;

/**
 * A miss: what went wrong after a merge (or a revert). Each asks for a constraint at the highest workable level, and
 * the constraint ships as a normal task.
 */
export const MissKind = rocketPlugin.thing("miss", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	state: MissState,
	input: MissInput,
	methods: {
		setLevel: method(obj({ level: MissLevel }), nul()),
		constrain: method(
			obj({ goal: Goal, doneWhen: arr(Check, { min: 1, max: 3 }), outOfScope: str({ min: 1, max: 2000 }) }),
			obj({ task: TaskId }),
		),
		prove: method(obj({ proof: str({ min: 1, max: 4000 }) }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["sourceRun", "whatWentWrong", "level", "constraintTask", "proof", "status"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setLevel", "constrain", "prove"],
			atLeast: { people: editor, agents: admin },
		},
	},
});

/** A miss's id. */
export type MissId = IdOf<typeof MissKind>;
/** A miss's id as a schema. */
export const MissId = str<MissId>();

// ---- Requests and entries ---------------------------------------------------------------------------------------

/** A merge request's input: what the person sees in the run page and Inbox. */
export const MergeRequestInput = obj({
	run: RunId,
	task: str(),
	tier: Tier,
	checks: arr(str()),
	pr: str(),
	prNumber: int(),
	round: int(),
	stamp: str(),
});
/** A merge request's input (see `MergeRequestInput`). */
export type MergeRequestInput = Static<typeof MergeRequestInput>;

/** A merge request's answer: allow or send back, with a comment (sent into the session). */
export const MergeAnswer = obj({ allow: bool(), comment: str() });
/** A merge request's answer (see `MergeAnswer`). */
export type MergeAnswer = Static<typeof MergeAnswer>;

/**
 * The human gate: raised from the parked merge call. A person answers with allow (merge) or send back (a review
 * comment posted into the run session). Agents can never answer it.
 */
export const MergeRequest = rocketPlugin.request("merge", {
	version: 1,
	input: MergeRequestInput,
	answer: MergeAnswer,
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("mergeRequestTitle"),
	describe: (input) => `${input.task} · ${input.tier} tier · PR #${input.prNumber}`,
	waiting: "Waiting for a person to decide",
});

/** A CI card posted into a run's transcript. */
export const CiEntry = rocketPlugin.entry<{ status: string; url: string }>("ci");

/** What starting a run or a review needs; the remote object used by the run session's agents' tools. */
export const EmptyAnswer = obj({ ok: bool() });

/** What the gate checks answer. */
export const GateAnswer = obj({ action: oneOf("allow", "park", "block"), reason: str() });
/** A gate's decision (see `GateAnswer`). */
export type GateAnswer = Static<typeof GateAnswer>;

/** What the merge gate needs to raise its request. */
export const MergeGateAnswer = obj({
	action: oneOf("allow", "park", "block"),
	reason: str(),
	input: opt(MergeRequestInput),
});
/** The merge gate's decision (see `MergeGateAnswer`). */
export type MergeGateAnswer = Static<typeof MergeGateAnswer>;

/** What a tool's call asks of the server: the calling session is taken from the admission, never the args. */
export const RocketRemote = rocketPlugin.remote("dispatch", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		restate: method(obj({ run: RunId, checks: arr(str()) }), nul()),
		recordCheck: method(obj({ run: RunId, index: int({ min: 0 }), observed: str() }), nul()),
		recordCommand: method(obj({ run: RunId, command: str(), output: str() }), nul()),
		recordScreenshot: method(obj({ run: RunId, path: str() }), nul()),
		selfVerified: method(obj({ run: RunId, summary: str() }), nul()),
		gateOpenPr: method(obj({ run: RunId }), GateAnswer),
		openPr: method(
			obj({ run: RunId, url: str(), number: int(), sha: str(), branch: str(), files: arr(str()) }),
			nul(),
		),
		gateMerge: method(obj({ run: RunId }), MergeGateAnswer),
		verifyMerge: method(obj({ run: RunId }), GateAnswer),
		mergeDenied: method(obj({ run: RunId, comment: str() }), nul()),
		merged: method(obj({ run: RunId }), nul()),
		reportReview: method(
			obj({
				run: RunId,
				verdict: oneOf("pass", "fail"),
				findings: arr(obj({ title: str(), detail: str() })),
			}),
			nul(),
		),
		answerFinding: method(obj({ run: RunId, index: int({ min: 0 }), answer: str() }), nul()),
		requestReview: method(obj({ run: RunId }), obj({ started: bool(), reason: str() })),
		failRound: method(obj({ run: RunId, reason: str() }), obj({ stopped: bool() })),
	},
});

/** A GitHub repository as the suggestion list knows it. */
export const GithubRepository = obj({ name: str(), visibility: str(), description: str() });
/** The GitHub repository snapshot: names, visibility, short descriptions, expiry and a notice. */
export const GithubSnapshot = obj({ repos: arr(GithubRepository, { max: 500 }), expires: int(), notice: str() });
/** The GitHub repository snapshot (see `GithubSnapshot`). */
export type GithubSnapshot = Static<typeof GithubSnapshot>;
/** The cached GitHub repositories as the project form suggests them (owner only). */
export const GithubRepos = rocketPlugin.remote("github-repos", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ owner: str() }),
	state: { snapshot: GithubSnapshot },
	methods: { refresh: method(obj({}), bool()) },
});
