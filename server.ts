// Rocket on the server: the task kind, and the loop that carries a task from a goal to a reviewed pull request.
//
//   made ──▶ working ──done (checks green)──▶ reviewing ──pass──▶ ready ──a person merges──▶ merged
//               ▲                                 │
//               └────────── findings ─────────────┘   (after REVIEW_ROUNDS the person decides)

import { execFile } from "node:child_process";
import { pluginFile } from "@earendil-works/chord/plugins";
import {
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	invalid,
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
import { makeWorkspace, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type FileDiff,
	REVIEW_ROUNDS,
	RocketRemote,
	type TaskChange,
	TaskFields,
	type TaskId,
	TaskKind,
	type ToolAnswer,
} from "./contract.ts";
import { mergePr, parsePr, prChecks, prDiff } from "./github.ts";
import { rocketPlugin } from "./plugin.ts";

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
3. Prove it. Run the repository's tests, linters and build, then run the real thing and exercise what you changed. Fix what fails. Never weaken, skip or delete a check to get green.
4. Commit, push, and open a pull request with \`gh pr create\`. Its description says what changed and how you verified it.
5. Wait for its checks with \`gh pr checks --watch\` and fix what fails.
6. Call rocket__task__done with the pull request's URL. It is refused while checks are failing or running. A reviewer with fresh eyes then reads the pull request; findings come back to you as a message: fix them, push, and call rocket__task__done again.

Where the task leaves a choice open, take the most reasonable reading and say so in the pull request. Do not merge. Stop only when truly blocked, and then say exactly what you need.`;
}

function reviewerPrompt(task: TaskFields, pr: string): string {
	return `You are reviewing a pull request you did not write: ${pr}

It was asked to do this, and nothing else:
${task.goal}

Read it with \`gh pr diff ${pr}\`; check it out (\`gh repo clone ${task.repository} repo\`, then \`gh pr checkout ${pr}\` inside) to read the code around the change and to run it. Change nothing.

Fail it only for things that must change before a merge: it does not do the task, a bug or regression, a check weakened or skipped to get green, missing tests for new behaviour, a security problem, or changes the task did not ask for. Style and taste are not findings.

Report with rocket__task__review: \`pass: true\` and empty findings, or \`pass: false\` and the findings, each with its file and line and what must change. Then end your turn.`;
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

/** Makes a session beside the task for `task.owner` and gives it its first message. */
async function startSession(root: Root, workspace: WorkspaceId, task: TaskFields, name: string, prompt: string) {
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
	await tell(root, session, prompt);
	return session;
}

/** Runs `fn` with a task's fields and its writer, as the server. */
async function withTask<T>(
	root: Root,
	workspace: WorkspaceId,
	thing: string,
	fn: (task: TaskFields, set: (change: TaskChange) => Promise<null>) => Promise<T>,
): Promise<T> {
	const ref = await root.get(TaskKind.contract, { workspace, thing: thing as TaskId });
	try {
		const read = withTicks(ref, "read");
		const ops = withTicks(ref, "ops");
		if (read === undefined || ops === undefined) throw invalid("args", "rocket: the task can't be opened");
		const task = Object.fromEntries(FIELDS.map((key) => [key, read[key].value])) as TaskFields;
		return await fn(task, (change) => ops.set(change, root));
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

const no = (message: string): ToolAnswer => ({ ok: false, message });

export default defineFacet((host) => {
	const Info = rocketPlugin.thingValue(TaskKind, "state", { version: 1, schema: TaskFields, empty: EMPTY });

	thingServer(host, TaskKind, {
		values: [Info],
		implement: ({ thing, self }) => {
			const info = Info.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const field = <K extends keyof TaskFields>(key: K) => [key, () => self.derive([info.value], ([s]) => s[key])];
			const state = Object.fromEntries(FIELDS.map(field)) as {
				[K in keyof TaskFields]: () => Watchable<TaskFields[K]>;
			};
			return {
				...state,
				diff: async () => {
					const pr = parsePr(info.value.value.pr);
					if (pr === undefined) return [];
					return drawDiff(await prDiff(pr.repository, pr.number));
				},
				merge: async (_args, ctx) => {
					const task = info.value.value;
					const pr = parsePr(task.pr);
					if (task.status !== "ready" || pr === undefined) throw invalid("args", "rocket: nothing to merge yet");
					try {
						await mergePr(pr.repository, pr.number);
					} catch (error) {
						throw invalid("args", `rocket: GitHub refused the merge: ${String((error as Error).message)}`);
					}
					await info.update((now) => ({ ...now, status: "merged" as const, note: "" }), ctx);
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
					return null;
				},
				set: async (change, ctx) => {
					const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
					await info.update((now) => ({ ...now, ...given }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			const repository = input.repository
				.trim()
				.replace(/^https?:\/\/github\.com\//, "")
				.replace(/(\.git|\/)$/, "");
			if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw invalid("args", "rocket: name the repository as owner/name");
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
		},
		// Starting the builder is all a new task waits for. A start that fails stops the task and says why.
		made: async ({ thing, workspace }, ctx) => {
			await withTask(ctx, workspace, thing, async (task, set) => {
				if (task.session !== "") return;
				try {
					await set({
						session: await startSession(ctx, workspace, task, titleOf(task.goal), builderPrompt(task)),
					});
				} catch (error) {
					await set({
						status: "stopped",
						note: `The builder could not start: ${String((error as Error).message)}`,
					});
				}
			});
		},
	});

	host.serve(
		RocketRemote,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			const asServer = <T>(ctx: Root, fn: (root: Root) => Promise<T>) => runtime.value.host.root(fn, ctx);
			return {
				done: ({ pr: url }, ctx) =>
					asServer(ctx, async (root): Promise<ToolAnswer> => {
						const found = await taskOf(root, session, "session");
						if (found === undefined) return no("This session builds no Rocket task.");
						return withTask(root, found.workspace, found.thing, async (task, set) => {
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
								return no("Its checks are failing. Read them with `gh pr checks`, fix, push, then call again.");
							if (seen.checks === "pending")
								return no(
									`Its checks are still running. Wait with \`gh pr checks ${url} --watch\`, then call again.`,
								);
							await halt(root, task.reviewer);
							const reviewer = await startSession(
								root,
								found.workspace,
								task,
								`Review: ${titleOf(task.goal)}`,
								reviewerPrompt(task, url),
							);
							// A round counts the reviewer sending it back; a person stepping in starts the count again.
							const round =
								task.status === "working" ? task.round + 1 : task.status === "reviewing" ? task.round : 1;
							await set({ pr: url, reviewer, status: "reviewing", round, note: "" });
							return {
								ok: true,
								message: "A reviewer is reading it. End your turn; findings arrive as a message.",
							};
						});
					}),
				review: ({ pass, findings }, ctx) =>
					asServer(ctx, async (root): Promise<ToolAnswer> => {
						const found = await taskOf(root, session, "reviewer");
						if (found === undefined) return no("This session reviews no Rocket task.");
						return withTask(root, found.workspace, found.thing, async (task, set) => {
							if (pass) {
								await set({ status: "ready", reviewer: "", note: "" });
								return { ok: true, message: "Recorded: passed." };
							}
							if (findings.trim() === "") return no("Say what must change, or pass it.");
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
						});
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
});
