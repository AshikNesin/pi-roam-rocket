// Rocket's public contract: what a project's pieces share (checks, pull request reads, drawn diffs, tool answers), and
// the owner's remote (`rocket.admin`). A project's own kinds and its sessions' remote are in `project-contract.ts`.
// Every stored name and version is kept stable across upgrades so existing stores open cleanly.

import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { rocketPlugin } from "./plugin.ts";

/** The Rocket app (`rocket.app`). */
export const RocketApp = rocketPlugin.app("app");

/**
 * Rocket's GitHub App record thing, seeded in Pi: Secrets binds the App's private key and webhook secret to it, so
 * both live and go with this owner-level record. Only the server holds it; no page reads it.
 */
export const GithubAppThing = rocketPlugin.thing("github-app", {
	version: 1,
	seed: { name: "GitHub App", input: {} },
	input: obj({}),
	state: {},
	methods: {},
	ticks: {},
});

/** The longest instructions a project or Rocket's global instructions keep. */
export const INSTRUCTIONS_MAX = 16_000;

/** One thing an agent checked: what should hold, how it looked (the command, or what it did), and what it saw. */
export const Checked = obj({ what: str({ max: 2000 }), how: str({ max: 2000 }), saw: str({ max: 4000 }) });
/** One thing an agent checked (see `Checked`). */
export type Checked = Static<typeof Checked>;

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
 * What a status read found: the thread's pull request, none yet, or no answer (`gh` missing, signed out, GitHub out
 * of reach). A failed read never invents a status.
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

/** One of a pull request's checks, as GitHub names it and says it went. */
export const GitHubCheck = obj({ name: str(), state: str(), url: str() });
/** One of the pull request's checks (see `GitHubCheck`). */
export type GitHubCheck = Static<typeof GitHubCheck>;

/** How a changed file changed: added, modified, deleted, renamed or copied. */
export const FileStatus = oneOf("added", "modified", "deleted", "renamed", "copied");
/** How a changed file changed (see `FileStatus`). */
export type FileStatus = Static<typeof FileStatus>;

/**
 * One changed file of a pull request, or of a thread's copy: its name, its diff as HTML for a shadow root (styles
 * included, no script), and the metadata a reviewer needs to triage it without reading every line.
 */
export const FileDiff = obj({
	name: str(),
	html: str(),
	status: FileStatus,
	/** The path before a rename or copy. */
	oldName: opt(str()),
	additions: int({ min: 0 }),
	deletions: int({ min: 0 }),
	/** Whether the patch marks the file as binary (its contents are not shown in the diff). */
	binary: bool(),
});
/** One changed file's drawn diff (see `FileDiff`). */
export type FileDiff = Static<typeof FileDiff>;

/** When a schedule runs: every `hours` hours, or at `at` (HH:MM, in `zone`) every day or every weekday. */
export const Every = oneOf("hours", "day", "weekday");
/** When a schedule runs (see `Every`). */
export type Every = Static<typeof Every>;

/** What a tool call answers: whether it was taken, and what to do next. */
export const ToolAnswer = obj({ ok: bool(), message: str() });
/** A tool call's answer (see `ToolAnswer`). */
export type ToolAnswer = Static<typeof ToolAnswer>;

/** What an API key may do: `read` (projects, threads, stats) or `write` (also make projects, start threads, write to coordinators). */
export const Scope = oneOf("read", "write");
/** What an API key may do (see `Scope`). */
export type Scope = Static<typeof Scope>;

/** An API key as the owner sees it: never the key itself, which is shown once when made. */
export const ApiKey = obj({
	id: str(),
	name: str(),
	/** Its start and last four letters. */
	hint: str(),
	scope: Scope,
	/** The place whose projects it reaches. */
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

/** A repository installed under the connected GitHub App. */
export const GitHubRepository = obj({ name: str(), private: bool(), about: str() });
/** A repository installed under the connected GitHub App (see `GitHubRepository`). */
export type GitHubRepository = Static<typeof GitHubRepository>;

/** One installation of Rocket's GitHub App and the repositories it can reach. */
export const GitHubInstallation = obj({
	id: int({ min: 1 }),
	account: str(),
	accountType: str(),
	createdAt: int(),
	repositories: arr(GitHubRepository),
});
/** One installation of Rocket's GitHub App (see `GitHubInstallation`). */
export type GitHubInstallation = Static<typeof GitHubInstallation>;

/** What the owner sees of the connected GitHub App: metadata and URLs only, never its key or webhook secret. */
export const GitHubAppInfo = obj({
	id: int({ min: 1 }),
	slug: str(),
	name: str(),
	htmlUrl: str(),
	origin: str(),
	callbackUrl: str(),
	setupUrl: str(),
	webhookUrl: str(),
	installUrl: str(),
	createdAt: int(),
});
/** What the owner sees of the connected GitHub App (see `GitHubAppInfo`). */
export type GitHubAppInfo = Static<typeof GitHubAppInfo>;

/** One recent webhook delivery, as the compositor's activity log shows it. */
export const GitHubDelivery = obj({
	delivery: str(),
	event: str(),
	repo: str(),
	action: str(),
	status: str(),
	note: str(),
	at: int(),
});
/** One recent webhook delivery (see `GitHubDelivery`). */
export type GitHubDelivery = Static<typeof GitHubDelivery>;

/** The owner's GitHub App connection: app metadata, installations and recent deliveries (never a secret). */
export const GitHubStatus = obj({
	app: union([GitHubAppInfo, nul()]),
	installations: arr(GitHubInstallation),
	deliveries: arr(GitHubDelivery),
	refreshedAt: int(),
});
/** The owner's GitHub App connection (see `GitHubStatus`). */
export type GitHubStatus = Static<typeof GitHubStatus>;

/** Whether a page's origin can be Rocket's public GitHub origin, with the exact URLs GitHub will call. */
export const GitHubOrigin = obj({
	origin: str(),
	usable: bool(),
	reason: str(),
	callbackUrl: str(),
	setupUrl: str(),
	webhookUrl: str(),
});
/** The GitHub origin check (see `GitHubOrigin`). */
export type GitHubOrigin = Static<typeof GitHubOrigin>;

/** The host machine's live load: CPU use, RAM use, free memory in bytes and when it was sampled. */
export const HostStatus = obj({
	/** CPU use between this reading and the previous one; null until a tick delta exists. */
	cpuPercent: union([num({ min: 0, max: 100 }), nul()]),
	ramPercent: num({ min: 0, max: 100 }),
	freeBytes: int({ min: 0 }),
	/** When this reading was sampled. */
	at: EpochMs,
});
/** The host's live load (see `HostStatus`). */
export type HostStatus = Static<typeof HostStatus>;

/**
 * The owner's side of Rocket: API keys, Pushover, GitHub's repositories and connected GitHub App, release checks, host
 * metrics and the instructions every project's sessions get. Only a signed-in owner of the Pi is let in; agents and
 * API keys never are.
 */
export const RocketAdmin = rocketPlugin.remote("admin", {
	version: 13,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		keys: arr(ApiKey),
		/** The HTTP API's path on this Pi. */
		base: str(),
		/** Whether Pushover is set up. Its keys are never given back. */
		pushover: bool(),
		/** The owner's standing instructions for every project's sessions; "" for none. */
		globalInstructions: str(),
		/** The connected GitHub App's safe status, its installations and recent webhook deliveries. */
		github: GitHubStatus,
	},
	methods: {
		/** Checks whether `origin` can be Rocket's public GitHub origin, with the callback/setup/webhook URLs. */
		githubOrigin: method(obj({ origin: str({ max: 500 }) }), GitHubOrigin),
		/** Refreshes the App's installations and their repositories from GitHub. */
		refreshGitHub: method(obj({}), nul()),
		/** Disconnects the GitHub App: removes its stored secrets, app record, cached installations and deliveries. */
		disconnectGitHub: method(obj({}), nul()),
		/**
		 * Sets Pushover up: the owner's user key and an application's API token (pushover.net), and the address this
		 * Pi is open at, which a notification links to.
		 */
		setPushover: method(
			obj({ user: str({ min: 1, max: 200 }), token: str({ min: 1, max: 200 }), origin: str({ max: 500 }) }),
			nul(),
		),
		removePushover: method(obj({}), nul()),
		/** Saves the instructions added to every project's sessions, on top of each project's own. */
		setGlobalInstructions: method(obj({ text: str({ max: INSTRUCTIONS_MAX }) }), nul()),
		/** Clears the global instructions. */
		clearGlobalInstructions: method(obj({}), nul()),
		/**
		 * The GitHub repositories the Pi's own `gh` sign-in can reach, the ones pushed to last first: what the
		 * repository field completes from. The owner's only, since they include private ones.
		 */
		repositories: method(obj({ fresh: opt(bool()) }), arr(Repository)),
		/** The version of Rocket that is out, read from its repository; none when that can't be reached. */
		newest: method(obj({}), obj({ version: opt(str()) })),
		/** The machine the Pi runs on: CPU and RAM use, free memory and when it was sampled. */
		hostStatus: method(obj({}), HostStatus),
		/** Sends a notification now, and answers how Pushover took it. */
		testPushover: method(obj({}), ToolAnswer),
		/** Makes a key; `token` is the key itself, shown this once. */
		createKey: method(
			obj({ name: str({ min: 1, max: 80 }), scope: Scope, workspace: str() }),
			obj({ key: ApiKey, token: str() }),
		),
		removeKey: method(obj({ id: str() }), nul()),
		/**
		 * Starts a thread from Home's quick start: in the project `project` names, else in the quick project ("Quick
		 * tasks", made the first time). Its title is the text's first line when `title` is left out.
		 */
		startThread: method(
			obj({
				text: str({ min: 1, max: 40_000 }),
				repository: opt(str({ max: 300 })),
				title: opt(str({ max: 200 })),
				project: opt(str({ max: 200 })),
			}),
			obj({ space: str(), thread: str() }),
		),
	},
});

/**
 * What a session's worker reads of Rocket's Pi-wide settings: the owner's global instructions, live, so an edit reaches
 * sessions already running at their next request. Any session's worker may read it; only the owner changes it
 * (`RocketAdmin`).
 */
export const RocketGlobal = rocketPlugin.remote("global", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** The owner's standing instructions for every project's sessions; "" for none. */
		globalInstructions: str(),
	},
});
