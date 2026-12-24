// The rocket plugin on the server: the launchpad, projects, tasks, runs and misses with their methods; the queue
// timer; the run sessions on the sandbox; the CI route; the merge, review and revert loop.

import { timingSafeEqual } from "node:crypto";
import {
	type Admission,
	allow,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	forbidden,
	type Host,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	makeThing,
	makeWorkspace,
	OneThing,
	OwnerAccess,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	AgentKind,
	SessionControl,
	type SessionDefaults,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	CiEntry,
	type Finding,
	GithubRepos,
	type GithubSnapshot,
	Launchpad,
	type MergeGateAnswer,
	MergeRequest,
	type MergeRequestInput,
	MissFields,
	MissKind,
	ProjectFields,
	ProjectKind,
	RocketApp,
	RocketRemote,
	RunFields,
	RunKind,
	TaskFields,
	TaskKind,
	type Tier,
} from "./contract.ts";
import { mergePr, offline, pollCi } from "./git.ts";
import { GITHUB_TTL, listGithubRepos } from "./github.ts";
import { deriveSpec, evidenceProblem, raiseTier, restatementProblem, taskProblem, tierOf } from "./logic.ts";
import { rocketPlugin } from "./plugin.ts";

/** The CI route's path (`/x/rocket/ci`). */
const CI_PATH = rocketPlugin.route("ci");
/** How often the server pulls the queue (no scheduler exists on Pi Roam). */
const TICK_MS = Number(process.env.ROCKET_TICK_MS ?? 4000);

const EMPTY_PROJECT = {
	repository: "",
	machine: "",
	folder: "",
	model: null,
	protectedPaths: [] as string[],
	rulesPath: ".rocket/rules.md",
	allowHost: false,
} as unknown as ProjectFields;
const EMPTY_TASK = {
	goal: "",
	doneWhen: [] as string[],
	outOfScope: "",
	project: "",
	projectName: "",
	repository: "",
	owner: "",
	status: "queued" as const,
	tier: "",
} as unknown as TaskFields;
const EMPTY_RUN = {
	task: "",
	project: "",
	projectName: "",
	title: "",
	repository: "",
	owner: "",
	session: "",
	reviewerSession: "",
	machine: "",
	model: "",
	station: "spec",
	round: 1,
	failedRounds: 0,
	reviewRound: 0,
	restated: [],
	stamp: "none",
	checkEvidence: [],
	commands: [],
	screenshots: [],
	files: [],
	tier: "medium",
	tierRaisedBy: "",
	pr: "",
	prNumber: 0,
	headSha: "",
	ci: "none",
	ciUrl: "",
	findings: [],
	outcome: "running",
	awaiting: false,
	cost: 0,
	changesOpened: false,
	revertedAt: 0,
	startedAt: 0,
	endedAt: 0,
	stopReason: "",
} as unknown as RunFields;
const EMPTY_MISS = {
	sourceRun: "",
	whatWentWrong: "",
	level: "test" as const,
	constraintTask: "",
	proof: "",
	status: "open" as const,
} as unknown as MissFields;

// A loose shape for a thing opened with ticks (read gives value watchers; other ticks give methods).
type LooseRead = Record<string, { readonly value: unknown }>;
// biome-ignore lint/suspicious/noExplicitAny: the ops object is opened dynamically by tick
type LooseOps = Record<string, (args: never, ctx: Ctx<PiRoamPrincipal>) => Promise<any>>;
type Opened = {
	readonly read: LooseRead;
	readonly ops: LooseOps;
	readonly launchpad: WorkspaceId;
	readonly root: Ctx<PiRoamPrincipal>;
};

/** Removes `undefined` entries from a change patch. */
function defined<T extends Record<string, unknown>>(change: T): Partial<T> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(change)) if (value !== undefined) out[key] = value;
	return out as Partial<T>;
}

function workerOnly(_params: object, principal: PiRoamPrincipal) {
	return constant(
		principal.kind === "worker" ? allow({ session: principal.session }) : deny("rocket: a session's agents only"),
	);
}

/** The launchpad under Pi (the first one); `undefined` when none was made. */
async function firstLaunchpad(ctx: Ctx<PiRoamPrincipal>): Promise<WorkspaceId | undefined> {
	const things = await ctx.get(Things, {});
	const pi = await things.pi({}, ctx);
	const ref = await ctx.get(Workspace, { workspace: pi });
	try {
		const children = await ref.children.watch(ctx);
		try {
			return children.value.rows.find((row) => row.kind === Launchpad.name && row.presence.kind === "present")
				?.workspace;
		} finally {
			await children.stop();
		}
	} finally {
		ref.release();
	}
}

/** The things of kind `kind` living right in `workspace`, as server code. */
async function thingsOfKind(
	ctx: Ctx<PiRoamPrincipal>,
	workspace: WorkspaceId,
	kind: string,
): Promise<readonly { readonly thing: string; readonly name: string }[]> {
	const things = await ctx.get(ThingsList, { workspace, kind: kind as never, from: "" });
	try {
		const listed = await things.list.watch(ctx);
		try {
			return listed.value.rows
				.filter((row) => !row.hidden && row.from === null)
				.map((row) => ({ thing: row.thing, name: row.name }));
		} finally {
			await listed.stop();
		}
	} finally {
		things.release();
	}
}

/** This device's machine id. */
async function thisDevice(ctx: Ctx<PiRoamPrincipal>): Promise<string | undefined> {
	try {
		return (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	} catch {
		return undefined;
	}
}

/** Writes a task's status as server code. */
async function markTask(
	ctx: Ctx<PiRoamPrincipal>,
	workspace: WorkspaceId,
	task: string,
	status: "queued" | "active" | "done" | "stopped",
): Promise<void> {
	const ref = await ctx.get(TaskKind.contract, { workspace, thing: task as never });
	try {
		const edit = withTicks(ref, "edit");
		if (edit !== undefined) await edit.setStatus({ status }, ctx);
	} finally {
		ref.release();
	}
}

/** Reads a task as server code. */
async function readTaskFull(
	ctx: Ctx<PiRoamPrincipal>,
	workspace: WorkspaceId,
	task: string,
): Promise<{ goal: string; doneWhen: string[]; outOfScope: string }> {
	const ref = await ctx.get(TaskKind.contract, { workspace, thing: task as never });
	try {
		const read = withTicks(ref, "read");
		return {
			goal: (read?.goal.value as string | undefined) ?? "",
			doneWhen: read === undefined ? [] : [...(read.doneWhen.value as string[])],
			outOfScope: (read?.outOfScope.value as string | undefined) ?? "",
		};
	} finally {
		ref.release();
	}
}

/** The prompt a run's session starts with: the task, its fixed checks and how the stations work. */
function runPrompt(
	runId: string,
	repository: string,
	machine: string,
	task: { goal: string; doneWhen: readonly string[]; outOfScope: string },
	rulesPath: string,
): string {
	const checks = task.doneWhen.map((check, at) => `${at + 1}. ${check}`).join("\n");
	return `You are Rocket's implementer for run ${runId} on repository ${repository}.

Task goal:
${task.goal}

Done-when checks (fixed; you cannot edit them):
${checks}

Out of scope:
${task.outOfScope}

Sandbox machine: ${machine}. Work only in this session's folder. Credentials are scoped to ${repository}; never use production access. The repo's review rules are at ${rulesPath} on main.

Use the namespace \`rocket__run\` (api("rocket__run")); every tool takes run: "${runId}".
1. Before coding, call rocket__run__restate with the done-when checks restated exactly as written above.
2. Implement the change on a branch and commit it. Every commit must carry a verification stamp: commit with the trailer \`Rocket-Verified: none\` until self-verified, then amend the commit with \`Rocket-Verified: <your summary>\` after selfVerified.
3. Self-verify: run the cheap checks, boot the app and drive the changed journey. Then call rocket__run__recordCheck for every done-when check (its 0-based index and what you observed), rocket__run__recordCommand for every command you ran and its output, rocket__run__recordScreenshot with the screenshot path (absolute, or relative to your working folder), and rocket__run__selfVerified with a one-line summary. Then open the PR and call rocket__run__openPr with its url, number, head sha, branch and the changed files. No evidence, no PR.
4. CI runs on the existing runner. When CI passes you get a message; then call rocket__run__requestReview. Fix or answer every finding (rocket__run__answerFinding) and call rocket__run__requestReview again, at most 3 rounds.
5. When the review passes, call rocket__run__requestMerge. Low tier merges on green; medium and high wait for a person. A send-back reaches you as a review comment.
6. A failed round goes back to implement. A third failed round stops the run for a person. Never weaken a check to reach green.`;
}

/** The prompt a fresh-context reviewer session starts with. */
function reviewPrompt(
	runId: string,
	repository: string,
	rulesPath: string,
	task: { goal: string; doneWhen: readonly string[]; outOfScope: string },
): string {
	const checks = task.doneWhen.map((check, at) => `${at + 1}. ${check}`).join("\n");
	return `You are Rocket's fresh-context reviewer for run ${runId} on repository ${repository}.

The task:
${task.goal}

Done-when checks:
${checks}

Out of scope: ${task.outOfScope}

Rules live on main at ${rulesPath} (run \`git show origin/main:${rulesPath}\` if it exists).

Review the diff against the base branch (\`git diff origin/main...HEAD\` and read the changed files). Judge: does the diff do the task; do the done-when checks hold; is there a logic bug, regression, or lazy path to green? Report with rocket__run__reportReview({ run: "${runId}", verdict: "pass" | "fail", findings: [{ title, detail }] }). verdict "pass" only with zero findings. Then end your turn with a one-line summary.`;
}

/** The folder a session works in, read from its agent thing; null when it can't be read. */
async function sessionLocation(
	root: Ctx<PiRoamPrincipal>,
	session: string,
): Promise<{ machine: string; folder: string } | null> {
	try {
		const rows = await thingsOfKind(root, session as WorkspaceId, AgentKind.name);
		if (rows.length === 0) return null;
		const ref = await root.get(AgentKind.contract, {
			workspace: session as WorkspaceId,
			thing: rows[0]!.thing as never,
		});
		try {
			const read = withTicks(ref, "read") as unknown as
				| { location?: { value?: { machine: string; folder: string } | null } }
				| undefined;
			const loc = read?.location?.value ?? null;
			return loc ? { machine: loc.machine, folder: loc.folder } : null;
		} finally {
			ref.release();
		}
	} catch {
		return null;
	}
}

/** Applies a CI conclusion to a run and tells its session (the CI card). */
async function applyCiResult(
	root: Ctx<PiRoamPrincipal>,
	launchpad: WorkspaceId,
	runId: string,
	status: "passed" | "failed",
	url: string,
): Promise<void> {
	const ref = await root.get(RunKind.contract, { workspace: launchpad, thing: runId as never });
	let session = "";
	let stopped = false;
	let taskId = "";
	try {
		const ops = withTicks(ref, "ops");
		const read = withTicks(ref, "read");
		if (ops === undefined || read === undefined) throw invalid("args", "rocket: run not found");
		session = read.session.value;
		taskId = read.task.value;
		await ops.ciResult({ status, url }, root);
		stopped = read.outcome.value === "stopped";
	} finally {
		ref.release();
	}
	if (stopped) await markTask(root, launchpad, taskId, "stopped");
	if (session === "") return;
	const control = await root.get(SessionControl, { session: session as SessionId });
	try {
		await control.send(
			{
				text:
					status === "passed"
						? `CI passed${url !== "" ? `: ${url}` : ""}. Call rocket__run__requestReview for run ${runId}.`
						: `CI failed${url !== "" ? `: ${url}` : ""}. Fix it, self-verify again and open the PR again for run ${runId}.`,
				author: { kind: "plugin", plugin: rocketPlugin.name, name: "CI" },
				entry: { kind: CiEntry.kind, data: { status, url } },
				requestId: `rocket:ci:${runId}:${uuidv7()}`,
				whenBusy: "followUp",
			},
			root,
		);
	} finally {
		control.release();
	}
}

export default defineFacet((host, facetSelf) => {
	serveRequestTypes(facetSelf, [MergeRequest]);

	// ---- GitHub repository suggestions (first-class GitHub support, read-only through the host gh CLI) ----
	host.serve(
		GithubRepos,
		(_params, _principal, { owner }, scope) => {
			void owner;
			const empty: GithubSnapshot = { repos: [], expires: 0, notice: "" };
			const snapshot = scope.writable<GithubSnapshot>(empty);
			let flight: Promise<boolean> | undefined;
			return {
				snapshot: scope.derive([snapshot], ([next]) => next),
				refresh: async () => {
					if (flight !== undefined) return flight;
					flight = (async () => {
						const found = await listGithubRepos();
						snapshot.set({
							repos: found.repos.slice(0, 500),
							expires: found.notice === "" ? Date.now() + GITHUB_TTL : 0,
							notice: found.notice,
						});
						return true;
					})().finally(() => {
						flight = undefined;
					});
					return flight;
				},
			};
		},
		{
			admit: (_params, principal, scope) => {
				const message = "GitHub repository suggestions are owner only.";
				if (principal.kind !== "person") return constant(deny(message));
				const access = scope.get(OwnerAccess, { callerKey: callerKey(principal) });
				return scope.derive(
					[access.owner],
					([isOwner]): Admission<{ owner: string }> =>
						isOwner ? allow({ owner: principal.person }) : deny(message),
				);
			},
		},
	);

	const ProjectInfo = rocketPlugin.thingValue(ProjectKind, "project-info", {
		version: 1,
		schema: ProjectFields,
		empty: EMPTY_PROJECT,
	});
	const TaskInfo = rocketPlugin.thingValue(TaskKind, "task-info", {
		version: 1,
		schema: TaskFields,
		empty: EMPTY_TASK,
	});
	const RunInfo = rocketPlugin.thingValue(RunKind, "run-info", {
		version: 1,
		schema: RunFields,
		empty: EMPTY_RUN,
	});
	const MissInfo = rocketPlugin.thingValue(MissKind, "miss-info", {
		version: 1,
		schema: MissFields,
		empty: EMPTY_MISS,
	});

	// ---- The launchpad: opens with the Rocket app, and its fixed Session defaults carry the app down. ------------
	workspaceServer(host, Launchpad, {
		making: async ({ parent }, ctx) => {
			const above = await nearestDefaults(parent, ctx);
			const defaults: SessionDefaults = { ...above, opensWith: RocketApp };
			return {
				opensWith: { kind: "app", app: RocketApp },
				things: [{ kind: SessionDefaultsKind, name: "Session defaults", input: { defaults }, fixed: true }],
			};
		},
	});

	// ---- Project ------------------------------------------------------------------------------------------------
	thingServer(host, ProjectKind, {
		values: [ProjectInfo],
		implement: ({ thing, self }) => {
			const info = ProjectInfo.at(self, thing);
			const fields = {
				repository: () => self.derive([info.value], ([s]) => s.repository),
				machine: () => self.derive([info.value], ([s]) => s.machine),
				folder: () => self.derive([info.value], ([s]) => s.folder),
				model: () => self.derive([info.value], ([s]) => s.model),
				protectedPaths: () => self.derive([info.value], ([s]) => s.protectedPaths),
				rulesPath: () => self.derive([info.value], ([s]) => s.rulesPath),
				allowHost: () => self.derive([info.value], ([s]) => s.allowHost),
			};
			return {
				...fields,
				update: async (change, ctx) => {
					await info.update((now) => ({ ...now, ...defined(change) }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (input.repository.trim() === "") throw invalid("args", "rocket: a project needs a repository (owner/name)");
			if (input.machine.trim() === "") throw invalid("args", "rocket: a project needs a sandbox machine");
			await ProjectInfo.start(
				thing,
				{
					repository: input.repository.trim(),
					machine: input.machine.trim(),
					folder: (input.folder ?? "").trim(),
					model: input.model ?? null,
					protectedPaths: (input.protectedPaths ?? []).map((one) => one.trim()).filter((one) => one !== ""),
					rulesPath: (input.rulesPath ?? "").trim() || ".rocket/rules.md",
					allowHost: input.allowHost ?? false,
				},
				ctx,
			);
		},
	});

	// ---- Shared: start a run for a queued task -----------------------------------------------------------------
	const startRunForTask = async (
		serverHost: Host<PiRoamPrincipal>,
		ctx: Ctx<PiRoamPrincipal>,
		launchpad: WorkspaceId,
		taskId: string,
	): Promise<string | undefined> =>
		serverHost.root(async (root) => {
			const things = await root.get(Things, {});
			// One run at a time: refuse when a run holds the runner.
			for (const row of await thingsOfKind(root, launchpad, RunKind.name)) {
				const ref = await root.get(RunKind.contract, { workspace: launchpad, thing: row.thing as never });
				try {
					const read = withTicks(ref, "read");
					if (read === undefined) continue;
					const outcome = read.outcome.value;
					const station = read.station.value;
					if (
						(outcome === "running" || outcome === "awaiting-human") &&
						station !== "stopped" &&
						station !== "merged"
					)
						throw invalid("args", "rocket: the runner is busy — one run at a time");
				} finally {
					ref.release();
				}
			}
			const taskRef = await root.get(TaskKind.contract, { workspace: launchpad, thing: taskId as never });
			let task: {
				goal: string;
				doneWhen: string[];
				outOfScope: string;
				project: string;
				projectName: string;
				repository: string;
				owner: string;
				status: string;
			};
			try {
				const read = withTicks(taskRef, "read");
				if (read === undefined) throw invalid("args", "rocket: task not readable");
				task = {
					goal: read.goal.value,
					doneWhen: [...read.doneWhen.value],
					outOfScope: read.outOfScope.value,
					project: read.project.value,
					projectName: read.projectName.value,
					repository: read.repository.value,
					owner: read.owner.value,
					status: read.status.value,
				};
			} finally {
				taskRef.release();
			}
			if (task.status !== "queued") throw invalid("args", "rocket: this task is not queued");
			if (task.owner === "") throw invalid("args", "rocket: this task has no person to run it for");
			const projectRef = await root.get(ProjectKind.contract, {
				workspace: launchpad,
				thing: task.project as never,
			});
			let project: ProjectFields;
			try {
				const read = withTicks(projectRef, "read");
				if (read === undefined) throw invalid("args", "rocket: the task's project is not readable");
				project = {
					repository: read.repository.value,
					machine: read.machine.value,
					folder: read.folder.value,
					model: read.model.value,
					protectedPaths: [...read.protectedPaths.value],
					rulesPath: read.rulesPath.value,
					allowHost: read.allowHost.value,
				};
			} finally {
				projectRef.release();
			}
			const device = await thisDevice(root);
			if (
				device !== undefined &&
				project.machine === device &&
				!project.allowHost &&
				process.env.ROCKET_ALLOW_HOST !== "1"
			)
				throw invalid("args", "rocket: the sandbox is This device — set a sandbox machine on the project");
			const owner = task.owner as never;
			const model = project.model;
			const modelLabel =
				model === null
					? "default"
					: `${model.provider}/${model.model}${model.thinking && model.thinking !== "off" ? ` (${model.thinking})` : ""}`;
			const title = task.goal.split("\n")[0]!.slice(0, 90);
			const madeRun = await makeThing(
				things,
				RunKind,
				{
					workspace: launchpad,
					name: `Run: ${title}`,
					input: {
						task: taskId as never,
						project: task.project as never,
						projectName: task.projectName,
						title,
						repository: project.repository,
						owner: task.owner,
						machine: project.machine,
						model: modelLabel,
						startedAt: Date.now(),
					},
					by: { kind: "person", person: owner },
				},
				root,
			);
			const runId = madeRun.thing;
			const madeSession = await makeWorkspace(
				things,
				SessionWorkspace,
				{
					workspace: launchpad,
					name: `Run: ${title}`.slice(0, 90),
					input: {
						shared: false,
						...(model !== null ? { model } : {}),
						location: { kind: "scratch" as const, machine: project.machine as MachineId },
					},
					by: { kind: "person", person: owner },
				},
				root,
			);
			const session = sessionOf(madeSession.workspace);
			const runRef = await root.get(RunKind.contract, { workspace: launchpad, thing: runId as never });
			try {
				const ops = withTicks(runRef, "ops");
				if (ops === undefined) throw invalid("args", "rocket: run not writable");
				await ops.attachSession({ session }, root);
			} finally {
				runRef.release();
			}
			await markTask(root, launchpad, taskId, "active");
			const control = await root.get(SessionControl, { session });
			try {
				await control.send(
					{
						text: runPrompt(runId, project.repository, project.machine, task, project.rulesPath),
						author: { kind: "plugin", plugin: rocketPlugin.name, name: "Rocket" },
						requestId: `rocket:start:${runId}`,
						whenBusy: "followUp",
					},
					root,
				);
			} finally {
				control.release();
			}
			return runId;
		}, ctx);

	// ---- Task --------------------------------------------------------------------------------------------------
	thingServer(host, TaskKind, {
		values: [TaskInfo],
		implement: ({ thing, workspace: launchpad, self }) => {
			const info = TaskInfo.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const fields = {
				goal: () => self.derive([info.value], ([s]) => s.goal),
				doneWhen: () => self.derive([info.value], ([s]) => s.doneWhen),
				outOfScope: () => self.derive([info.value], ([s]) => s.outOfScope),
				project: () => self.derive([info.value], ([s]) => s.project),
				projectName: () => self.derive([info.value], ([s]) => s.projectName),
				repository: () => self.derive([info.value], ([s]) => s.repository),
				owner: () => self.derive([info.value], ([s]) => s.owner),
				status: () => self.derive([info.value], ([s]) => s.status),
				tier: () => self.derive([info.value], ([s]) => s.tier),
			};
			return {
				...fields,
				startRun: async (_args, ctx) => {
					const run = await startRunForTask(runtime.value.host, ctx, launchpad, thing);
					return { run: run ?? "" };
				},
				cancel: async (_args, ctx) => {
					const current = info.value.value;
					if (current.status !== "queued") throw invalid("args", "rocket: only a queued task can be cancelled");
					await info.update((now) => ({ ...now, status: "stopped" }), ctx);
					return null;
				},
				requeue: async (_args, ctx) => {
					const current = info.value.value;
					if (current.status !== "stopped") throw invalid("args", "rocket: only a stopped task can be requeued");
					await info.update((now) => ({ ...now, status: "queued" }), ctx);
					return null;
				},
				setStatus: async ({ status }, ctx) => {
					await info.update((now) => ({ ...now, status }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, workspace: launchpad, input, by }, ctx) => {
			const problem = taskProblem(input);
			if (problem !== undefined) throw invalid("args", problem);
			const projects = await thingsOfKind(ctx, launchpad, ProjectKind.name);
			const projectRow = projects.find((row) => row.thing === input.project);
			if (projectRow === undefined) throw invalid("args", "rocket: the task's project does not exist here");
			const projectRef = await ctx.get(ProjectKind.contract, {
				workspace: launchpad,
				thing: input.project as never,
			});
			let repository = "";
			try {
				const read = withTicks(projectRef, "read");
				repository = read?.repository.value ?? "";
			} finally {
				projectRef.release();
			}
			const owner =
				input.owner ??
				(by.kind === "person" ? by.person : ctx.principal?.kind === "person" ? ctx.principal.person : "");
			const spec = deriveSpec(input.goal.trim(), input.doneWhen, input.outOfScope ?? "");
			await TaskInfo.start(
				thing,
				{
					goal: input.goal.trim(),
					doneWhen: spec.doneWhen,
					outOfScope: spec.outOfScope,
					project: input.project,
					projectName: projectRow.name,
					repository,
					owner,
					status: "queued",
					tier: "",
				},
				ctx,
			);
		},
	});

	// ---- Run ---------------------------------------------------------------------------------------------------
	thingServer(host, RunKind, {
		values: [RunInfo],
		implement: ({ thing, workspace: launchpad, self }) => {
			const info = RunInfo.at(self, thing);
			const fields = {
				task: () => self.derive([info.value], ([s]) => s.task),
				project: () => self.derive([info.value], ([s]) => s.project),
				projectName: () => self.derive([info.value], ([s]) => s.projectName),
				title: () => self.derive([info.value], ([s]) => s.title),
				repository: () => self.derive([info.value], ([s]) => s.repository),
				owner: () => self.derive([info.value], ([s]) => s.owner),
				session: () => self.derive([info.value], ([s]) => s.session),
				reviewerSession: () => self.derive([info.value], ([s]) => s.reviewerSession),
				machine: () => self.derive([info.value], ([s]) => s.machine),
				model: () => self.derive([info.value], ([s]) => s.model),
				station: () => self.derive([info.value], ([s]) => s.station),
				round: () => self.derive([info.value], ([s]) => s.round),
				failedRounds: () => self.derive([info.value], ([s]) => s.failedRounds),
				reviewRound: () => self.derive([info.value], ([s]) => s.reviewRound),
				restated: () => self.derive([info.value], ([s]) => s.restated),
				stamp: () => self.derive([info.value], ([s]) => s.stamp),
				checkEvidence: () => self.derive([info.value], ([s]) => s.checkEvidence),
				commands: () => self.derive([info.value], ([s]) => s.commands),
				screenshots: () => self.derive([info.value], ([s]) => s.screenshots),
				files: () => self.derive([info.value], ([s]) => s.files),
				tier: () => self.derive([info.value], ([s]) => s.tier),
				tierRaisedBy: () => self.derive([info.value], ([s]) => s.tierRaisedBy),
				pr: () => self.derive([info.value], ([s]) => s.pr),
				prNumber: () => self.derive([info.value], ([s]) => s.prNumber),
				headSha: () => self.derive([info.value], ([s]) => s.headSha),
				ci: () => self.derive([info.value], ([s]) => s.ci),
				ciUrl: () => self.derive([info.value], ([s]) => s.ciUrl),
				findings: () => self.derive([info.value], ([s]) => s.findings),
				outcome: () => self.derive([info.value], ([s]) => s.outcome),
				awaiting: () => self.derive([info.value], ([s]) => s.awaiting),
				cost: () => self.derive([info.value], ([s]) => s.cost),
				changesOpened: () => self.derive([info.value], ([s]) => s.changesOpened),
				revertedAt: () => self.derive([info.value], ([s]) => s.revertedAt),
				startedAt: () => self.derive([info.value], ([s]) => s.startedAt),
				endedAt: () => self.derive([info.value], ([s]) => s.endedAt),
				stopReason: () => self.derive([info.value], ([s]) => s.stopReason),
			};
			const send = async (session: string, text: string, ctx: Ctx<PiRoamPrincipal>, authorName = "Rocket") => {
				if (session === "") return;
				const control = await ctx.get(SessionControl, { session: session as SessionId });
				try {
					await control.send(
						{
							text,
							author: { kind: "plugin", plugin: rocketPlugin.name, name: authorName },
							requestId: `rocket:${uuidv7()}`,
							whenBusy: "followUp",
						},
						ctx,
					);
				} finally {
					control.release();
				}
			};
			const stopSession = async (session: string, ctx: Ctx<PiRoamPrincipal>) => {
				if (session === "") return;
				const control = await ctx.get(SessionControl, { session: session as SessionId });
				try {
					await control.stop({}, ctx);
				} finally {
					control.release();
				}
			};
			const taskChecks = async (ctx: Ctx<PiRoamPrincipal>, taskId: string): Promise<string[]> => {
				const task = await readTaskFull(ctx, launchpad, taskId);
				return task.doneWhen;
			};
			return {
				...fields,
				attachSession: async ({ session }, ctx) => {
					await info.update((now) => ({ ...now, session }), ctx);
					return null;
				},
				restate: async ({ checks }, ctx) => {
					const current = info.value.value;
					if (current.station !== "spec") throw invalid("args", "rocket: the checks were already restated");
					const doneWhen = await taskChecks(ctx, current.task);
					const problem = restatementProblem(doneWhen, checks);
					if (problem !== undefined) throw invalid("args", problem);
					await info.update(
						(now) => ({ ...now, restated: checks.map((one) => one.trim()), station: "implement" }),
						ctx,
					);
					return null;
				},
				evidenceCheck: async ({ index, observed }, ctx) => {
					const current = info.value.value;
					const doneWhen = await taskChecks(ctx, current.task);
					if (index < 0 || index >= doneWhen.length)
						throw invalid("args", `rocket: check index ${index} is out of range (0 to ${doneWhen.length - 1})`);
					if (observed.trim() === "") throw invalid("args", "rocket: say what you observed for this check");
					if (current.station === "spec") throw invalid("args", "rocket: restate the checks before verifying");
					const next = current.checkEvidence.filter((one) => one.index !== index);
					next.push({ index, observed: observed.trim() });
					next.sort((a, b) => a.index - b.index);
					await info.update((now) => ({ ...now, checkEvidence: next, station: "self-verify" }), ctx);
					return null;
				},
				evidenceCommand: async ({ command, output }, ctx) => {
					if (info.value.value.station === "spec")
						throw invalid("args", "rocket: restate the checks before verifying");
					await info.update(
						(now) => ({
							...now,
							commands: [...now.commands, { command: command.trim(), output }],
							station: "self-verify",
						}),
						ctx,
					);
					return null;
				},
				evidenceScreenshot: async ({ path }, ctx) => {
					if (info.value.value.station === "spec")
						throw invalid("args", "rocket: restate the checks before verifying");
					if (path.trim() === "") throw invalid("args", "rocket: give the screenshot's path");
					await info.update(
						(now) => ({ ...now, screenshots: [...now.screenshots, path.trim()], station: "self-verify" }),
						ctx,
					);
					return null;
				},
				selfVerified: async ({ summary }, ctx) => {
					const stamp = summary.trim() === "" ? "self-verified" : `self-verified: ${summary.trim()}`;
					await info.update((now) => ({ ...now, stamp, station: "self-verify" }), ctx);
					return null;
				},
				openPr: async ({ url, number, sha, files, tier, by }, ctx) => {
					await info.update(
						(now) => ({
							...now,
							pr: url,
							prNumber: number,
							headSha: sha,
							files: [...files],
							tier,
							tierRaisedBy: by,
							ci: "pending",
							station: "gates",
						}),
						ctx,
					);
					return null;
				},
				raiseTier: async ({ tier, by }, ctx) => {
					const raised = raiseTier(info.value.value.tier, tier);
					if (!raised.raised) return null;
					await info.update((now) => ({ ...now, tier: raised.tier, tierRaisedBy: by }), ctx);
					return null;
				},
				ciResult: async ({ status, url }, ctx) => {
					if (status === "passed") {
						await info.update((now) => ({ ...now, ci: "passed", ciUrl: url, station: "review" }), ctx);
						return null;
					}
					let stoppedNow = false;
					let session = "";
					let task = "";
					await info.update((now) => {
						const failedRounds = now.failedRounds + 1;
						const stop = failedRounds >= 3;
						stoppedNow = stop;
						session = now.session;
						task = now.task;
						return {
							...now,
							ci: "failed",
							ciUrl: url,
							failedRounds,
							round: stop ? now.round : now.round + 1,
							station: stop ? "stopped" : "implement",
							outcome: stop ? "stopped" : now.outcome,
							stopReason: stop ? "CI failed three rounds" : now.stopReason,
							endedAt: stop ? Date.now() : now.endedAt,
						};
					}, ctx);
					if (stoppedNow) {
						await stopSession(session, ctx);
						await markTask(ctx, launchpad, task, "stopped");
					}
					return null;
				},
				startReview: async ({ session }, ctx) => {
					await info.update(
						(now) => ({ ...now, reviewRound: now.reviewRound + 1, reviewerSession: session, station: "review" }),
						ctx,
					);
					return null;
				},
				reviewResult: async ({ verdict, findings }, ctx) => {
					const current = info.value.value;
					const added: Finding[] = findings.map((finding) => ({
						round: current.reviewRound,
						title: finding.title.trim(),
						detail: finding.detail.trim(),
						answer: "",
					}));
					const pass = verdict === "pass" && added.length === 0;
					await info.update(
						(now) => ({
							...now,
							reviewerSession: "",
							findings: [...now.findings, ...added],
							station: pass ? "gates" : "review",
						}),
						ctx,
					);
					if (pass) {
						await send(
							current.session,
							`Review round ${current.reviewRound} passed. Call rocket__run__requestMerge for run ${thing}.`,
							ctx,
						);
					} else {
						const list = added.map((one, at) => `${at + 1}. ${one.title}: ${one.detail}`).join("\n");
						await send(
							current.session,
							`Review round ${current.reviewRound} findings for run ${thing}:\n${list}\nFix or answer each with rocket__run__answerFinding (index, answer), then call rocket__run__requestReview again.`,
							ctx,
							"Reviewer",
						);
					}
					return null;
				},
				answerFinding: async ({ index, answer }, ctx) => {
					const current = info.value.value;
					if (index < 0 || index >= current.findings.length)
						throw invalid("args", `rocket: finding ${index} does not exist`);
					if (answer.trim() === "") throw invalid("args", "rocket: say how the finding was fixed or answered");
					const findings = current.findings.map((finding, at) =>
						at === index ? { ...finding, answer: answer.trim() } : finding,
					);
					await info.update((now) => ({ ...now, findings }), ctx);
					return null;
				},
				parkMerge: async (_args, ctx) => {
					await info.update(
						(now) => ({ ...now, station: "human-gate", awaiting: true, outcome: "awaiting-human" }),
						ctx,
					);
					return null;
				},
				mergeDenied: async (_args, ctx) => {
					await info.update((now) => ({ ...now, station: "implement", awaiting: false, outcome: "running" }), ctx);
					return null;
				},
				merged: async (_args, ctx) => {
					await mergePr(info.value.value.repository, info.value.value.prNumber);
					await info.update(
						(now) => ({ ...now, station: "merged", outcome: "merged", awaiting: false, endedAt: Date.now() }),
						ctx,
					);
					await markTask(ctx, launchpad, info.value.value.task, "done");
					return null;
				},
				revert: async (_args, ctx) => {
					const current = info.value.value;
					if (current.outcome !== "merged") throw invalid("args", "rocket: only a merged run can be reverted");
					await info.update((now) => ({ ...now, outcome: "reverted", revertedAt: Date.now() }), ctx);
					const things = await ctx.get(Things, {});
					await makeThing(
						things,
						MissKind,
						{
							workspace: launchpad,
							name: `Miss: ${current.title}`.slice(0, 90),
							input: {
								sourceRun: thing,
								whatWentWrong: `Run "${current.title}" was reverted after merge.`,
							},
							by: { kind: "person", person: current.owner as never },
						},
						ctx,
					);
					return null;
				},
				stop: async ({ reason }, ctx) => {
					await info.update(
						(now) => ({
							...now,
							station: "stopped",
							outcome: "stopped",
							awaiting: false,
							stopReason: reason,
							endedAt: Date.now(),
						}),
						ctx,
					);
					await stopSession(info.value.value.session, ctx);
					return null;
				},
				markChangesOpened: async (_args, ctx) => {
					await info.update((now) => ({ ...now, changesOpened: true }), ctx);
					return null;
				},
				failRound: async ({ reason }, ctx) => {
					const current = info.value.value;
					const failedRounds = current.failedRounds + 1;
					const stopped = failedRounds >= 3;
					await info.update(
						(now) => ({
							...now,
							failedRounds,
							round: stopped ? now.round : now.round + 1,
							station: stopped ? "stopped" : "implement",
							outcome: stopped ? "stopped" : now.outcome,
							awaiting: stopped,
							stopReason: stopped ? `3 failed rounds: ${reason}` : now.stopReason,
							endedAt: stopped ? Date.now() : now.endedAt,
						}),
						ctx,
					);
					if (stopped) {
						await stopSession(current.session, ctx);
						await markTask(ctx, launchpad, current.task, "stopped");
					}
					return { stopped };
				},
				reopen: async (_args, ctx) => {
					await info.update((now) => ({ ...now, station: "implement", awaiting: false, outcome: "running" }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await RunInfo.start(
				thing,
				{
					...EMPTY_RUN,
					task: input.task,
					project: input.project,
					projectName: input.projectName,
					title: input.title,
					repository: input.repository,
					owner: input.owner,
					machine: input.machine,
					model: input.model,
					startedAt: input.startedAt,
				},
				ctx,
			);
		},
	});

	// ---- Miss --------------------------------------------------------------------------------------------------
	thingServer(host, MissKind, {
		values: [MissInfo],
		implement: ({ thing, workspace: launchpad, self }) => {
			const info = MissInfo.at(self, thing);
			const fields = {
				sourceRun: () => self.derive([info.value], ([s]) => s.sourceRun),
				whatWentWrong: () => self.derive([info.value], ([s]) => s.whatWentWrong),
				level: () => self.derive([info.value], ([s]) => s.level),
				constraintTask: () => self.derive([info.value], ([s]) => s.constraintTask),
				proof: () => self.derive([info.value], ([s]) => s.proof),
				status: () => self.derive([info.value], ([s]) => s.status),
			};
			return {
				...fields,
				setLevel: async ({ level }, ctx) => {
					await info.update((now) => ({ ...now, level }), ctx);
					return null;
				},
				constrain: async ({ goal, doneWhen, outOfScope }, ctx) => {
					const current = info.value.value;
					const problem = taskProblem({ goal, doneWhen, outOfScope });
					if (problem !== undefined) throw invalid("args", problem);
					const runRef = await ctx.get(RunKind.contract, {
						workspace: launchpad,
						thing: current.sourceRun as never,
					});
					let project = "";
					let owner = "";
					try {
						const read = withTicks(runRef, "read");
						if (read === undefined) throw invalid("args", "rocket: the miss's run is not readable");
						project = read.project.value;
						owner = read.owner.value;
					} finally {
						runRef.release();
					}
					const things = await ctx.get(Things, {});
					const made = await makeThing(
						things,
						TaskKind,
						{
							workspace: launchpad,
							name: `Constraint: ${goal.split("\n")[0]!.slice(0, 70)}`,
							input: {
								goal: goal.trim(),
								doneWhen: doneWhen.map((one) => one.trim()),
								outOfScope: outOfScope.trim(),
								project: project as never,
								...(owner !== "" ? { owner: owner as never } : {}),
							},
							by:
								owner !== ""
									? { kind: "person", person: owner as never }
									: { kind: "plugin", plugin: rocketPlugin.name },
						},
						ctx,
					);
					await info.update(
						(now) => ({
							...now,
							constraintTask: made.thing,
							status: "constraint-made" as const,
						}),
						ctx,
					);
					return { task: made.thing };
				},
				prove: async ({ proof }, ctx) => {
					await info.update((now) => ({ ...now, proof: proof.trim(), status: "resolved" as const }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await MissInfo.start(
				thing,
				{
					...EMPTY_MISS,
					sourceRun: input.sourceRun,
					whatWentWrong: input.whatWentWrong.trim(),
					level: input.level ?? "test",
					status: "open",
				},
				ctx,
			);
		},
	});

	// ---- The remote object the run session's agents' tools call ------------------------------------------------
	host.serve(
		RocketRemote,
		(_params, _principal, admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const from = admitted.session;
			const serverHost = () => runtime.value.host;

			const withRun = <T>(ctx: Ctx<PiRoamPrincipal>, runId: string, fn: (args: Opened) => Promise<T>): Promise<T> =>
				serverHost().root(async (root) => {
					const launchpad = await firstLaunchpad(root);
					if (launchpad === undefined) throw invalid("args", "rocket: no launchpad here");
					const ref = await root.get(RunKind.contract, { workspace: launchpad, thing: runId as never });
					try {
						const read = withTicks(ref, "read") as unknown as LooseRead | undefined;
						const ops = withTicks(ref, "ops") as unknown as LooseOps | undefined;
						if (read === undefined || ops === undefined) throw invalid("args", "rocket: run not found");
						return await fn({ read, ops, launchpad, root });
					} finally {
						ref.release();
					}
				}, ctx);

			const asSession = <T>(
				runId: string,
				ctx: Ctx<PiRoamPrincipal>,
				fn: (args: Opened) => Promise<T>,
			): Promise<T> =>
				withRun(ctx, runId, async (args) => {
					if (args.read.session!.value !== from) throw forbidden("rocket: only the run's own session may do this");
					return fn(args);
				});

			// The queue timer: one run at a time, pulled from the launchpad's queued tasks.
			let timer: ReturnType<typeof setInterval> | undefined;
			let pumping = false;
			let lastPoll = 0;
			const pump = async () => {
				if (pumping) return;
				pumping = true;
				try {
					await serverHost().root(async (root) => {
						const launchpad = await firstLaunchpad(root);
						if (launchpad === undefined) return;
						for (const row of await thingsOfKind(root, launchpad, RunKind.name)) {
							const ref = await root.get(RunKind.contract, { workspace: launchpad, thing: row.thing as never });
							try {
								const read = withTicks(ref, "read");
								if (read === undefined) continue;
								const outcome = read.outcome.value;
								const station = read.station.value;
								if (
									(outcome === "running" || outcome === "awaiting-human") &&
									station !== "stopped" &&
									station !== "merged"
								)
									return;
							} finally {
								ref.release();
							}
						}
						const tasks = await thingsOfKind(root, launchpad, TaskKind.name);
						for (const row of tasks) {
							const ref = await root.get(TaskKind.contract, { workspace: launchpad, thing: row.thing as never });
							let queued = false;
							try {
								const read = withTicks(ref, "read");
								queued = read?.status.value === "queued";
							} finally {
								ref.release();
							}
							if (queued) {
								await startRunForTask(serverHost(), root, launchpad, row.thing).catch(() => undefined);
								return;
							}
						}
					}, BACKGROUND_CONTEXT);
					// Poll the git host's CI for open PRs when no webhook can reach this Pi.
					if (!offline() && Date.now() - lastPoll > 15_000) {
						lastPoll = Date.now();
						const pending = await serverHost().root(async (root) => {
							const launchpad = await firstLaunchpad(root);
							if (launchpad === undefined) return [];
							const found: { launchpad: WorkspaceId; run: string; repository: string; prNumber: number }[] = [];
							for (const row of await thingsOfKind(root, launchpad, RunKind.name)) {
								const ref = await root.get(RunKind.contract, {
									workspace: launchpad,
									thing: row.thing as never,
								});
								try {
									const read = withTicks(ref, "read");
									if (read === undefined) continue;
									if (read.ci.value === "pending" && read.station.value === "gates" && read.prNumber.value > 0)
										found.push({
											launchpad,
											run: row.thing,
											repository: read.repository.value,
											prNumber: read.prNumber.value,
										});
								} finally {
									ref.release();
								}
							}
							return found;
						}, BACKGROUND_CONTEXT);
						for (const one of pending) {
							const ci = await pollCi(one.repository, one.prNumber);
							if (ci !== "passed" && ci !== "failed") continue;
							await serverHost()
								.root((root) => applyCiResult(root, one.launchpad, one.run, ci, ""), BACKGROUND_CONTEXT)
								.catch(() => undefined);
						}
					}
				} catch {
					// keep the loop alive
				} finally {
					pumping = false;
				}
			};

			self.open(
				async () => {
					timer = setInterval(() => void pump(), TICK_MS);
					timer.unref?.();
				},
				() => {
					if (timer !== undefined) {
						clearInterval(timer);
						timer = undefined;
					}
				},
			);

			return {
				restate: ({ run, checks }: { run: string; checks: string[] }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ ops, root }) => ops.restate!({ checks } as never, root)),
				recordCheck: (
					{ run, index, observed }: { run: string; index: number; observed: string },
					ctx: Ctx<PiRoamPrincipal>,
				) => asSession(run, ctx, async ({ ops, root }) => ops.evidenceCheck!({ index, observed } as never, root)),
				recordCommand: (
					{ run, command, output }: { run: string; command: string; output: string },
					ctx: Ctx<PiRoamPrincipal>,
				) => asSession(run, ctx, async ({ ops, root }) => ops.evidenceCommand!({ command, output } as never, root)),
				recordScreenshot: ({ run, path }: { run: string; path: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ ops, root }) => ops.evidenceScreenshot!({ path } as never, root)),
				selfVerified: ({ run, summary }: { run: string; summary: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ ops, root }) => ops.selfVerified!({ summary } as never, root)),
				gateOpenPr: ({ run }: { run: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ read, launchpad, root }) => {
						const doneWhen = (await readTaskFull(root, launchpad, read.task!.value as string)).doneWhen;
						const problem = evidenceProblem(
							{
								restated: [...(read.restated!.value as string[])],
								checkEvidence: [...(read.checkEvidence!.value as RunFields["checkEvidence"])],
								commands: [...(read.commands!.value as RunFields["commands"])],
								screenshots: [...(read.screenshots!.value as string[])],
							},
							doneWhen.length,
						);
						if (problem !== undefined) return { action: "block" as const, reason: problem };
						return { action: "allow" as const, reason: "" };
					}),
				openPr: (
					{
						run,
						url,
						number,
						sha,
						branch,
						files,
					}: { run: string; url: string; number: number; sha: string; branch: string; files: string[] },
					ctx: Ctx<PiRoamPrincipal>,
				) =>
					asSession(run, ctx, async ({ read, ops, launchpad, root }) => {
						const ref = await root.get(ProjectKind.contract, {
							workspace: launchpad,
							thing: read.project!.value as never,
						});
						let protectedPaths: string[] = [];
						try {
							const projectRead = withTicks(ref, "read");
							protectedPaths = projectRead ? [...projectRead.protectedPaths.value] : [];
						} finally {
							ref.release();
						}
						const tier = tierOf(files, protectedPaths);
						await ops.openPr!(
							{ url, number, sha, branch, files, tier: tier.tier as Tier, by: tier.by } as never,
							root,
						);
						return null;
					}),
				gateMerge: ({ run }: { run: string }, ctx: Ctx<PiRoamPrincipal>): Promise<MergeGateAnswer> =>
					asSession(run, ctx, async ({ read, ops, root, launchpad }) => {
						const station = read.station!.value as string;
						const outcome = read.outcome!.value as string;
						if (outcome !== "running" && outcome !== "awaiting-human")
							return { action: "block", reason: "rocket: this run is not running" };
						if (read.ci!.value !== "passed") return { action: "block", reason: "rocket: CI has not passed yet" };
						if (station === "review")
							return {
								action: "block",
								reason: "rocket: call rocket__run__requestReview first and resolve its findings",
							};
						if (station !== "gates" && station !== "human-gate")
							return { action: "block", reason: `rocket: the run is at ${station}, not ready to merge` };
						const findings = read.findings!.value as RunFields["findings"];
						if (findings.some((finding) => finding.answer === ""))
							return { action: "block", reason: "rocket: answer the open review findings first" };
						const tier = read.tier!.value as Tier;
						if (tier === "low") return { action: "allow", reason: "low tier: merges on green" };
						await ops.parkMerge!({} as never, root);
						const doneWhen = (await readTaskFull(root, launchpad, read.task!.value as string)).doneWhen;
						const observed = read.checkEvidence!.value as RunFields["checkEvidence"];
						const checks = doneWhen.map((check, at) => {
							const one = observed.find((entry) => entry.index === at);
							return `${at + 1}. ${check} — ${one?.observed ?? "(no observed result)"}`;
						});
						const input: MergeRequestInput = {
							run: run as never,
							task: read.title!.value as string,
							tier,
							checks,
							pr: read.pr!.value as string,
							prNumber: read.prNumber!.value as number,
							round: read.round!.value as number,
							stamp: read.stamp!.value as string,
						};
						return { action: "park", reason: "", input };
					}),
				verifyMerge: ({ run }: { run: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ read }) => {
						if (read.ci!.value !== "passed")
							return { action: "block" as const, reason: "rocket: CI has not passed" };
						if (read.tier!.value === "high" && !read.changesOpened!.value)
							return {
								action: "block" as const,
								reason:
									"rocket: high tier — open the Changes tab on the run page first, then ask to merge again",
							};
						const station = read.station!.value as string;
						if (station !== "gates" && station !== "human-gate")
							return { action: "block" as const, reason: "rocket: the run is not ready to merge" };
						return { action: "allow" as const, reason: "" };
					}),
				mergeDenied: ({ run, comment }: { run: string; comment: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ read, ops, root }) => {
						await ops.mergeDenied!({} as never, root);
						const session = read.session!.value as string;
						if (session !== "") {
							const control = await root.get(SessionControl, { session: session as SessionId });
							try {
								await control.send(
									{
										text: `Review comment from your reviewer (sent back on the merge request): ${comment.trim() === "" ? "please revise and request merge again" : comment.trim()}`,
										author: { kind: "plugin", plugin: rocketPlugin.name, name: "Review" },
										requestId: `rocket:sendback:${uuidv7()}`,
										whenBusy: "followUp",
									},
									root,
								);
							} finally {
								control.release();
							}
						}
						return null;
					}),
				merged: ({ run }: { run: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ ops, read, launchpad, root }) => {
						if (read.tier!.value === "high" && !read.changesOpened!.value)
							throw invalid("args", "rocket: high tier — open the Changes tab on the run page first");
						await ops.merged!({} as never, root);
						await markTask(root, launchpad, read.task!.value as string, "done");
						return null;
					}),
				reportReview: (
					{
						run,
						verdict,
						findings,
					}: { run: string; verdict: "pass" | "fail"; findings: { title: string; detail: string }[] },
					ctx: Ctx<PiRoamPrincipal>,
				) =>
					withRun(ctx, run, async ({ read, ops, root }) => {
						if (read.reviewerSession!.value !== from || from === "")
							throw forbidden("rocket: only this run's reviewer session may report its review");
						await ops.reviewResult!({ verdict, findings } as never, root);
						return null;
					}),
				answerFinding: (
					{ run, index, answer }: { run: string; index: number; answer: string },
					ctx: Ctx<PiRoamPrincipal>,
				) => asSession(run, ctx, async ({ ops, root }) => ops.answerFinding!({ index, answer } as never, root)),
				requestReview: ({ run }: { run: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ read, ops, launchpad, root }) => {
						if (read.ci!.value !== "passed") return { started: false, reason: "rocket: CI has not passed yet" };
						const findings = read.findings!.value as RunFields["findings"];
						if (findings.some((finding) => finding.answer === ""))
							return { started: false, reason: "rocket: answer the open review findings first" };
						if ((read.reviewRound!.value as number) >= 3) {
							await ops.stop!({ reason: "3 review rounds used" } as never, root);
							await markTask(root, launchpad, read.task!.value as string, "stopped");
							return { started: false, reason: "rocket: three review rounds used — stopped for a person" };
						}
						const things = await root.get(Things, {});
						const taskId = read.task!.value as string;
						const task = await readTaskFull(root, launchpad, taskId);
						const projectRef = await root.get(ProjectKind.contract, {
							workspace: launchpad,
							thing: read.project!.value as never,
						});
						const runFolder = await sessionLocation(root, read.session!.value as string);
						const reviewLocation = runFolder
							? {
									kind: "folder" as const,
									location: {
										machine: runFolder.machine as MachineId,
										folder: runFolder.folder as never,
									},
								}
							: undefined;
						let rulesPath = ".rocket/rules.md";
						try {
							const projectRead = withTicks(projectRef, "read");
							rulesPath = projectRead?.rulesPath.value ?? rulesPath;
						} finally {
							projectRef.release();
						}
						const made = await makeWorkspace(
							things,
							SessionWorkspace,
							{
								workspace: launchpad,
								name: `Review: ${read.title!.value as string}`.slice(0, 90),
								input: {
									shared: false,
									location: reviewLocation ?? {
										kind: "scratch" as const,
										machine: read.machine!.value as MachineId,
									},
								},
								by: { kind: "person", person: read.owner!.value as never },
							},
							root,
						);
						const reviewer = sessionOf(made.workspace);
						await ops.startReview!({ session: reviewer } as never, root);
						const control = await root.get(SessionControl, { session: reviewer });
						try {
							await control.send(
								{
									text: `Review run ${run}.\n\n${reviewPrompt(run, read.repository!.value as string, rulesPath, task)}`,
									author: { kind: "plugin", plugin: rocketPlugin.name, name: "Rocket" },
									requestId: `rocket:review:${run}:${(read.reviewRound!.value as number) + 1}`,
									whenBusy: "followUp",
								},
								root,
							);
						} finally {
							control.release();
						}
						return { started: true, reason: "" };
					}),
				failRound: ({ run, reason }: { run: string; reason: string }, ctx: Ctx<PiRoamPrincipal>) =>
					asSession(run, ctx, async ({ ops, root }) => ops.failRound!({ reason } as never, root)),
			};
		},
		{ admit: workerOnly },
	);

	// ---- CI route: POST /x/rocket/ci ---------------------------------------------------------------------------
	contribute(host, rocketPlugin.id("ci-http"), (self) => {
		const runtimeReg = self.registry(ServerRuntime);
		const handler = async (request: HttpRequest, _ctx: Ctx): Promise<HttpResponse> => {
			let body: { run?: unknown; status?: unknown; url?: unknown };
			try {
				body = (await request.json()) as { run?: unknown; status?: unknown; url?: unknown };
			} catch {
				return { kind: "error", status: 400, message: "rocket: JSON expected" };
			}
			const secret = process.env.ROCKET_CI_SECRET;
			if (secret !== undefined && secret !== "") {
				const sent = request.headers.get("x-rocket-secret") ?? "";
				const a = Buffer.from(sent);
				const b = Buffer.from(secret);
				if (a.length !== b.length || !timingSafeEqual(a, b))
					return { kind: "error", status: 403, message: "rocket: bad CI secret" };
			}
			const runId = typeof body.run === "string" ? body.run : "";
			const status = body.status === "passed" || body.status === "failed" ? body.status : undefined;
			const url = typeof body.url === "string" ? body.url : "";
			if (runId === "" || status === undefined)
				return { kind: "error", status: 400, message: "rocket: { run, status: passed|failed, url? } expected" };
			const hostValue = runtimeReg.value.host;
			await hostValue.root(async (root) => {
				const launchpad = await firstLaunchpad(root);
				if (launchpad === undefined) throw invalid("args", "rocket: no launchpad here");
				await applyCiResult(root, launchpad, runId, status, url);
			}, BACKGROUND_CONTEXT);
			return { kind: "json", value: { ok: true } };
		};
		self.contribute(Http, {
			routes: { [`POST ${CI_PATH}`]: { crossSite: true, handler } },
		});
	});
});
