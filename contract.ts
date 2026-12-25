// Rocket's contract. One kind, the task: a goal for one GitHub repository, carried by one builder session to a reviewed
// pull request that a person merges. Around it, for the Pi's owner: automations (tasks made on a schedule) and the keys
// of the HTTP API.

import {
	admin,
	arr,
	bool,
	bytes,
	editor,
	type IdOf,
	int,
	invalid,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	union,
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

/** What a task has spent and when it ended: counted from its sessions' model responses. */
const UsageState = {
	/** Tokens of every response of the task's sessions, input and cached input included. */
	tokens: int(),
	/** What those cost, in millionths of a dollar, as the model's provider prices them. */
	micros: int(),
	/** When it merged (ms since the epoch); 0 until then. */
	endedAt: int(),
};
/** A task's usage (see `UsageState`). */
export const Usage = obj(UsageState);
/** A task's usage (see `Usage`). */
export type Usage = Static<typeof Usage>;

/**
 * Whether a task that should be moving stands still for its person: its builder (or reviewer) ended its turn without
 * handing over, most often with a question. `said` is that turn's last words.
 */
const AttentionState = {
	waiting: bool(),
	said: str(),
	waitingAt: int(),
};
/** A task's call for its person (see `AttentionState`). */
export const Attention = obj(AttentionState);
/** A task's call for its person (see `Attention`). */
export type Attention = Static<typeof Attention>;

/** What a task's session is doing right now, in a few words, from its model's last response. */
const ActivityState = {
	doing: str(),
};
/**
 * How a task is worked: `quick`, the agent just does it and comes back to its person (no pull request asked for, no
 * reviewer, nothing to merge: the person closes it); else built, reviewed and merged.
 */
const ModeState = {
	quick: bool(),
};
/** How a task is worked (see `ModeState`). */
export const Mode = obj(ModeState);
/** How a task is worked (see `Mode`). */
export type Mode = Static<typeof Mode>;

/** A task's activity (see `ActivityState`). */
export const Activity = obj(ActivityState);
/** A task's activity (see `Activity`). */
export type Activity = Static<typeof Activity>;

/** One thing an agent checked: what should hold, how it looked (the command, or what it did), and what it saw. */
export const Checked = obj({ what: str({ max: 2000 }), how: str({ max: 2000 }), saw: str({ max: 4000 }) });
/** One thing an agent checked (see `Checked`). */
export type Checked = Static<typeof Checked>;

/** The largest picture or recording kept, and the pieces it travels in. */
export const EVIDENCE_BYTES = 50 * 1024 * 1024;
export const PIECE_BYTES = 256 * 1024;
/** The most files one hand-over brings. */
export const EVIDENCE_FILES = 12;
/** A picture or recording handed over: Rocket's own copy of it, read with the task's `evidence`. */
export const Evidence = obj({ id: str(), caption: str(), type: str(), size: int() });
/** A picture or recording handed over (see `Evidence`). */
export type Evidence = Static<typeof Evidence>;
/** Files a session has sent (`keep`), named by its hand-over. */
const Sent = arr(obj({ id: str({ max: 36 }), caption: str({ max: 500 }) }), { max: EVIDENCE_FILES });

/** What to show of a pull request, first match wins: see `statusOf`. */
export const PullStatus = oneOf(
	"merged",
	"closed",
	"failing",
	"conflicts",
	"changes",
	"running",
	"draft",
	"review",
	"approved",
	"open",
);
/** What to show of a pull request (see `PullStatus`). */
export type PullStatus = Static<typeof PullStatus>;

/**
 * What a status read found: the task's pull request, none yet, or no answer (`gh` missing, signed out, GitHub out of
 * reach). A failed read never invents a status.
 */
export const PullRead = union([
	obj({
		kind: lit("read"),
		number: int({ min: 1 }),
		title: str(),
		url: str(),
		status: PullStatus,
		failing: int({ min: 0 }),
		running: int({ min: 0 }),
		passed: int({ min: 0 }),
	}),
	obj({ kind: lit("none") }),
	obj({ kind: lit("unavailable") }),
]);
/** What a status read found (see `PullRead`). */
export type PullRead = Static<typeof PullRead>;

/** One of the pull request's checks, as GitHub names it and says it went. */
export const GitHubCheck = obj({ name: str(), state: str(), url: str() });
/** One of the pull request's checks (see `GitHubCheck`). */
export type GitHubCheck = Static<typeof GitHubCheck>;

/** One hand-over: the builder's (what it checked before review) or a reviewer's (its verdict), and GitHub's checks then. */
export const ProofEntry = obj({
	by: oneOf("builder", "reviewer"),
	at: int(),
	round: int(),
	/** A reviewer's verdict; true for a builder. */
	pass: bool(),
	/** The commit it is about; "" when GitHub was left alone. */
	commit: str(),
	checked: arr(Checked),
	/** Pictures and recordings of it. */
	seen: arr(Evidence),
	/** What the builder says it did not check; "" for nothing. */
	untested: str(),
	/** What a reviewer wants changed; "" when it passed. */
	findings: str(),
	github: arr(GitHubCheck),
});
/** One hand-over of a task (see `ProofEntry`). */
export type ProofEntry = Static<typeof ProofEntry>;

const ProofState = {
	/** Every hand-over so far, the oldest first. */
	proof: arr(ProofEntry),
};
/** What shows that a task was done right (see `ProofState`). */
export const Proof = obj(ProofState);
/** What shows that a task was done right (see `Proof`). */
export type Proof = Static<typeof Proof>;

/** One changed file of a pull request: its name and its diff as HTML for a shadow root (styles included, no script). */
export const FileDiff = obj({ name: str(), html: str() });
/** One changed file's drawn diff (see `FileDiff`). */
export type FileDiff = Static<typeof FileDiff>;

/** What a person gives: what to build, in which repository (owner/name), and optionally with which model. */
export const TaskInput = obj({
	goal: str({ min: 1, max: 20000 }),
	/** Left empty by a quick task that needs no repository. */
	repository: str({ max: 300 }),
	model: opt(ModelChoiceOrNull),
	quick: opt(bool()),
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
/** Version 7: the task as it shipped with Proof. Version 8 adds a live read of its pull request. */
const TaskKindV7 = rocketPlugin.thing("task", {
	version: 7,
	make: { atLeast: { people: editor, agents: admin } },
	state: { ...TaskState, ...UsageState, ...AttentionState, ...ActivityState, ...ModeState, ...ProofState },
	input: TaskInput,
	methods: {
		/** The pull request's diff, a file at a time, drawn by Diffs (diffs.com) on the server; none before there is one. */
		diff: method(obj({}), arr(FileDiff)),
		/** A piece of a picture or recording of the task's proof, from `from` on, and the whole file's size. */
		evidence: method(
			obj({ id: str({ max: 36 }), from: int({ min: 0 }) }),
			obj({ bytes: bytes({ max: PIECE_BYTES }), size: int() }),
		),
		/** Merges the pull request of a ready task. */
		merge: method(obj({}), nul()),
		/** Stops the task's sessions. Writing to its builder in the chat picks it up again. */
		stop: method(obj({}), nul()),
		/** A person's answer to a waiting task, sent to the session that waits. */
		reply: method(obj({ text: str({ min: 1, max: 20000 }) }), nul()),
		/** Marks the task as waiting for its person, or no longer. */
		attend: method(obj({ waiting: bool(), said: str() }), nul()),
		/** Rocket's own writes. */
		set: method(TaskChange, nul()),
		/** Rocket's own write: one more hand-over, kept with the others. */
		prove: method(ProofEntry, nul()),
		/** Rocket's own read: the standing instructions of the task's project, "" for none. */
		brief: method(obj({}), str()),
		/** Adds one model response's tokens and cost. */
		spend: method(obj({ tokens: int({ min: 0 }), micros: int({ min: 0 }), doing: opt(str({ max: 300 })) }), nul()),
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
				"tokens",
				"micros",
				"endedAt",
				"waiting",
				"said",
				"doing",
				"quick",
				"waitingAt",
				"proof",
				"diff",
				"evidence",
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "merge", "stop", "reply"],
			atLeast: { people: editor, agents: admin },
		},
		ops: { label: messages.message("tickOps"), gives: ["set", "spend", "attend", "prove", "brief"], atLeast: admin },
	},
});

/**
 * Version 8: `pull` reads the task's own pull request with the Pi's `gh`. Same readers as the rest of Read, and only
 * that pull request: a caller never names another.
 */
const TaskKindV8 = TaskKindV7.evolve((e) =>
	e.addMethod("pull", obj({}), PullRead).changeTick("read", {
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
			"tokens",
			"micros",
			"endedAt",
			"waiting",
			"said",
			"doing",
			"quick",
			"waitingAt",
			"proof",
			"diff",
			"evidence",
			"pull",
		],
	}),
);

/**
 * Version 9: `request` holds the open Pi Roam request id for the task ("" when none is open), so Rocket's own buttons
 * answer it directly and request forms can tell when a request has already been dealt with elsewhere.
 */
export const TaskKind = TaskKindV8.evolve((e) =>
	e.addState("request", str()).changeTick("read", {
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
			"tokens",
			"micros",
			"endedAt",
			"waiting",
			"said",
			"doing",
			"quick",
			"waitingAt",
			"proof",
			"diff",
			"evidence",
			"pull",
			"request",
		],
	}),
);

/** A task's id. */
export type TaskId = IdOf<typeof TaskKind>;

/**
 * A reviewed task is ready for a person: merge its pull request, or ask the builder for changes.
 * Only people with `editor` at the task's workspace (the same rung as TaskKind's `edit` tick) are asked or may answer.
 */
export const MergeRequest = rocketPlugin.request("merge", {
	version: 1,
	input: obj({
		task: str({ min: 1, max: 128 }),
		title: str({ min: 1, max: 200 }),
		repository: str({ max: 300 }),
		pr: str({ max: 1000 }),
		prNumber: int({ min: 0 }),
		passed: bool(),
		round: int({ min: 0 }),
		note: str({ max: 20_000 }),
		checked: arr(Checked, { max: 20 }),
		untested: str({ max: 4000 }),
		checksPassed: int({ min: 0 }),
		checksFailing: int({ min: 0 }),
	}),
	answer: union([obj({ action: lit("merge") }), obj({ action: lit("changes"), text: str({ min: 1, max: 20_000 }) })]),
	answeredBy: { atLeast: editor },
	title: messages.message("requestMergeTitle"),
	describe: ({ title }) => title,
	waiting: "Waiting for a person to merge or ask for changes",
	validateAnswer: (_input, answer) => {
		if (answer.action === "changes" && answer.text.trim() === "")
			throw invalid("args", "rocket: say what should change");
	},
});

/**
 * A task's builder or reviewer ended its turn without handing over (a question, a quick task coming back, or it gave up).
 */
export const QuestionRequest = rocketPlugin.request("question", {
	version: 1,
	input: obj({
		task: str({ min: 1, max: 128 }),
		title: str({ min: 1, max: 200 }),
		repository: str({ max: 300 }),
		quick: bool(),
		reviewer: bool(),
		said: str({ max: 20_000 }),
	}),
	answer: union([
		obj({ action: lit("reply"), text: str({ min: 1, max: 20_000 }) }),
		obj({ action: lit("done") }),
		obj({ action: lit("stop") }),
	]),
	answeredBy: { atLeast: editor },
	title: messages.message("requestQuestionTitle"),
	describe: ({ title }) => title,
	waiting: "Waiting for your reply",
	validateAnswer: (input, answer) => {
		if (answer.action === "reply" && answer.text.trim() === "") throw invalid("args", "rocket: write a reply");
		if (answer.action === "done" && !input.quick)
			throw invalid("args", "rocket: only quick tasks can be closed as done");
	},
});

/**
 * A task stopped (either a person stopped it, or its builder could not start).
 */
export const StoppedRequest = rocketPlugin.request("stopped", {
	version: 1,
	input: obj({
		task: str({ min: 1, max: 128 }),
		title: str({ min: 1, max: 200 }),
		repository: str({ max: 300 }),
		quick: bool(),
		hasSession: bool(),
		note: str({ max: 20_000 }),
	}),
	answer: union([obj({ action: lit("reply"), text: str({ min: 1, max: 20_000 }) }), obj({ action: lit("done") })]),
	answeredBy: { atLeast: editor },
	title: messages.message("requestStoppedTitle"),
	describe: ({ title }) => title,
	waiting: "Stopped — reply to pick it up again",
	validateAnswer: (input, answer) => {
		if (answer.action === "reply") {
			if (!input.hasSession) throw invalid("args", "rocket: this task has no session to reply to");
			if (answer.text.trim() === "") throw invalid("args", "rocket: write a reply");
		}
		if (answer.action === "done" && !input.quick)
			throw invalid("args", "rocket: only quick tasks can be closed as done");
	},
});

/** Every Pi Roam request type Rocket raises. */
export const ROCKET_REQUEST_TYPES = [MergeRequest, QuestionRequest, StoppedRequest] as const;

/** What a tool call answers: whether it was taken, and what to do next. */
export const ToolAnswer = obj({ ok: bool(), message: str() });
/** A tool call's answer (see `ToolAnswer`). */
export type ToolAnswer = Static<typeof ToolAnswer>;

/**
 * What the two agent tools call. The task is found from the calling session (the admission), never from an argument:
 * a session can only move its own task.
 */
export const RocketRemote = rocketPlugin.remote("dispatch", {
	version: 6,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/** The builder: the pull request is open and its checks are green; with what it checked itself, and what it did not. */
		done: method(obj({ pr: str(), checked: arr(Checked), seen: Sent, untested: str() }), ToolAnswer),
		/** The reviewer: the verdict on `commit`, what it checked to reach it, and the findings when it fails. */
		review: method(
			obj({ pass: bool(), commit: str(), checked: arr(Checked), seen: Sent, findings: str() }),
			ToolAnswer,
		),
		/** Either: a piece of a picture or recording it will name when it hands over, in order, the last one marked. */
		keep: method(
			obj({ id: str({ max: 36 }), at: int({ min: 0 }), bytes: bytes({ max: PIECE_BYTES }), last: bool() }),
			ToolAnswer,
		),
		/** Any session: one model response's tokens and cost, counted on the task the session works for (if any). */
		spent: method(obj({ tokens: int({ min: 0 }), micros: int({ min: 0 }), doing: opt(str({ max: 300 })) }), nul()),
		/** Any session: its turn ended, with these last words. A task still waiting on that session now waits for its person. */
		idle: method(obj({ said: str({ max: 20000 }) }), nul()),
	},
});

/**
 * When an automation runs: every `hours` hours, or at `at` (HH:MM, in `zone`) every day or every weekday.
 */
export const Every = oneOf("hours", "day", "weekday");
/** When an automation runs (see `Every`). */
export type Every = Static<typeof Every>;

const When = {
	every: Every,
	hours: int({ min: 1, max: 720 }),
	at: str({ max: 5 }),
	zone: str({ max: 64 }),
};

/** An automation: a task made again and again, in `workspace`, for `owner`. */
export const Automation = obj({
	id: str(),
	workspace: str(),
	goal: str(),
	repository: str(),
	model: ModelChoiceOrNull,
	owner: str(),
	...When,
	enabled: bool(),
	/** When it runs next (ms since the epoch); 0 while off. */
	nextAt: int(),
	lastAt: int(),
	/** The task its last run made. */
	lastTask: str(),
	runs: int(),
});
/** An automation (see `Automation`). */
export type Automation = Static<typeof Automation>;

/** An automation's run that could not start, until one does. */
export const Failure = obj({ id: str(), error: str(), at: int() });
/** A failed run (see `Failure`). */
export type Failure = Static<typeof Failure>;

/** What the owner gives for an automation; with `id`, the one to change. */
export const AutomationInput = obj({
	id: opt(str()),
	workspace: str(),
	goal: str({ min: 1, max: 20000 }),
	repository: str({ min: 3, max: 300 }),
	model: opt(ModelChoiceOrNull),
	...When,
	enabled: bool(),
});
/** An automation's input (see `AutomationInput`). */
export type AutomationInput = Static<typeof AutomationInput>;

/** What an API key may do: `read` (tasks, stats, automations) or `write` (also start, merge, stop and run). */
export const Scope = oneOf("read", "write");
/** What an API key may do (see `Scope`). */
export type Scope = Static<typeof Scope>;

/**
 * A project's standing instructions: what every task in the repository is told besides its goal ("" is Scratch, the
 * tasks with no repository). At most 16,000 characters.
 */
export const Project = obj({ repository: str({ max: 300 }), instructions: str({ max: 16000 }) });
/** A project's standing instructions (see `Project`). */
export type Project = Static<typeof Project>;

/** An API key as the owner sees it: never the key itself, which is shown once when made. */
export const ApiKey = obj({
	id: str(),
	name: str(),
	/** Its start and last four letters. */
	hint: str(),
	scope: Scope,
	/** The place whose tasks it reaches. */
	workspace: str(),
	owner: str(),
	createdAt: int(),
	lastUsedAt: int(),
	uses: int(),
});
/** An API key (see `ApiKey`). */
export type ApiKey = Static<typeof ApiKey>;

/** A GitHub repository offered where one is picked: its owner/name, whether it is private, and its description. */
export const Repository = obj({ name: str(), private: bool(), about: str() });
/** A repository to pick (see `Repository`). */
export type Repository = Static<typeof Repository>;

/**
 * The owner's side of Rocket: automations and API keys. Only a signed-in owner of the Pi is let in; agents and API
 * keys never are.
 */
export const RocketAdmin = rocketPlugin.remote("admin", {
	version: 6,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		automations: arr(Automation),
		/** The automations whose last run could not start. */
		failures: arr(Failure),
		keys: arr(ApiKey),
		/** The HTTP API's path on this Pi. */
		base: str(),
		/** Whether Pushover is set up. Its keys are never given back. */
		pushover: bool(),
		/** The projects with standing instructions. */
		projects: arr(Project),
	},
	methods: {
		/**
		 * Sets Pushover up: the owner's user key and an application's API token (pushover.net), and the address this
		 * Pi is open at, which a notification links to.
		 */
		setPushover: method(
			obj({ user: str({ min: 1, max: 200 }), token: str({ min: 1, max: 200 }), origin: str({ max: 500 }) }),
			nul(),
		),
		removePushover: method(obj({}), nul()),
		/** Sets a project's standing instructions; empty ones take them away. */
		saveProject: method(Project, nul()),
		/**
		 * The GitHub repositories the Pi's own `gh` sign-in can reach, the ones pushed to last first: what the
		 * repository field completes from. The owner's only, since they include private ones.
		 */
		repositories: method(obj({ fresh: opt(bool()) }), arr(Repository)),
		/** The version of Rocket that is out, read from its repository; none when that can't be reached. */
		newest: method(obj({}), obj({ version: opt(str()) })),
		/** Sends a notification now, and answers how Pushover took it. */
		testPushover: method(obj({}), ToolAnswer),
		saveAutomation: method(AutomationInput, Automation),
		removeAutomation: method(obj({ id: str() }), nul()),
		/** Runs it now, whatever its schedule; answers the task made. */
		runAutomation: method(obj({ id: str() }), obj({ task: str() })),
		/** Makes a key; `token` is the key itself, shown this once. */
		createKey: method(
			obj({ name: str({ min: 1, max: 80 }), scope: Scope, workspace: str() }),
			obj({ key: ApiKey, token: str() }),
		),
		removeKey: method(obj({ id: str() }), nul()),
	},
});
