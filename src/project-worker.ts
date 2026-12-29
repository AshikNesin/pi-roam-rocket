// A project's part in every session below it: the instructions and the session's role as prompt sections, the
// coordinator's tools for its coordinator, `report` for its threads, and what each turn tells the server. Which of the
// two a session is comes from the project's settings; the server checks it again at every call.

import {
	agentTool,
	arr,
	bool,
	type Context,
	type Ctx,
	contribute,
	type FacetHost,
	type JsonObject,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	type ExecutionEnv,
	GenerationTask,
	hook,
	section,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	type HarnessTool,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Checked, RocketGlobal, ToolAnswer } from "./contract.ts";
import { doingOf } from "./domain/doing.ts";
import { countChanges, fromPerson, memoryIndex } from "./domain/project.ts";
import { rocketPlugin } from "./plugin.ts";
import {
	type Changes,
	MERGE_THREAD,
	MESSAGE_PROJECT,
	NOTE_BODY,
	NOTE_TITLE,
	type Note,
	PATCH_MAX,
	PATCH_PIECE,
	Preset,
	ProjectKind,
	ProjectRemote,
	ProjectSchedule,
	ProjectScheduleInput,
	ProjectSummary,
	REMEMBER,
	REPOSITORIES_MAX,
	SCHEDULE_THREAD,
	START_THREAD,
	SUGGESTIONS_MAX,
	TELL_THREAD,
	ThreadRow,
	ThreadType,
	Trigger,
	TriggerInput,
} from "./project-contract.ts";
import { coordinatorRole, REVIEWER_ROLE, THREAD_ROLE } from "./server/project-prompts.ts";

type Remote = Awaited<ReturnType<typeof remoteOf>>;
const remoteOf = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(ProjectRemote, {});
const call = <T>(context: Context, fn: (remote: Remote, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	chord(async (ctx) => fn(await remoteOf(ctx), ctx), context);

const tool = (verb: string) => agentTool(ProjectKind.name, verb);

/** The longest a step of the model waits for the server to hear of it. */
const TELL_MS = 2_000;
/** The longest `report` waits for git, in seconds. */
const GIT_SECONDS = 60;

/** The owner's standing instructions, as every project's session gets them; empty text adds no section. */
function globalInstructionsSection(text: string): string | undefined {
	if (text === "") return undefined;
	return `The owner's standing instructions for all work on this Pi, which apply to every project:\n\n${text}`;
}

export function serveProjectPart(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, rocketPlugin.id("project-part"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		// The owner's global instructions come from the Pi-wide store through a live read model: mirror them into
		// writables so the part follows edits without restart, and know when the first value has arrived.
		const globalRead = self.get(RocketGlobal, {});
		const globalText = self.writable("");
		const globalLoaded = self.writable(false);
		self.on(globalRead.globalInstructions, ({ value }) => {
			globalText.set(value);
			globalLoaded.set(true);
		});
		// What the session said last, and its calls to the server in order: a turn's end never overtakes its report. A step's
		// hooks wait for theirs, since a step's context ends with it, but never longer than `TELL_MS`.
		let last = "";
		let told: Promise<unknown> = Promise.resolve();
		const report = (
			context: Context,
			fn: (remote: Remote, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
		): Promise<unknown> => {
			told = told.then(() => call(context, fn)).catch(() => {});
			let timer: ReturnType<typeof setTimeout>;
			const late = new Promise((resolve) => {
				timer = setTimeout(resolve, TELL_MS);
			});
			return Promise.race([told, late]).finally(() => clearTimeout(timer));
		};

		const hooks = [
			hook(GenerationTask, {
				beforeRequest: async ({ messages }, _api, context) => {
					const newest = messages.findLast((one) => one.role !== "system");
					if (newest?.role === "user") {
						const text =
							typeof newest.content === "string"
								? newest.content
								: newest.content.map((part) => (part.type === "text" ? part.text : "")).join("");
						await report(context, (remote, ctx) => remote.heard({ person: fromPerson(text) }, ctx));
					}
					return undefined;
				},
				afterResponse: async ({ content, usage }, _api, context) => {
					const text = content
						.map((part) => (part.type === "text" ? part.text : ""))
						.join("")
						.trim();
					if (text !== "") last = text;
					const tokens = usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
					const doing = doingOf(content).slice(0, 300);
					await report(context, (remote, ctx) =>
						remote.spent(
							{
								tokens: Math.max(0, Math.round(tokens)),
								micros: Math.max(0, Math.round(usage.cost.total * 1_000_000)),
								...(doing !== "" ? { doing } : {}),
							},
							ctx,
						),
					);
				},
				onRunEnd: (end, _api, context) => {
					const failed = end.kind === "unanswered";
					const said = failed
						? `The turn failed (${end.reason}${end.detail !== undefined ? `: ${end.detail}` : ""}).`
						: last;
					last = "";
					void report(context, (remote, ctx) => remote.ended({ said: said.slice(-40_000), failed }, ctx));
				},
			}),
		];

		thingHarness(self, ProjectKind, (things) => {
			const read = things.map((one) => withTicks(one.ref, "read")).findLast((one) => one !== undefined);
			if (read === undefined) return {};
			const part =
				read.coordinator.value === session
					? "coordinator"
					: read.reviewers.value.includes(session)
						? "reviewer"
						: "thread";
			const { value: instructions } = read.instructions;
			const { value: repositories } = read.repositories;
			const { value: workflow } = read.workflow;
			const { value: notes } = read.notes;
			const { value: writes } = read.autoMemory;
			const { value: connections } = read.connections;
			const index = memoryIndex(notes);
			return {
				description: DESCRIPTIONS[part],
				prompt: [
					section("project_role", () =>
						part === "coordinator"
							? coordinatorRole(repositories, workflow, connections.canSend)
							: part === "reviewer"
								? REVIEWER_ROLE
								: THREAD_ROLE,
					),
					section("global_instructions", () => globalInstructionsSection(globalText.value)),
					section("project_instructions", () => (instructions === "" ? undefined : instructions)),
					section("project_memory", () =>
						index === ""
							? undefined
							: `What the project remembers, each note's title with its id. read_note gives the rest.\n${index}`,
					),
				],
				tools: [
					...TOOLS[part],
					...(notes.length > 0 || writes ? [readNote(notes)] : []),
					// A reviewer only judges: what it finds goes into its verdict.
					...(writes && part !== "reviewer" ? WRITE_NOTES : []),
				],
				hooks,
				again: againAll(
					againWhen([read.coordinator], (id) => id === session),
					againWhen([read.reviewers], (list) => list.includes(session)),
					againWhen([read.instructions], (text) => text),
					againWhen([read.repositories], (list) => list.join("\n")),
					againWhen([read.workflow], (now) => `${now.pullRequest}:${now.review}:${now.merge}`),
					againWhen([read.autoMemory], (on) => on),
					againWhen([read.connections], (c) => `${c.canSend}:${c.canReceive}`),
					// A note rewritten keeps its id: when it was written tells the two apart.
					againWhen([read.notes], (list) => list.map((one) => `${one.id}:${one.at}`).join()),
					againWhen([globalText], (text) => text),
				),
				ready: async (context) => {
					await until(globalLoaded, (on) => on, context);
				},
			};
		});
	});
}

const THREAD = str({ min: 1, max: 128 });

/** Whether a call was taken, kept with it: a settled script drops the answer, and the chat must not claim more. */
const takenOf = (input: object, outcome: { readonly structuredOutput?: unknown } | undefined): JsonObject => {
	const ok = (outcome?.structuredOutput as { readonly ok?: unknown } | undefined)?.ok;
	const thread = (input as { readonly thread?: unknown }).thread;
	return {
		...(typeof ok === "boolean" ? { ok } : {}),
		...(typeof thread === "string" ? { thread } : {}),
	};
};

/** Keeps and drops notes; given while the project's agents may write them. */
const WRITE_NOTES: readonly HarnessTool[] = [
	defineTool({
		name: REMEMBER,
		description:
			"Keeps a note for every later session of the project. One fact a note; `title` is the fact itself, short, since titles are all the others see at first; `body` holds the rest, or is empty. Not for what the code or the instructions already say, nor for how one piece of work went. No secrets.",
		parameters: obj({ title: str({ min: 1, max: NOTE_TITLE }), body: str({ max: NOTE_BODY }) }),
		structuredOutputSchema: obj({ ok: bool(), message: str(), note: str() }),
		subject: takenOf,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.remember(input, ctx))),
	}),
	defineTool({
		name: tool("forget"),
		description: "Drops a note that no longer holds, by its id. Your person's own notes stay: tell them instead.",
		parameters: obj({ note: str({ min: 1, max: 64 }) }),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.forget(input, ctx))),
	}),
];

/** Reads `notes`, which the part was given with: it is given again when they change. */
const readNote = (notes: readonly Note[]): HarnessTool =>
	defineTool({
		name: tool("read-note"),
		description: "One of the project's notes, whole, by its id.",
		parameters: obj({ note: str({ min: 1, max: 64 }) }),
		structuredOutputSchema: obj({ ok: bool(), title: str(), body: str(), by: str() }),
		replay: "safe",
		execute: async ({ note }) => {
			const found = notes.find((one) => one.id === note);
			return answered(
				found === undefined
					? { ok: false, title: "", body: `There is no note ${note}.`, by: "" }
					: { ok: true, title: found.title, body: found.body, by: found.by },
			);
		},
	});

const COORDINATOR_TOOLS: readonly HarnessTool[] = [
	defineTool({
		name: START_THREAD,
		description:
			"Starts a thread and answers its id at once: it works on its own and reports to you when its turn ends. `title`: a few words your person will recognise it by. `brief`: everything it needs, since it never sees this conversation. `type`: `work` (default) changes code; `research` changes nothing and ends with a written report. `repository`: `owner/name`, the project's primary one when left out, \"\" for none. `repositories`: extra `owner/name` repositories to clone alongside the primary one. `workflow`: how it hands a change over, the project's own way when left out: `direct` (left in its copy), `pull-request`, `reviewed` (a pull request a second agent reads), or `yolo` (reviewed, then merged by itself once checks and review pass).",
		parameters: obj({
			title: str({ min: 1, max: 200 }),
			brief: str({ min: 1, max: 40_000 }),
			type: opt(ThreadType),
			repository: opt(str({ max: 300 })),
			repositories: opt(arr(str({ min: 3, max: 300 }), { max: REPOSITORIES_MAX })),
			workflow: opt(Preset),
		}),
		structuredOutputSchema: obj({ ok: bool(), message: str(), thread: str() }),
		// Kept with the call, whose answer a settled script drops: the chat's line finds its thread by it.
		subject: (_input: object, outcome): JsonObject => {
			const answer = outcome?.structuredOutput as { readonly thread?: unknown } | undefined;
			return typeof answer?.thread === "string" ? { thread: answer.thread } : {};
		},
		execute: async (input, _api, context) => answered(await call(context, (remote, ctx) => remote.start(input, ctx))),
	}),
	defineTool({
		name: tool("threads"),
		description:
			"The project's threads, newest first: id, title, where each stands, the start of its last report, what it changed, its pull request.",
		parameters: obj({}),
		structuredOutputSchema: obj({ threads: arr(ThreadRow) }),
		replay: "safe",
		execute: async (_input, _api, context) =>
			answered({ threads: await call(context, (remote, ctx) => remote.threads({}, ctx)) }),
	}),
	defineTool({
		name: tool("read-thread"),
		description: "One thread with its whole last report.",
		parameters: obj({ thread: THREAD }),
		structuredOutputSchema: obj({ ok: bool(), message: str(), found: arr(ThreadRow) }),
		replay: "safe",
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.thread(input, ctx))),
	}),
	defineTool({
		name: TELL_THREAD,
		description:
			"Writes to a thread: a follow-up, an answer it needs, or what to do with its changes (open a pull request, push, throw them away). It works behind a running turn and reports to you again.",
		parameters: obj({ thread: THREAD, text: str({ min: 1, max: 40_000 }) }),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) => answered(await call(context, (remote, ctx) => remote.tell(input, ctx))),
	}),
	defineTool({
		name: MERGE_THREAD,
		description:
			"Merges a thread's pull request and puts the thread away. Refused, with the reason, while it is worked on or its review has not passed, and, unless the project merges by itself, in any turn your person did not start.",
		parameters: obj({ thread: THREAD }),
		structuredOutputSchema: ToolAnswer,
		subject: takenOf,
		execute: async (input, _api, context) => answered(await call(context, (remote, ctx) => remote.merge(input, ctx))),
	}),
	defineTool({
		name: tool("stop-thread"),
		description: "Stops a working thread. It reports nothing; its changes so far stay in its copy.",
		parameters: obj({ thread: THREAD }),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) => answered(await call(context, (remote, ctx) => remote.stop(input, ctx))),
	}),
	defineTool({
		name: tool("resolve-thread"),
		description: "Puts away a thread nothing more is wanted of. Telling it something picks it up again.",
		parameters: obj({ thread: THREAD }),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.resolve(input, ctx))),
	}),
	defineTool({
		name: tool("suggest"),
		description:
			"Offers your person up to four prompts to press under your message, in place of the ones there now (none takes them away). `label`: what the button says, in a few words. `prompt`: what is sent to you as their message.",
		parameters: obj({
			suggestions: arr(obj({ label: str({ min: 1, max: 60 }), prompt: str({ min: 1, max: 2000 }) }), {
				max: SUGGESTIONS_MAX,
			}),
		}),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.suggest(input, ctx))),
	}),
	defineTool({
		name: tool("projects"),
		description:
			"Lists other non-archived projects in Rocket: id, name, repositories, and whether each accepts messages (`canReceive`).",
		parameters: obj({}),
		structuredOutputSchema: obj({ projects: arr(ProjectSummary) }),
		replay: "safe",
		execute: async (_input, _api, context) =>
			answered({ projects: await call(context, (remote, ctx) => remote.projects({}, ctx)) }),
	}),
	defineTool({
		name: MESSAGE_PROJECT,
		description:
			"Sends a message to another project's coordinator, by its project id (`projects` lists them). Passes only when this project may send and the other project accepts messages.",
		parameters: obj({
			project: str({ min: 1, max: 128 }),
			text: str({ min: 1, max: 20_000 }),
		}),
		structuredOutputSchema: ToolAnswer,
		subject: takenOf,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.messageProject(input, ctx))),
	}),
	defineTool({
		name: SCHEDULE_THREAD,
		description:
			"Creates or updates a recurring schedule that starts a thread in this project. `every`: `hours` (with `hours`: 1..168), `day`, or `weekday` (with `at`: HH:MM and `zone`: IANA timezone, default UTC). Pass `id` to update an existing schedule.",
		parameters: ProjectScheduleInput,
		structuredOutputSchema: obj({ ok: bool(), message: str(), id: str() }),
		subject: takenOf,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.schedule(input, ctx))),
	}),
	defineTool({
		name: tool("schedules"),
		description: "Lists this project's scheduled threads.",
		parameters: obj({}),
		structuredOutputSchema: obj({ schedules: arr(ProjectSchedule) }),
		replay: "safe",
		execute: async (_input, _api, context) =>
			answered({ schedules: await call(context, (remote, ctx) => remote.schedules({}, ctx)) }),
	}),
	defineTool({
		name: tool("unschedule"),
		description: "Removes a schedule on this project by its id.",
		parameters: obj({ id: str({ min: 1, max: 64 }) }),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.unschedule(input, ctx))),
	}),
	defineTool({
		name: tool("trigger"),
		description:
			"Creates or updates a GitHub trigger that starts a thread or tells you when a matching webhook arrives. `event`: issues, issue_comment, pull_request or pull_request_review. `do`: start-thread or tell-coordinator. `repository` is owner/name from the App's installed repositories or empty for any installed repository. Pass `id` to update an existing trigger.",
		parameters: TriggerInput,
		structuredOutputSchema: obj({ ok: bool(), message: str(), id: str() }),
		subject: takenOf,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.trigger(input, ctx))),
	}),
	defineTool({
		name: tool("triggers"),
		description: "Lists this project's GitHub triggers.",
		parameters: obj({}),
		structuredOutputSchema: obj({ triggers: arr(Trigger) }),
		replay: "safe",
		execute: async (_input, _api, context) =>
			answered({ triggers: await call(context, (remote, ctx) => remote.triggers({}, ctx)) }),
	}),
	defineTool({
		name: tool("untrigger"),
		description: "Removes a GitHub trigger on this project by its id.",
		parameters: obj({ id: str({ min: 1, max: 64 }) }),
		structuredOutputSchema: ToolAnswer,
		execute: async (input, _api, context) =>
			answered(await call(context, (remote, ctx) => remote.untrigger(input, ctx))),
	}),
];

/** How a thread hands its turn back: every turn ends with it. */
const REPORT: HarnessTool = defineTool({
	name: tool("report"),
	description:
		"Reports how your turn went, as its last step: your coordinator hears it when the turn ends. `summary` in Markdown. `folder`: the copy of the repository you changed (such as `repo`), so your changes can be shown; leave it out when you changed nothing. `pr`: the pull request's URL if there is one, else \"\". `needsAnswer`: true only when you can't go on without an answer. `checked`: what you made sure of, each with how (the command or the steps) and what you saw; left out when you checked nothing. `untested`: what you did not check. Refused, with what is missing, where the project's workflow wants more.",
	parameters: obj({
		summary: str({ min: 1, max: 40_000 }),
		needsAnswer: bool(),
		pr: str({ max: 1000 }),
		folder: opt(str({ min: 1, max: 4000 })),
		checked: opt(arr(Checked, { max: 40 })),
		untested: opt(str({ max: 4000 })),
	}),
	structuredOutputSchema: ToolAnswer,
	execute: async ({ folder, checked = [], untested = "", ...given }, api, context) => {
		let changes: Changes | undefined;
		let note = "";
		if (folder !== undefined) {
			if (api.env === undefined)
				return answered({ ok: false, message: "There is no machine to read the folder on." });
			const seen = await changesIn(folder, api.env, context);
			if (typeof seen === "string") return answered({ ok: false, message: seen });
			changes = seen.changes;
			if (seen.patch.length > PATCH_MAX) note = " Its changes are too large to show whole; the counts are right.";
			else
				for (let at = 0; at === 0 || at < seen.patch.length; at += PATCH_PIECE) {
					const text = seen.patch.slice(at, at + PATCH_PIECE);
					const kept = await call(context, (remote, ctx) => remote.patch({ at, text }, ctx));
					if (!kept.ok) return answered(kept);
				}
		}
		const answer = await call(context, (remote, ctx) =>
			remote.report({ ...given, checked, untested, ...(changes !== undefined ? { changes } : {}) }, ctx),
		);
		return answered({ ...answer, message: `${answer.message}${note}` });
	},
});

/**
 * What the copy at `folder` changed since it left the remote's default branch: commits, edits and new files alike.
 * Counted through a fresh index of its own: the thread's own staging is never touched, and every file is read again (a
 * copied index would pass over a file edited in the second it was committed). Answers why not as a text.
 */
async function changesIn(
	folder: string,
	env: ExecutionEnv,
	context: Context,
): Promise<{ readonly changes: Changes; readonly patch: string } | string> {
	const script = `set -e
cd "$ROCKET_FOLDER"
top=$(git rev-parse --show-toplevel); cd "$top"
base=$(git merge-base HEAD origin/HEAD 2>/dev/null || git rev-parse HEAD 2>/dev/null || git hash-object -t tree /dev/null)
index=$(mktemp -d); trap 'rm -rf "$index"' EXIT
export GIT_INDEX_FILE="$index/index"
git read-tree HEAD 2>/dev/null || true
git add -A . >/dev/null 2>&1
git -c core.quotepath=off diff --cached --no-ext-diff --no-color --numstat "$base"
printf '\\0'
git -c core.quotepath=off diff --cached --no-ext-diff --no-color "$base"`;
	let out = "";
	let err = "";
	const ran = await env.exec(
		["bash", "-c", script],
		{
			env: { ROCKET_FOLDER: folder },
			inheritEnv: true,
			timeout: GIT_SECONDS,
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") err += text;
				else out += text;
			},
		},
		context,
	);
	if (!ran.ok || ran.value.exitCode !== 0)
		return `${folder} could not be read as a git repository: ${(ran.ok ? err : ran.error.message).trim().slice(0, 500)}`;
	const cut = out.indexOf("\0");
	return { changes: countChanges(out.slice(0, cut)), patch: out.slice(cut + 1) };
}

/** A reviewer's verdict: the last thing it does. */
const REVIEW: HarnessTool = defineTool({
	name: tool("review"),
	description:
		"Your verdict on the pull request, as your last step. `pass: true` only when nothing must change; otherwise `findings` lists what must, each with file and line. `commit`: the one you read (`git rev-parse HEAD`). `checked`: each thing you made sure of, how, and what you saw; it is shown to whoever merges.",
	parameters: obj({
		pass: bool(),
		commit: str({ min: 7, max: 64 }),
		checked: arr(Checked, { max: 40 }),
		findings: str({ max: 20_000 }),
	}),
	structuredOutputSchema: ToolAnswer,
	execute: async (input, _api, context) => answered(await call(context, (remote, ctx) => remote.review(input, ctx))),
});

type PartName = "coordinator" | "thread" | "reviewer";
const TOOLS: Readonly<Record<PartName, readonly HarnessTool[]>> = {
	coordinator: COORDINATOR_TOOLS,
	thread: [REPORT],
	reviewer: [REVIEW],
};
const DESCRIPTIONS: Readonly<Record<PartName, string>> = {
	coordinator:
		"Your project: start, read, write to, merge and stop its threads, keep its notes, and offer your person what to do next.",
	thread: "Your part in the project you are a thread of: report how a turn went, and read and keep its notes.",
	reviewer: "Your part in the project you review for: give your verdict, and read its notes.",
};
