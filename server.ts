// Rocket on the server: the task kind, and the loop that carries a task from a goal to a reviewed pull request.
//
//   made ──▶ working ──done (checks green)──▶ reviewing ──pass──▶ ready ──a person merges──▶ merged
//               ▲                                 │
//               └────────── findings ─────────────┘   (after REVIEW_ROUNDS the person decides)

import { execFile } from "node:child_process";
import { pluginFile } from "@earendil-works/chord/plugins";
import {
	type Admission,
	type Admit,
	allow,
	type Context,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	uuidv7,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	makeThing,
	makeWorkspace,
	OwnerAccess,
	ServerRuntime,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	Activity,
	Attention,
	type Automation,
	type FileDiff,
	type Mode,
	Mode as ModeSchema,
	PIECE_BYTES,
	Proof,
	type ProofEntry,
	type PullRead,
	REVIEW_ROUNDS,
	RocketAdmin,
	RocketRemote,
	type TaskChange,
	TaskFields,
	type TaskId,
	TaskKind,
	type ToolAnswer,
	Usage,
} from "./contract.ts";
import { addPiece, described, drop, folderOf, prune, readPiece } from "./evidence.ts";
import { newId, placeOf, RocketStore, serveStore } from "./factory.ts";
import { mergePr, parsePr, prChecks, prDiff, prView, repositories, sameCommit } from "./github.ts";
import { answerMcp, type Operation } from "./mcp.ts";
import manifest from "./plugin.json" with { type: "json" };
import { rocketPlugin } from "./plugin.ts";
import { RocketRequests, serveRequests } from "./requests.ts";
import { knownZone, nextRun, parseTime } from "./schedule.ts";
import { statsOf } from "./stats.ts";
import { pullIn } from "./status.ts";
import { RELEASE, versionIn } from "./update.ts";
import { plain } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Draws a patch with Diffs, in a process of its own (draw-diff.mjs says why). */
function drawDiff(patch: string): Promise<FileDiff[]> {
	if (patch.trim() === "") return Promise.resolve([]);
	return new Promise((resolve, reject) => {
		const child = execFile(
			process.execPath,
			[pluginFile("draw-diff.mjs")],
			{ timeout: 60_000, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
			(error, stdout) => (error === null ? resolve(JSON.parse(stdout) as FileDiff[]) : reject(error)),
		);
		child.stdin?.end(patch);
	});
}

const EMPTY: TaskFields = {
	goal: "",
	repository: "",
	model: null,
	owner: "",
	session: "",
	reviewer: "",
	status: "working",
	round: 0,
	pr: "",
	note: "",
	startedAt: 0,
};
const FIELDS = Object.keys(EMPTY) as (keyof TaskFields)[];
const UNSPENT: Usage = { tokens: 0, micros: 0, endedAt: 0 };
const SPENT = Object.keys(UNSPENT) as (keyof Usage)[];
const MOVING: Attention = { waiting: false, said: "", waitingAt: 0 };
const ATTENTION = Object.keys(MOVING) as (keyof Attention)[];
const QUIET: Activity = { doing: "" };
const BUILT: Mode = { quick: false };
const UNPROVEN: Proof = { proof: [] };
/** The most hand-overs a task keeps: the last ones. */
const PROOFS = 20;

/** A repository as owner/name, from that or its GitHub address; undefined when it is neither. */
function repositoryOf(given: string): string | undefined {
	const repository = given
		.trim()
		.replace(/^https?:\/\/github\.com\//, "")
		.replace(/(\.git|\/)$/, "");
	return /^[\w.-]+\/[\w.-]+$/.test(repository) ? repository : undefined;
}

/** A task's first line, as its sessions are named. */
function titleOf(goal: string): string {
	return goal.trim().split("\n")[0]!.slice(0, 80);
}

function builderPrompt(task: TaskFields): string {
	return `You are building one change in the GitHub repository ${task.repository}, start to finish, on your own.

The task:
${task.goal}

How to work:
1. Get the code: \`gh repo clone ${task.repository} repo\`, work inside it on a new branch. Read the repository's own instructions (AGENTS.md, CLAUDE.md, CONTRIBUTING, README) and follow them.
2. Make the smallest change that fully does the task. Add or update tests that fail without it.
3. Prove it. Run the repository's tests, linters and build, then run the real thing and exercise what you changed. Where the result can be seen, capture it: screenshots (before and after, when that tells more), or a short recording (MP4 or WebM, under a minute) of a flow or of motion, with what the machine or the repository has, such as Playwright. Keep these files out of the commit. Fix what fails. Never weaken, skip or delete a check to get green.
4. Commit, push, and open a pull request with \`gh pr create\`. Its description says what changed and how you verified it.
5. Wait for its checks with \`gh pr checks --watch\` and fix what fails.
6. Call rocket__task__done with the pull request's URL, what you checked (each with the command or steps, and what came out), the pictures and recordings of it, and what you did not check. Your person reads that before merging: report only what you ran and saw. It is refused while checks are failing or running. A reviewer with fresh eyes then reads the pull request; findings come back to you as a message: fix them, push, and call rocket__task__done again.

Where the task leaves a choice open, take the most reasonable reading and say so in the pull request. Do not merge. Stop only when truly blocked, and then say exactly what you need.`;
}

/** A quick task's one message: do it, say what was done, come back. */
function quickPrompt(task: TaskFields): string {
	const where =
		task.repository === ""
			? "There is no repository for this: work in a folder of your own."
			: `It is about the GitHub repository ${task.repository}: get it with \`gh repo clone ${task.repository} repo\` if you need the code, and follow the repository's own instructions (AGENTS.md, CLAUDE.md, CONTRIBUTING, README).`;
	return `Do this, directly:
${task.goal}

${where}

This is a quick task: no ceremony. Answer a question by answering it. For a change to the code, make the smallest change that does it, check that it works, commit on a new branch, push and open a pull request with \`gh pr create\`; do not merge it. Nobody reviews this after you, so say plainly what you did, what you checked and what you did not. Where it leaves a choice open, take the most reasonable reading and say so. Then end your turn: your person reads your last message and answers here if they want more.`;
}

function reviewerPrompt(task: TaskFields, pr: string): string {
	return `You are reviewing a pull request you did not write: ${pr}

It was asked to do this, and nothing else:
${task.goal}

Read it with \`gh pr diff ${pr}\`; check it out (\`gh repo clone ${task.repository} repo\`, then \`gh pr checkout ${pr}\` inside) to read the code around the change and to run it. Change nothing.

Fail it only for things that must change before a merge: it does not do the task, a bug or regression, a check weakened or skipped to get green, missing tests for new behaviour, a security problem, or changes the task did not ask for. Style and taste are not findings.

Run what you can rather than trust the builder's word: its tests, and the change itself. Where the result can be seen, look at it and capture your own screenshots or a short recording.

Report with rocket__task__review: the commit you read (\`git rev-parse HEAD\`), what you checked and what you saw, your pictures and recordings, and \`pass: true\` with empty findings, or \`pass: false\` and the findings, each with its file and line and what must change. Then end your turn.`;
}

/** Sends `text` into `session` as Rocket; queued behind a running turn. */
async function tell(root: Root, session: string, text: string): Promise<void> {
	const control = await root.get(SessionControl, { session: session as SessionId });
	try {
		await control.send(
			{
				text,
				author: { kind: "plugin", plugin: rocketPlugin.name, name: "Rocket" },
				requestId: `rocket:${uuidv7()}`,
				whenBusy: "followUp",
			},
			root,
		);
	} finally {
		control.release();
	}
}

/** Stops `session`'s running turn, if it has one. */
async function halt(ctx: Root, session: string): Promise<void> {
	if (session === "") return;
	const control = await ctx.get(SessionControl, { session: session as SessionId });
	try {
		await control.stop({}, ctx);
	} finally {
		control.release();
	}
}

/**
 * Makes a session beside the task for `task.owner`, has `note` record it on the task, then gives it its first message:
 * a turn that ends at once (no model, say) already finds whose task it works for.
 */
async function startSession(
	root: Root,
	workspace: WorkspaceId,
	task: TaskFields,
	name: string,
	prompt: string,
	note: (session: string) => Promise<unknown>,
) {
	const made = await makeWorkspace(
		await root.get(Things, {}),
		SessionWorkspace,
		{
			workspace,
			name: name.slice(0, 90),
			input: { shared: false, ...(task.model !== null ? { model: task.model } : {}) },
			by: { kind: "person", person: task.owner as never },
		},
		root,
	);
	const session = sessionOf(made.workspace);
	works.delete(session);
	await note(session);
	await tell(root, session, prompt);
	return session;
}

/** Runs `fn` with a task's fields and its writer, as the server. */
async function withTask<T>(
	root: Root,
	workspace: WorkspaceId,
	thing: string,
	fn: (
		task: TaskFields & Mode,
		set: (change: TaskChange) => Promise<null>,
		brief: () => Promise<string>,
		prove: (entry: Omit<ProofEntry, "at">) => Promise<null>,
	) => Promise<T>,
): Promise<T> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const read = withTicks(ref, "read");
		const ops = withTicks(ref, "ops");
		if (read === undefined || ops === undefined) throw invalid("args", "rocket: the task can't be opened");
		const task = Object.fromEntries(FIELDS.map((key) => [key, read[key].value])) as TaskFields;
		return await fn(
			{ ...task, quick: read.quick.value },
			(change) => ops.set(change, root),
			() => ops.brief({}, root),
			(entry) => ops.prove({ ...entry, at: Date.now() }, root),
		);
	} finally {
		ref.release();
	}
}

/** The task whose builder (`session`) or reviewer (`reviewer`) is `session`: tasks live beside their sessions. */
async function taskOf(
	root: Root,
	session: SessionId,
	role: "session" | "reviewer",
): Promise<{ workspace: WorkspaceId; thing: string } | undefined> {
	let workspace: WorkspaceId | null;
	try {
		const place = await root.get(Workspace, { workspace: session as unknown as WorkspaceId });
		workspace = place.info.value.parent;
		place.release();
	} catch {
		return undefined; // no such session
	}
	if (workspace === null) return undefined;
	const list = await root.get(ThingsList, { workspace, kind: TaskKind.name, from: "" });
	try {
		const listed = await list.list.watch(root);
		try {
			for (const row of listed.value.rows) {
				const mine = await withTask(root, workspace, row.thing, async (task) => task[role] === session);
				if (mine) return { workspace, thing: row.thing };
			}
		} finally {
			await listed.stop();
		}
	} finally {
		list.release();
	}
	return undefined;
}

/** A task as the HTTP API gives it. */
type Snapshot = Omit<TaskFields, "owner" | "model"> & Usage & Attention & Mode & Proof & { readonly id: string };

/** Reads a task whole, as the server. */
async function snapshot(root: Root, workspace: WorkspaceId, thing: string): Promise<Snapshot> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const read = withTicks(ref, "read");
		if (read === undefined) throw invalid("args", "rocket: the task can't be opened");
		const {
			owner: _owner,
			model: _model,
			...task
		} = Object.fromEntries(
			[...FIELDS, ...SPENT, ...ATTENTION, "doing" as const].map((key) => [key, read[key].value]),
		) as TaskFields & Usage & Attention & Activity;
		return { id: thing, ...task, quick: read.quick.value, proof: read.proof.value };
	} finally {
		ref.release();
	}
}

/** The tasks of `workspace`, newest first. */
async function snapshots(root: Root, workspace: WorkspaceId): Promise<Snapshot[]> {
	const list = await root.get(ThingsList, { workspace, kind: TaskKind.name, from: "" });
	try {
		const listed = await list.list.watch(root);
		try {
			const tasks = await Promise.all(listed.value.rows.map((row) => snapshot(root, workspace, row.thing)));
			return tasks.sort((a, b) => b.startedAt - a.startedAt);
		} finally {
			await listed.stop();
		}
	} finally {
		list.release();
	}
}

/** Calls a person's method of a task (`merge`, `stop`) as the server. */
async function act(
	root: Root,
	workspace: WorkspaceId,
	thing: string,
	what: "merge" | "stop" | "reply",
	args: { text?: string } = {},
): Promise<void> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const edit = withTicks(ref, "edit");
		if (edit === undefined) throw invalid("args", "rocket: the task can't be changed");
		if (what === "reply") await edit.reply({ text: args.text ?? "" }, root);
		else await edit[what]({}, root);
	} finally {
		ref.release();
	}
}

/** An answer of the HTTP API: never cached, the data or the error under one key. */
function answer(status: number, value: unknown): HttpResponse {
	return {
		kind: "json",
		status,
		headers: { "cache-control": "no-store" },
		value: value as never,
	};
}
const refuse = (status: number, code: string, message: string) => answer(status, { error: { code, message } });

/** Rocket's version, as an MCP client is told it. */
const version: string = manifest.version;

/** What the HTTP API answers to, and which keys may call each. */
const ENDPOINTS = [
	["GET", "/tasks", "read"],
	["POST", "/tasks", "write"],
	["GET", "/tasks/:id", "read"],
	["POST", "/tasks/:id/merge", "write"],
	["POST", "/tasks/:id/stop", "write"],
	["POST", "/tasks/:id/reply", "write"],
	["GET", "/projects", "read"],
	["POST", "/projects", "write"],
	["POST", "/mcp", "read"],
	["GET", "/stats", "read"],
	["GET", "/automations", "read"],
	["POST", "/automations/:id/run", "write"],
] as const;

const no = (message: string): ToolAnswer => ({ ok: false, message });

/** The task each session works for; null for a session that works for none. */
const works = new Map<SessionId, { workspace: WorkspaceId; thing: string } | null>();

export default defineFacet((host) => {
	serveStore(host);
	serveRequests(host, {
		merge: (root, workspace, task) => act(root, workspace, task, "merge"),
		requestChanges: async (root, workspace, task, text) => {
			await withTask(root, workspace, task, async (now, set) => {
				if (now.status !== "ready" || now.session === "") return;
				await tell(
					root,
					now.session,
					`A person asked for changes before merging:\n\n${text}\n\nMake the changes, push, wait for the checks, and call rocket__task__done again.`,
				);
				await set({ status: "working", reviewer: "", note: text });
			});
		},
		reply: (root, workspace, task, text) => act(root, workspace, task, "reply", { text }),
		doneQuick: (root, workspace, task) => act(root, workspace, task, "merge"),
		stop: (root, workspace, task) => act(root, workspace, task, "stop"),
		noteError: async (root, workspace, task, note) => {
			await withTask(root, workspace, task, async (_now, set) => {
				await set({ note });
			});
		},
		attendError: async (root, workspace, task, said) => {
			const ref = await root.get(TaskKind.contract, { workspace, thing: task });
			try {
				await withTicks(ref, "ops")?.attend({ waiting: true, said }, root);
			} finally {
				ref.release();
			}
		},
	});
	const Info = rocketPlugin.thingValue(TaskKind, "state", { version: 1, schema: TaskFields, empty: EMPTY });

	const Spent = rocketPlugin.thingValue(TaskKind, "usage", { version: 1, schema: Usage, empty: UNSPENT });

	const Call = rocketPlugin.thingValue(TaskKind, "attention", { version: 1, schema: Attention, empty: MOVING });

	const Now = rocketPlugin.thingValue(TaskKind, "activity", { version: 1, schema: Activity, empty: QUIET });

	const How = rocketPlugin.thingValue(TaskKind, "mode", { version: 1, schema: ModeSchema, empty: BUILT });

	const Shown = rocketPlugin.thingValue(TaskKind, "proof", { version: 1, schema: Proof, empty: UNPROVEN });

	thingServer(host, TaskKind, {
		values: [Info, Spent, Call, Now, How, Shown],
		implement: ({ thing, workspace, self }) => {
			const info = Info.at(self, thing);
			const spent = Spent.at(self, thing);
			const attention = Call.at(self, thing);
			const activity = Now.at(self, thing);
			const mode = How.at(self, thing);
			const shown = Shown.at(self, thing);
			const store = self.get(RocketStore, {});
			const requests = self.get(RocketRequests, {});
			const syncRequest = (ctx: Root) => requests.sync({ workspace, task: thing }, ctx);
			/** Tells the person's phone, if Pushover is set up; never holds the task up. */
			const phone = (what: string, words: string, ctx: Root) =>
				void store
					.push({ title: `${what}: ${titleOf(info.value.value.goal)}`, message: plain(words) }, ctx)
					.catch(() => {});
			const calls = Object.fromEntries(
				ATTENTION.map((key) => [key, () => self.derive([attention.value], ([now]) => now[key])]),
			) as { [K in keyof Attention]: () => Watchable<Attention[K]> };
			/** The task moves again: it waits for nobody. */
			const moving = async (ctx: Root) => {
				if (attention.value.value.waiting) await attention.update(() => MOVING, ctx);
			};
			const usage = Object.fromEntries(
				SPENT.map((key) => [key, () => self.derive([spent.value], ([now]) => now[key])]),
			) as { [K in keyof Usage]: () => Watchable<number> };
			const runtime = self.registry(ServerRuntime);
			const field = <K extends keyof TaskFields>(key: K) => [key, () => self.derive([info.value], ([s]) => s[key])];
			const state = Object.fromEntries(FIELDS.map(field)) as {
				[K in keyof TaskFields]: () => Watchable<TaskFields[K]>;
			};
			return {
				...state,
				...usage,
				...calls,
				doing: () => self.derive([activity.value], ([now]) => now.doing),
				quick: () => self.derive([mode.value], ([now]) => now.quick),
				proof: () => self.derive([shown.value], ([now]) => now.proof),
				request: () =>
					self.derive([requests.active], ([list]) => list.find((one) => one.task === thing)?.request ?? ""),
				prove: async (entry, ctx) => {
					await shown.update((now) => ({ proof: [...now.proof, entry].slice(-PROOFS) }), ctx);
					const named = new Set(shown.value.value.proof.flatMap((one) => one.seen.map(({ id }) => id)));
					await prune(folderOf(runtime.value.dataDir, thing), named);
					return null;
				},
				spend: async ({ tokens, micros, doing }, ctx) => {
					if (tokens > 0 || micros > 0)
						await spent.update(
							(now) => ({ ...now, tokens: now.tokens + tokens, micros: now.micros + micros }),
							ctx,
						);
					if (doing !== undefined && doing !== activity.value.value.doing)
						await activity.update(() => ({ doing }), ctx);
					// A model answered: its session is at work again.
					const wasWaiting = attention.value.value.waiting;
					await moving(ctx);
					if (wasWaiting) await syncRequest(ctx);
					return null;
				},
				attend: async ({ waiting, said }, ctx) => {
					const was = attention.value.value;
					await attention.update(() => (waiting ? { waiting, said, waitingAt: Date.now() } : MOVING), ctx);
					if (waiting && !(was.waiting && was.said === said)) phone("Waiting on you", said, ctx);
					await syncRequest(ctx);
					return null;
				},
				reply: async ({ text }, ctx) => {
					const task = info.value.value;
					const to = task.status === "reviewing" ? task.reviewer : task.session;
					if (to === "" || task.status === "merged")
						throw invalid("args", "rocket: nobody is waiting for an answer");
					await runtime.value.host.root((root) => tell(root, to, text.trim()), ctx);
					if (task.status === "stopped") await info.update((now) => ({ ...now, status: "working" as const }), ctx);
					await moving(ctx);
					await syncRequest(ctx);
					return null;
				},
				diff: async () => {
					const pr = parsePr(info.value.value.pr);
					if (pr === undefined) return [];
					return drawDiff(await prDiff(pr.repository, pr.number));
				},
				pull: async (_args, ctx): Promise<PullRead> => {
					// Only this task's pull request: the caller never names one, so Read cannot become a GitHub proxy.
					const pr = parsePr(info.value.value.pr);
					if (pr === undefined) return { kind: "none" };
					try {
						const view = await prView(pr.repository, pr.number);
						// If the pull request was merged directly on GitHub while ready, reflect that and clear the open request.
						if (view.status === "merged" && info.value.value.status === "ready") {
							await info.update((now) => ({ ...now, status: "merged" as const, note: "" }), ctx);
							await spent.update((now) => ({ ...now, endedAt: now.endedAt || Date.now() }), ctx);
							await moving(ctx);
							await syncRequest(ctx);
						}
						return {
							kind: "read",
							number: view.number,
							title: view.title,
							url: view.url,
							status: view.status,
							failing: view.checks.failing,
							running: view.checks.running,
							passed: view.checks.passed,
						};
					} catch {
						return { kind: "unavailable" };
					}
				},
				evidence: async ({ id, from }) => {
					const named = shown.value.value.proof.some((one) => one.seen.some((file) => file.id === id));
					const piece = named
						? await readPiece(folderOf(runtime.value.dataDir, thing), id, from, PIECE_BYTES)
						: undefined;
					if (piece === undefined) throw invalid("args", "rocket: that file is not kept");
					return piece;
				},
				merge: async (_args, ctx) => {
					const task = info.value.value;
					const pr = parsePr(task.pr);
					// A quick task has nothing to merge: its person closes it, whenever they have what they asked for.
					if (mode.value.value.quick) {
						if (task.status === "merged") return null;
						await runtime.value.host.root((root) => halt(root, task.session), ctx);
						await info.update((now) => ({ ...now, status: "merged" as const, note: "" }), ctx);
						await spent.update((now) => ({ ...now, endedAt: Date.now() }), ctx);
						await moving(ctx);
						await syncRequest(ctx);
						return null;
					}
					if (task.status !== "ready" || pr === undefined) throw invalid("args", "rocket: nothing to merge yet");
					// What merges is what was reviewed: GitHub refuses it when something was pushed since.
					const reviewed = shown.value.value.proof.findLast((one) => one.by === "reviewer")?.commit ?? "";
					try {
						await mergePr(pr.repository, pr.number, reviewed);
					} catch (error) {
						const why = String((error as Error).message);
						throw invalid(
							"args",
							/head (branch|commit|sha)[^\n]*(modified|match|expected)/i.test(why)
								? "rocket: the pull request changed after its review. Ask the builder to hand it over again."
								: `rocket: GitHub refused the merge: ${why}`,
						);
					}
					await info.update((now) => ({ ...now, status: "merged" as const, note: "" }), ctx);
					await spent.update((now) => ({ ...now, endedAt: Date.now() }), ctx);
					await moving(ctx);
					await syncRequest(ctx);
					return null;
				},
				stop: async (_args, ctx) => {
					const task = info.value.value;
					if (task.status === "merged") return null;
					// A session's control takes the server only.
					await runtime.value.host.root(async (root) => {
						await halt(root, task.session);
						await halt(root, task.reviewer);
					}, ctx);
					await info.update((now) => ({ ...now, status: "stopped" as const, reviewer: "" }), ctx);
					await moving(ctx);
					await syncRequest(ctx);
					return null;
				},
				brief: (_args, ctx) => store.instructions({ repository: info.value.value.repository }, ctx),
				set: async (change, ctx) => {
					const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
					const before = info.value.value.status;
					await info.update((now) => ({ ...now, ...given }), ctx);
					if (change.status !== undefined) await moving(ctx);
					if (change.status !== before && change.status === "ready")
						phone("Ready to merge", change.note ?? "", ctx);
					if (change.status !== before && change.status === "stopped") phone("Stopped", change.note ?? "", ctx);
					if (change.status !== undefined || change.note !== undefined || change.pr !== undefined)
						await syncRequest(ctx);
					return null;
				},
			};
		},
		accepts: { 7: {}, 8: {} },
		making: async ({ thing, input, by }, ctx) => {
			const quick = input.quick === true;
			// A quick task may have no repository; a built one is a pull request in one.
			const repository = quick && input.repository.trim() === "" ? "" : repositoryOf(input.repository);
			if (repository === undefined) throw invalid("args", "rocket: name the repository as owner/name");
			if (by.kind !== "person") throw invalid("args", "rocket: a person starts a task");
			await Info.start(
				thing,
				{
					...EMPTY,
					goal: input.goal.trim(),
					repository,
					model: input.model ?? null,
					owner: by.person,
					startedAt: Date.now(),
				},
				ctx,
			);
			await Spent.start(thing, UNSPENT, ctx);
			await Call.start(thing, MOVING, ctx);
			await How.start(thing, { quick }, ctx);
		},
		// Starting the builder is all a new task waits for. A start that fails stops the task and says why.
		made: async ({ thing, workspace }, ctx) => {
			await withTask(ctx, workspace, thing, async (task, set, brief) => {
				if (task.session !== "") return;
				try {
					// The project's standing instructions go with every task in it; a read that fails holds no task up.
					const standing = await brief().catch(() => "");
					const prompt = `${task.quick ? quickPrompt(task) : builderPrompt(task)}${
						standing === "" ? "" : `\n\nThis project's standing instructions, from its person:\n${standing}`
					}`;
					await startSession(ctx, workspace, task, titleOf(task.goal), prompt, (session) => set({ session }));
				} catch (error) {
					await set({
						status: "stopped",
						note: `The builder could not start: ${String((error as Error).message)}`,
					});
				}
			});
		},
		/** Its pictures, recordings and request tracking go with it. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(RocketStore, {})).forget({ task: thing }, ctx);
			await (await ctx.get(RocketRequests, {})).forget({ task: thing }, ctx);
		},
	});

	host.serve(
		RocketRemote,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			const asServer = <T>(ctx: Root, fn: (root: Root) => Promise<T>) => runtime.value.host.root(fn, ctx);
			/** The task this session works for. A reviewer's task forgets it once it reports, and most sessions work for none: remembered. */
			const working = async (root: Root) => {
				let found = works.get(session);
				if (found === undefined) {
					found = (await taskOf(root, session, "session")) ?? (await taskOf(root, session, "reviewer")) ?? null;
					if (works.size > 5000) works.clear();
					works.set(session, found);
				}
				return found;
			};
			return {
				spent: ({ tokens, micros, doing }, ctx) =>
					asServer(ctx, async (root) => {
						const found = await working(root);
						if (found === null) return null;
						const ref = await root.get(TaskKind.contract, {
							workspace: found.workspace,
							thing: found.thing as TaskId,
						});
						try {
							await withTicks(ref, "ops")?.spend(
								{ tokens, micros, ...(doing !== undefined ? { doing } : {}) },
								root,
							);
						} finally {
							ref.release();
						}
						return null;
					}),
				idle: ({ said }, ctx) =>
					asServer(ctx, async (root) => {
						const found = await working(root);
						if (found === null) return null;
						const ref = await root.get(TaskKind.contract, {
							workspace: found.workspace,
							thing: found.thing as TaskId,
						});
						try {
							const read = withTicks(ref, "read");
							const ops = withTicks(ref, "ops");
							if (read === undefined || ops === undefined) return null;
							// The task waits on this session only while it is the one that must act.
							const builds = read.status.value === "working" && read.session.value === session;
							const reviews = read.status.value === "reviewing" && read.reviewer.value === session;
							if (!builds && !reviews) return null;
							const words = said.trim().slice(-4000);
							// A quick task never hands a pull request over: if its last words name one of this repository, keep it.
							if (builds && read.pr.value === "") {
								const opened = pullIn(words, read.repository.value);
								if (opened !== undefined) await ops.set({ pr: opened }, root);
							}
							await ops.attend(
								{
									waiting: true,
									said: reviews
										? `The reviewer stopped without a verdict.${words === "" ? "" : `\n\n${words}`}`
										: words !== ""
											? words
											: read.quick.value
												? "Done."
												: "The builder stopped without handing over a pull request.",
								},
								root,
							);
						} finally {
							ref.release();
						}
						return null;
					}),
				keep: (piece, ctx) =>
					asServer(ctx, async (root): Promise<ToolAnswer> => {
						const found = await working(root);
						if (found === null) return no("This session works for no Rocket task.");
						const why = await addPiece(folderOf(runtime.value.dataDir, found.thing), piece);
						return why === undefined ? { ok: true, message: "" } : no(why);
					}),
				done: ({ pr: url, checked, seen: files, untested }, ctx) =>
					asServer(ctx, async (root): Promise<ToolAnswer> => {
						const found = await taskOf(root, session, "session");
						if (found === undefined) return no("This session builds no Rocket task.");
						const answer = await withTask(
							root,
							found.workspace,
							found.thing,
							async (task, set, _brief, prove) => {
								if (task.status === "merged") return no("This task is merged already.");
								const pr = parsePr(url);
								if (pr === undefined)
									return no("Give the pull request's URL (https://github.com/owner/name/pull/1).");
								if (pr.repository.toLowerCase() !== task.repository.toLowerCase())
									return no(`The pull request must be in ${task.repository}.`);
								let seen: Awaited<ReturnType<typeof prChecks>>;
								try {
									seen = await prChecks(pr.repository, pr.number);
								} catch (error) {
									return no(`Rocket could not read the pull request: ${String((error as Error).message)}`);
								}
								if (!seen.open) return no("That pull request is not open.");
								if (seen.checks === "failed")
									return no(
										"Its checks are failing. Read them with `gh pr checks`, fix, push, then call again.",
									);
								if (seen.checks === "pending")
									return no(
										`Its checks are still running. Wait with \`gh pr checks ${url} --watch\`, then call again.`,
									);
								if (checked.length === 0)
									return no(
										"Say what you checked: for each thing, the command or steps and what came out. Your person reads it before merging.",
									);
								await halt(root, task.reviewer);
								// A round counts the reviewer sending it back; a person stepping in starts the count again.
								const round =
									task.status === "working" ? task.round + 1 : task.status === "reviewing" ? task.round : 1;
								await prove({
									by: "builder",
									round,
									pass: true,
									commit: seen.commit,
									checked,
									seen: await described(folderOf(runtime.value.dataDir, found.thing), files),
									untested: untested.trim(),
									findings: "",
									github: [...seen.github],
								});
								await startSession(
									root,
									found.workspace,
									task,
									`Review: ${titleOf(task.goal)}`,
									reviewerPrompt(task, url),
									(reviewer) => set({ pr: url, reviewer, status: "reviewing", round, note: "" }),
								);
								return {
									ok: true,
									message: "A reviewer is reading it. End your turn; findings arrive as a message.",
								};
							},
						);
						if (!answer.ok) await drop(folderOf(runtime.value.dataDir, found.thing), files);
						return answer;
					}),
				review: ({ pass, commit, checked, seen: files, findings }, ctx) =>
					asServer(ctx, async (root): Promise<ToolAnswer> => {
						const found = await taskOf(root, session, "reviewer");
						if (found === undefined) return no("This session reviews no Rocket task.");
						const answer = await withTask(
							root,
							found.workspace,
							found.thing,
							async (task, set, _brief, prove) => {
								if (!pass && findings.trim() === "") return no("Say what must change, or pass it.");
								if (pass && checked.length === 0)
									return no(
										"Say what you checked, how, and what you saw: your person reads it before merging.",
									);
								const pr = parsePr(task.pr);
								if (pr === undefined) return no("The task has no pull request.");
								let seen: Awaited<ReturnType<typeof prChecks>>;
								try {
									seen = await prChecks(pr.repository, pr.number);
								} catch (error) {
									return no(`Rocket could not read the pull request: ${String((error as Error).message)}`);
								}
								// The verdict is on the commit that would merge, not one from before a later push.
								if (seen.commit !== "" && !sameCommit(commit, seen.commit))
									return no(
										`The pull request is at ${seen.commit} now, not ${commit}. Check that commit out, read what changed, then report on it.`,
									);
								if (pass && seen.checks !== "passed")
									return no(
										seen.checks === "failed"
											? "Its checks are failing on GitHub: that is a finding, not a pass."
											: `Its checks are still running. Wait with \`gh pr checks ${task.pr} --watch\`, then report again.`,
									);
								await prove({
									by: "reviewer",
									round: task.round,
									pass,
									commit: seen.commit,
									checked,
									seen: await described(folderOf(runtime.value.dataDir, found.thing), files),
									untested: "",
									findings: pass ? "" : findings.trim(),
									github: [...seen.github],
								});
								if (pass) {
									await set({ status: "ready", reviewer: "", note: "" });
									return { ok: true, message: "Recorded: passed." };
								}
								if (task.round >= REVIEW_ROUNDS) {
									const note = `The reviewer still objects after ${REVIEW_ROUNDS} rounds:\n${findings.trim()}`;
									await set({ status: "ready", reviewer: "", note });
								} else {
									await set({ status: "working", reviewer: "", note: findings.trim() });
									await tell(
										root,
										task.session,
										`The reviewer found things that must change before this can merge:\n\n${findings.trim()}\n\nFix each one (or say in the pull request why it is wrong), push, wait for the checks, and call rocket__task__done again.`,
									);
								}
								return { ok: true, message: "Recorded: sent back." };
							},
						);
						if (!answer.ok) await drop(folderOf(runtime.value.dataDir, found.thing), files);
						return answer;
					}),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("rocket: a session's agents only"),
				),
		},
	);

	/** The version of Rocket that is out; none when it can't be read (no network, or tests). */
	const released = async (): Promise<string | undefined> => {
		const from = process.env.ROCKET_RELEASE_URL ?? (process.env.ROCKET_OFFLINE === "1" ? undefined : RELEASE);
		if (from === undefined) return undefined;
		try {
			const answered = await fetch(from, { signal: AbortSignal.timeout(10_000) });
			return answered.ok ? versionIn(await answered.text()) : undefined;
		} catch {
			return undefined;
		}
	};

	// The owner's side: automations and API keys. A person who owns this Pi, signed in; never an agent or an API key.
	const ownersOnly: Admit<typeof RocketAdmin, PiRoamPrincipal> = (_params, principal, self) => {
		if (principal.kind !== "person") return constant(deny("rocket: the Pi's owner only"));
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive(
			[access.owner],
			([owner]): Admission<{ person: PersonId }> =>
				owner === true ? allow({ person: principal.person }) : deny("rocket: the Pi's owner only"),
		);
	};
	const base = rocketPlugin.route("v1");
	// A proof's pictures and recordings show from blobs the page made of bytes it read from the task.
	contribute(host, rocketPlugin.id("proof-media"), (self) =>
		self.contribute(Http, { csp: { "img-src": ["blob:"], "media-src": ["blob:"] } }),
	);

	host.serve(
		RocketAdmin,
		(_params, _principal, { person }, self) => {
			const store = self.get(RocketStore, {});
			return {
				automations: store.automations,
				failures: store.failures,
				keys: store.keys,
				base: constant(base),
				pushover: store.pushover,
				projects: store.projects,
				saveProject: (given, ctx) => store.putProject(given, ctx),
				setPushover: (given, ctx) => store.setPushover(given, ctx),
				removePushover: (_args, ctx) => store.removePushover({}, ctx),
				repositories: async ({ fresh }) => {
					try {
						return [...(await repositories(fresh === true))];
					} catch (error) {
						throw invalid(
							"args",
							`rocket: GitHub's repositories could not be listed: ${String((error as Error).message)}`,
						);
					}
				},
				newest: async () => {
					const version = await released();
					return version === undefined ? {} : { version };
				},
				testPushover: (_args, ctx) =>
					store.push(
						{ title: "Rocket can reach you", message: "This is what a task that needs you looks like." },
						ctx,
					),
				saveAutomation: async (input, ctx) => {
					const repository = repositoryOf(input.repository);
					if (repository === undefined) throw invalid("args", "rocket: name the repository as owner/name");
					if (input.every !== "hours" && parseTime(input.at) === undefined)
						throw invalid("args", "rocket: give the time as HH:MM");
					if (!knownZone(input.zone)) throw invalid("args", "rocket: unknown time zone");
					const before = store.automations.value.find((one) => one.id === input.id);
					const when = { every: input.every, hours: input.hours, at: input.at, zone: input.zone };
					const moved =
						before === undefined ||
						!before.enabled ||
						before.every !== when.every ||
						before.hours !== when.hours ||
						before.at !== when.at ||
						before.zone !== when.zone;
					const one: Automation = {
						id: before?.id ?? newId(),
						workspace: input.workspace,
						goal: input.goal.trim(),
						repository,
						model: input.model ?? before?.model ?? null,
						owner: before?.owner ?? person,
						...when,
						enabled: input.enabled,
						nextAt: !input.enabled ? 0 : moved ? nextRun(when, Date.now()) : before.nextAt,
						lastAt: before?.lastAt ?? 0,
						lastTask: before?.lastTask ?? "",
						runs: before?.runs ?? 0,
					};
					await store.putAutomation(one, ctx);
					return one;
				},
				removeAutomation: ({ id }, ctx) => store.dropAutomation({ id }, ctx),
				runAutomation: ({ id }, ctx) => store.run({ id }, ctx),
				createKey: ({ name, scope, workspace }, ctx) =>
					store.createKey({ name, scope, workspace, owner: person }, ctx),
				removeKey: ({ id }, ctx) => store.dropKey({ id }, ctx),
			};
		},
		{ admit: ownersOnly },
	);

	// The HTTP API: the same loop for scripts and other tools. A key in `Authorization: Bearer` is the only way in; a
	// key reaches the tasks of the place it was made for, and a `read` key changes nothing.
	contribute(host, rocketPlugin.id("http-v1"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(RocketStore, {});
		const handler = async (request: HttpRequest, ctx: Context): Promise<HttpResponse> => {
			const site = request.headers.get("sec-fetch-site");
			if (site !== null && site !== "same-origin" && site !== "none")
				return refuse(403, "cross_site", "Rocket's API is not for other sites' pages.");
			const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
			if (token === undefined) return refuse(401, "no_key", "Send an API key as Authorization: Bearer <key>.");
			const key = await store.verify({ token }, ctx);
			if (!key.ok) return refuse(401, "bad_key", "That API key is unknown or was removed.");
			const path = (request.params["*"] ?? "").split("/").filter((part) => part !== "");
			const route = `${request.method.toUpperCase()} /${path.map((part, at) => (at === 1 ? ":id" : part)).join("/")}`;
			const known = ENDPOINTS.find(([method, pattern]) => `${method} ${pattern}` === route);
			if (known === undefined)
				return refuse(404, "not_found", `No such endpoint: ${request.method} /${path.join("/")}`);
			if (known[2] === "write" && key.scope !== "write")
				return refuse(403, "read_only", "This key only reads. Make one that can write.");
			const id = path[1] ?? "";
			const text = (value: unknown) => (typeof value === "string" ? value : "");
			/** One operation of the API, as the key's place; throws with what went wrong. */
			const run = (does: Operation, args: Record<string, unknown>): Promise<unknown> =>
				runtime.value.host.root(async (root): Promise<unknown> => {
					const workspace = await placeOf(root, key.workspace);
					const task = text(args.id);
					switch (does) {
						case "tasks.list": {
							const all = await snapshots(root, workspace);
							const only = typeof args.repository === "string" ? args.repository.toLowerCase() : null;
							// A task's proof is long: it comes with the task read on its own.
							return all
								.filter((one) => only === null || one.repository.toLowerCase() === only)
								.map(({ proof: _proof, ...one }) => one);
						}
						case "stats":
							return statsOf(await snapshots(root, workspace), Date.now());
						case "tasks.get":
							return snapshot(root, workspace, task);
						case "tasks.start": {
							const goal = text(args.goal).trim();
							const quick = args.quick === true;
							if (goal === "" || (!quick && typeof args.repository !== "string"))
								throw invalid(
									"args",
									"rocket: give { goal, repository }; the repository is optional with quick: true",
								);
							const made = await makeThing(
								await root.get(Things, {}),
								TaskKind,
								{
									workspace,
									name: titleOf(goal),
									input: { goal, repository: text(args.repository), ...(quick ? { quick } : {}) },
									by: { kind: "person", person: key.owner as PersonId },
								},
								root,
							);
							return snapshot(root, workspace, made.thing);
						}
						case "tasks.reply":
							if (text(args.text).trim() === "") throw invalid("args", "rocket: give { text }");
							await act(root, workspace, task, "reply", { text: text(args.text) });
							return snapshot(root, workspace, task);
						case "tasks.merge":
						case "tasks.stop":
							await act(root, workspace, task, does === "tasks.merge" ? "merge" : "stop");
							return snapshot(root, workspace, task);
						case "projects.list": {
							const tasks = await snapshots(root, workspace);
							const saved = store.projects.value;
							const names = new Map<string, string>();
							for (const name of [...tasks.map((one) => one.repository), ...saved.map((one) => one.repository)])
								if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
							return [...names].map(([lower, repository]) => {
								const own = tasks.filter((one) => one.repository.toLowerCase() === lower);
								return {
									repository,
									instructions:
										saved.find((one) => one.repository.toLowerCase() === lower)?.instructions ?? "",
									tasks: own.length,
									waiting: own.filter((one) => one.waiting || one.status === "ready").length,
								};
							});
						}
						case "projects.set": {
							if (typeof args.repository !== "string" || typeof args.instructions !== "string")
								throw invalid("args", "rocket: give { repository, instructions }");
							const repository = args.repository.trim() === "" ? "" : repositoryOf(args.repository);
							if (repository === undefined) throw invalid("args", "rocket: name the repository as owner/name");
							if (args.instructions.length > 16000)
								throw invalid("args", "rocket: instructions are at most 16,000 characters");
							await store.putProject({ repository, instructions: args.instructions }, root);
							return { repository, instructions: args.instructions.trim() };
						}
						case "automations.list":
							return store.automations.value.filter((one) => one.workspace === key.workspace);
						case "automations.run": {
							const one = store.automations.value.find((other) => other.id === task);
							if (one === undefined || one.workspace !== key.workspace)
								throw invalid("args", "rocket: no such automation");
							return store.run({ id: task }, root);
						}
					}
				}, ctx);
			try {
				if (route === "POST /mcp") {
					const reply = await answerMcp(await request.json(), key.scope, version, run);
					return reply === null ? answer(202, {}) : answer(200, reply);
				}
				const body = request.method.toUpperCase() === "POST" ? await request.json().catch(() => ({})) : {};
				const args = { ...(typeof body === "object" && body !== null ? body : {}), id } as Record<string, unknown>;
				switch (route) {
					case "GET /tasks": {
						const repository = request.query.get("repository");
						return answer(200, { data: await run("tasks.list", repository === null ? {} : { repository }) });
					}
					case "GET /stats":
						return answer(200, { data: await run("stats", {}) });
					case "GET /tasks/:id":
						return answer(200, { data: await run("tasks.get", args) });
					case "POST /tasks":
						return answer(201, { data: await run("tasks.start", args) });
					case "POST /tasks/:id/merge":
						return answer(200, { data: await run("tasks.merge", args) });
					case "POST /tasks/:id/stop":
						return answer(200, { data: await run("tasks.stop", args) });
					case "POST /tasks/:id/reply":
						return answer(200, { data: await run("tasks.reply", args) });
					case "GET /projects":
						return answer(200, { data: await run("projects.list", {}) });
					case "POST /projects":
						return answer(200, { data: await run("projects.set", args) });
					case "GET /automations":
						return answer(200, { data: await run("automations.list", {}) });
					default:
						return answer(201, { data: await run("automations.run", args) });
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : "The request failed.";
				return refuse(/no such|not found|can't be opened/i.test(message) ? 404 : 400, "failed", message);
			}
		};
		const route = { public: true as const, handler };
		self.contribute(Http, { routes: { [`GET ${base}/*`]: route, [`POST ${base}/*`]: route } });
	});
});
