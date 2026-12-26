// Projects on the server: the place and its settings thing, the coordinator's session, threads and their sessions,
// and the remote through which a project's sessions act. A thread never writes to its coordinator itself: it reports
// here, and the server tells the coordinator once the thread's turn has ended.
//
//   person ──▶ coordinator ──start──▶ thread ──report, turn ends──▶ server ──tells──▶ coordinator ──▶ person
//                                                                   └── offers what to do next (suggestions)

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	allow,
	constant,
	deny,
	type FacetHost,
	int,
	invalid,
	method,
	nul,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	str,
	ThingsList,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	makeThing,
	makeWorkspace,
	ServerRuntime,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { ToolAnswer } from "../contract.ts";
import { mergeSuggestions, NO_CHANGES, reportText, suggestionsFor } from "../domain/project.ts";
import { repositoryOf } from "../domain/task-view.ts";
import { rocketPlugin } from "../plugin.ts";
import {
	PATCH_MAX,
	ProjectFields,
	type ProjectId,
	ProjectKind,
	ProjectRemote,
	ProjectSpace,
	ReportEntry,
	RUNNING_MAX,
	SUGGESTIONS_MAX,
	ThreadFields,
	ThreadKind,
	type ThreadRow,
} from "../project-contract.ts";
import { drawDiff } from "./draw-diff.ts";
import { parsePr, prDiff } from "./github.ts";
import { threadOpening } from "./project-prompts.ts";
import { halt, type Root } from "./sessions.ts";

const EMPTY_PROJECT: ProjectFields = {
	icon: "box",
	color: "gray",
	instructions: "",
	repositories: [],
	coordinator: "",
	problem: "",
	coordinatorModel: null,
	threadModel: null,
	owner: "",
	createdAt: 0,
	activityAt: 0,
	suggestions: [],
};

const EMPTY_THREAD: ThreadFields = {
	title: "",
	brief: "",
	type: "work",
	repository: "",
	model: null,
	owner: "",
	session: "",
	status: "working",
	doing: "",
	report: "",
	changes: NO_CHANGES,
	pr: "",
	tokens: 0,
	micros: 0,
	startedAt: 0,
	updatedAt: 0,
};

const said = (change: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));

/** One live member per stored field. */
function members<T extends object>(
	fields: T,
	self: { derive: (from: never, map: never) => unknown },
	value: Watchable<T>,
): { [K in keyof T]: () => Watchable<T[K]> } {
	const derive = self.derive.bind(self) as unknown as (
		from: readonly [Watchable<T>],
		map: (now: [T]) => unknown,
	) => unknown;
	return Object.fromEntries(
		Object.keys(fields).map((key) => [key, () => derive([value], ([now]) => now[key as keyof T])]),
	) as never;
}

/** Repositories as `owner/name`, each once; refuses what names none. */
function repositoriesOf(given: readonly string[]): string[] {
	const seen = new Map<string, string>();
	for (const one of given) {
		const repository = repositoryOf(one);
		if (repository === undefined) throw invalid("args", `rocket: ${one} is no repository: name it as owner/name`);
		if (!seen.has(repository.toLowerCase())) seen.set(repository.toLowerCase(), repository);
	}
	return [...seen.values()];
}

const patchFile = (dataDir: string, thread: string) =>
	join(dataDir, "rocket-threads", `${thread.replace(/[^\w.-]/g, "_")}.patch`);

/** Sends `text` into a session, queued behind a running turn: as Rocket, or as the person who wrote it. */
async function send(
	root: Root,
	session: string,
	text: string,
	from: { readonly person: PersonId; readonly name: string } | { readonly as: string },
	entry?: { readonly kind: string; readonly data: unknown },
): Promise<void> {
	const control = await root.get(SessionControl, { session: session as SessionId });
	try {
		await control.send(
			{
				text,
				author:
					"person" in from
						? { kind: "person", person: from.person, name: from.name }
						: { kind: "plugin", plugin: rocketPlugin.name, name: from.as },
				...(entry === undefined ? {} : { entry }),
				requestId: `rocket:${randomUUID()}`,
				whenBusy: "followUp",
			},
			root,
		);
	} finally {
		control.release();
	}
}

type Held<K extends typeof ProjectKind | typeof ThreadKind> = Awaited<ReturnType<typeof hold<K>>>;

/** Holds a project's or a thread's thing as the server, with its state read and its writes. */
async function hold<K extends typeof ProjectKind | typeof ThreadKind>(
	root: Root,
	Kind: K,
	workspace: WorkspaceId,
	thing: string,
) {
	const ref = await root.get(Kind.contract as typeof ProjectKind.contract, { workspace, thing: thing as ProjectId });
	const read = withTicks(ref, "read");
	const edit = withTicks(ref, "edit");
	const ops = withTicks(ref, "ops");
	if (read === undefined || edit === undefined || ops === undefined) {
		ref.release();
		throw invalid("args", "rocket: the project can't be opened");
	}
	type Fields = K extends typeof ProjectKind ? ProjectFields : ThreadFields;
	const keys = Object.keys((Kind as unknown) === ThreadKind ? EMPTY_THREAD : EMPTY_PROJECT);
	return {
		fields: () =>
			Object.fromEntries(
				keys.map((key) => [key, (read as unknown as Record<string, Watchable<unknown>>)[key]!.value]),
			) as Fields,
		edit: edit as unknown as {
			reply(args: { text: string }, ctx: Root): Promise<null>;
			stop(args: object, ctx: Root): Promise<null>;
			resolve(args: object, ctx: Root): Promise<null>;
		},
		ops: ops as unknown as {
			set(change: Partial<Fields>, ctx: Root): Promise<null>;
			spend(args: { tokens: number; micros: number; doing?: string }, ctx: Root): Promise<null>;
		},
		release: () => ref.release(),
	};
}

async function thingsOf(root: Root, workspace: WorkspaceId, kind: string): Promise<string[]> {
	const list = await root.get(ThingsList, { workspace, kind: kind as never, from: "" });
	try {
		const listed = await list.list.watch(root);
		try {
			return listed.value.rows.map((row) => row.thing as string);
		} finally {
			await listed.stop();
		}
	} finally {
		list.release();
	}
}

/** Runs `fn` with thing `thing` held, and gives it back. */
async function within<K extends typeof ProjectKind | typeof ThreadKind, T>(
	root: Root,
	Kind: K,
	workspace: WorkspaceId,
	thing: string,
	fn: (held: Held<K>) => Promise<T>,
): Promise<T> {
	const held = await hold(root, Kind, workspace, thing);
	try {
		return await fn(held);
	} finally {
		held.release();
	}
}

async function threadsOf(root: Root, space: WorkspaceId): Promise<ThreadRow[]> {
	const rows = await Promise.all(
		(await thingsOf(root, space, ThreadKind.name)).map((id) =>
			within(root, ThreadKind, space, id, async (held) => rowOf(id, held.fields())),
		),
	);
	return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

const rowOf = (id: string, thread: ThreadFields): ThreadRow => ({
	id,
	title: thread.title,
	type: thread.type,
	status: thread.status,
	repository: thread.repository,
	report: thread.report,
	changes: thread.changes,
	pr: thread.pr,
	updatedAt: thread.updatedAt,
});

/** Which part a session has in its project. */
type Part =
	| { readonly role: "coordinator"; readonly space: WorkspaceId; readonly project: string }
	| { readonly role: "thread"; readonly space: WorkspaceId; readonly project: string; readonly thread: string };

/** The part of `session` in the project it is in; undefined for any other session. */
async function partOf(root: Root, session: SessionId): Promise<Part | undefined> {
	let space: WorkspaceId | null;
	try {
		const place = await root.get(Workspace, { workspace: session as unknown as WorkspaceId });
		space = place.info.value.parent;
		place.release();
	} catch {
		return undefined;
	}
	if (space === null) return undefined;
	const project = (await thingsOf(root, space, ProjectKind.name))[0];
	if (project === undefined) return undefined;
	const boss = await within(root, ProjectKind, space, project, async (held) => held.fields().coordinator);
	if (boss === session) return { role: "coordinator", space, project };
	for (const thread of await thingsOf(root, space, ThreadKind.name))
		if (await within(root, ThreadKind, space, thread, async (held) => held.fields().session === session))
			return { role: "thread", space, project, thread };
	return undefined;
}

/** Makes a session in `space` for `owner`, on `model` or the place's own default. */
async function makeSession(
	root: Root,
	space: WorkspaceId,
	name: string,
	owner: string,
	model: ProjectFields["threadModel"],
): Promise<SessionId> {
	const made = await makeWorkspace(
		await root.get(Things, {}),
		SessionWorkspace,
		{
			workspace: space,
			name: name.slice(0, 90),
			input: { shared: false, ...(model !== null ? { model } : {}) },
			by: { kind: "person", person: owner as PersonId },
		},
		root,
	);
	return sessionOf(made.workspace);
}

export function serveProjects(host: FacetHost<PiRoamPrincipal>): void {
	const Settings = rocketPlugin.thingValue(ProjectKind, "project-state", {
		version: 1,
		schema: ProjectFields,
		empty: EMPTY_PROJECT,
	});
	const State = rocketPlugin.thingValue(ThreadKind, "thread-state", {
		version: 1,
		schema: ThreadFields,
		empty: EMPTY_THREAD,
	});

	workspaceServer(host, ProjectSpace, {
		making: async ({ input, by }) => {
			if (by.kind !== "person") throw invalid("args", "rocket: a person makes a project");
			const now = Date.now();
			return {
				things: [
					{
						kind: ProjectKind,
						name: "Project settings",
						fixed: true,
						input: {
							...EMPTY_PROJECT,
							...said({
								icon: input.icon,
								color: input.color,
								instructions: input.instructions?.trim(),
								coordinatorModel: input.coordinatorModel,
								threadModel: input.threadModel,
							}),
							repositories: repositoriesOf(input.repositories ?? []),
							owner: by.person,
							createdAt: now,
							activityAt: now,
						},
					},
				],
			};
		},
	});

	thingServer(host, ProjectKind, {
		values: [Settings],
		implement: ({ thing, self }) => {
			const state = Settings.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			return {
				...members(EMPTY_PROJECT, self as never, state.value),
				configure: ({ repositories, instructions, ...change }, ctx) => {
					const given = {
						...said(change),
						...(instructions === undefined ? {} : { instructions: instructions.trim() }),
						...(repositories === undefined ? {} : { repositories: repositoriesOf(repositories) }),
					};
					return state.update((now) => ({ ...now, ...given }), ctx);
				},
				say: async ({ text }, ctx) => {
					const { coordinator } = state.value.value;
					if (coordinator === "") throw invalid("args", "rocket: the coordinator is still being set up");
					const { principal } = ctx;
					if (principal?.kind !== "person") throw invalid("args", "rocket: a person writes to the coordinator");
					await runtime.value.host.root((root) => send(root, coordinator, text, principal), ctx);
					return state.update((now) => ({ ...now, suggestions: [], activityAt: Date.now() }), ctx);
				},
				dismiss: (_args, ctx) => state.update((now) => ({ ...now, suggestions: [] }), ctx),
				set: (change, ctx) => state.update((now) => ({ ...now, ...said(change) }), ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Settings.start(thing, input, ctx);
		},
		// Runs again after a failure or a restart: a coordinator already there is kept.
		made: async ({ thing, workspace }, ctx) => {
			await within(ctx, ProjectKind, workspace, thing, async (held) => {
				const project = held.fields();
				if (project.coordinator !== "") return;
				try {
					const coordinator = await makeSession(
						ctx,
						workspace,
						"Coordinator",
						project.owner,
						project.coordinatorModel,
					);
					await held.ops.set({ coordinator, problem: "" }, ctx);
				} catch (error) {
					await held.ops.set({ problem: String((error as Error).message) }, ctx);
				}
			});
		},
	});

	thingServer(host, ThreadKind, {
		values: [State],
		implement: ({ thing, self }) => {
			const state = State.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const change = (given: Partial<ThreadFields>, ctx: Parameters<typeof state.update>[1]) =>
				state.update((now) => ({ ...now, ...given, updatedAt: Date.now() }), ctx);
			return {
				...members(EMPTY_THREAD, self as never, state.value),
				diff: async () => {
					const pr = parsePr(state.value.value.pr);
					if (pr !== undefined) return drawDiff(await prDiff(pr.repository, pr.number));
					const kept = await readFile(patchFile(runtime.value.dataDir, thing), "utf8").catch(() => "");
					return drawDiff(kept);
				},
				reply: async ({ text }, ctx) => {
					const { session } = state.value.value;
					if (session === "") throw invalid("args", "rocket: the thread is still being set up");
					await runtime.value.host.root((root) => send(root, session, text.trim(), { as: "Project" }), ctx);
					return change({ status: "working", doing: "" }, ctx);
				},
				stop: async (_args, ctx) => {
					if (state.value.value.status !== "working") return null;
					// Marked first, so the turn ending because of this isn't told to the coordinator as a report.
					await change({ status: "stopped", doing: "" }, ctx);
					await runtime.value.host.root((root) => halt(root, state.value.value.session), ctx);
					return null;
				},
				resolve: async (_args, ctx) => {
					const working = state.value.value.status === "working";
					await change({ status: "resolved", doing: "" }, ctx);
					if (working) await runtime.value.host.root((root) => halt(root, state.value.value.session), ctx);
					return null;
				},
				set: (given, ctx) => change(said(given) as Partial<ThreadFields>, ctx),
				spend: async ({ tokens, micros, doing }, ctx) => {
					if (tokens === 0 && micros === 0 && (doing === undefined || doing === state.value.value.doing))
						return null;
					return state.update(
						(now) => ({
							...now,
							tokens: now.tokens + tokens,
							micros: now.micros + micros,
							...(doing !== undefined && now.status === "working" ? { doing } : {}),
						}),
						ctx,
					);
				},
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			if (by.kind !== "person") throw invalid("args", "rocket: a person or the coordinator starts a thread");
			const project = (await thingsOf(ctx, workspace, ProjectKind.name))[0];
			if (project === undefined) throw invalid("args", "rocket: a thread is started in a project");
			const settings = await within(ctx, ProjectKind, workspace, project, async (held) => held.fields());
			const repository =
				input.repository === undefined
					? (settings.repositories[0] ?? "")
					: input.repository.trim() === ""
						? ""
						: repositoriesOf([input.repository])[0]!;
			const now = Date.now();
			await State.start(
				thing,
				{
					...EMPTY_THREAD,
					title: input.title.trim(),
					brief: input.brief.trim(),
					type: input.type ?? "work",
					repository,
					model: input.model ?? settings.threadModel,
					owner: by.person,
					startedAt: now,
					updatedAt: now,
				},
				ctx,
			);
		},
		made: async ({ thing, workspace }, ctx) => {
			await within(ctx, ThreadKind, workspace, thing, async (held) => {
				const thread = held.fields();
				if (thread.session !== "") return;
				try {
					const session = await makeSession(ctx, workspace, thread.title, thread.owner, thread.model);
					await held.ops.set({ session }, ctx);
					await send(ctx, session, threadOpening(thread), { as: "Project" });
				} catch (error) {
					await held.ops.set(
						{ status: "needs", report: `The thread could not start: ${String((error as Error).message)}` },
						ctx,
					);
				}
			});
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(ProjectFiles, {})).drop({ thread: thing }, ctx);
		},
	});

	serveFiles(host);
	serveRemote(host);
}

/** Threads' kept patches, one file each in the Pi's data directory. */
const ProjectFiles = rocketPlugin.local("project-files", {
	version: 1,
	params: {},
	members: {
		/** Adds a piece at `at`; the first starts the patch over. Answers why not, "" when it is kept. */
		add: method(obj({ thread: str(), at: int({ min: 0 }), text: str() }), str()),
		drop: method(obj({ thread: str() }), nul()),
	},
});

function serveFiles(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ProjectFiles, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			add: async ({ thread, at, text }) => {
				const file = patchFile(runtime.value.dataDir, thread);
				await mkdir(dirname(file), { recursive: true, mode: 0o700 });
				const had = at === 0 ? "" : await readFile(file, "utf8").catch(() => "");
				if (had.length !== at) return "The pieces of the patch came out of order.";
				if (at + text.length > PATCH_MAX) return "The patch is too large to keep.";
				await writeFile(file, had + text, { mode: 0o600 });
				return "";
			},
			drop: async ({ thread }) => {
				await rm(patchFile(runtime.value.dataDir, thread), { force: true });
				return null;
			},
		};
	});
}

const refused = (message: string): ToolAnswer => ({ ok: false, message });
const taken = (message = ""): ToolAnswer => ({ ok: true, message });

function serveRemote(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ProjectRemote,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			const asServer = <T>(ctx: Root, fn: (root: Root) => Promise<T>) => runtime.value.host.root(fn, ctx);

			/** Runs `fn` for the project's coordinator, on one of its own threads. */
			const onThread = (
				ctx: Root,
				thread: string,
				fn: (held: Held<typeof ThreadKind>, root: Root) => Promise<ToolAnswer>,
			) =>
				asServer(ctx, async (root) => {
					const part = await partOf(root, session);
					if (part?.role !== "coordinator") return refused("Only a project's coordinator does this.");
					if (!(await thingsOf(root, part.space, ThreadKind.name)).includes(thread))
						return refused(`This project has no thread ${thread}.`);
					return within(root, ThreadKind, part.space, thread, (held) => fn(held, root));
				});

			return {
				start: (input, ctx) =>
					asServer(ctx, async (root) => {
						const no = (message: string) => ({ ok: false, message, thread: "" });
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return no("Only a project's coordinator starts threads.");
						const running = (await threadsOf(root, part.space)).filter((one) => one.status === "working").length;
						if (running >= RUNNING_MAX)
							return no(`${running} threads are working already. Start this one when one of them reports.`);
						const owner = await within(
							root,
							ProjectKind,
							part.space,
							part.project,
							async (held) => held.fields().owner,
						);
						try {
							const made = await makeThing(
								await root.get(Things, {}),
								ThreadKind,
								{
									workspace: part.space,
									name: input.title.trim(),
									input,
									by: { kind: "person", person: owner as PersonId },
								},
								root,
							);
							return {
								ok: true,
								message: "Started. It reports to you when its turn ends: don't wait for it.",
								thread: made.thing as string,
							};
						} catch (error) {
							return no(String((error as Error).message));
						}
					}),

				threads: (_args, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return [];
						return (await threadsOf(root, part.space)).map((one) => ({
							...one,
							report: one.report.slice(0, 400),
						}));
					}),

				thread: ({ thread }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						const found =
							part?.role === "coordinator"
								? (await threadsOf(root, part.space)).filter((one) => one.id === thread)
								: [];
						return found.length === 0
							? { ok: false, message: `This project has no thread ${thread}.`, found: [] }
							: { ok: true, message: "", found };
					}),

				tell: ({ thread, text }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						await held.edit.reply({ text }, root);
						return taken("Sent. It reports to you when its turn ends.");
					}),
				stop: ({ thread }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						await held.edit.stop({}, root);
						return taken("Stopped.");
					}),
				resolve: ({ thread }, ctx) =>
					onThread(ctx, thread, async (held, root) => {
						await held.edit.resolve({}, root);
						return taken("Put away. Telling it something picks it up again.");
					}),

				suggest: ({ suggestions }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "coordinator") return refused("Only a project's coordinator offers prompts.");
						await within(root, ProjectKind, part.space, part.project, (held) =>
							held.ops.set(
								{
									suggestions: suggestions.map((one, at) => ({
										id: `coordinator:${Date.now()}:${at}`,
										...one,
										thread: "",
										title: "",
									})),
								},
								root,
							),
						);
						return taken("Offered.");
					}),

				heard: ({ person }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role === "thread")
							await within(root, ThreadKind, part.space, part.thread, async (held) => {
								if (held.fields().status !== "working")
									await held.ops.set({ status: "working", doing: "" }, root);
							});
						else if (part?.role === "coordinator" && person)
							await within(root, ProjectKind, part.space, part.project, (held) =>
								held.ops.set({ suggestions: [], activityAt: Date.now() }, root),
							);
						return null;
					}),

				patch: ({ at, text }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "thread") return refused("Only a project's thread reports changes.");
						const why = await (await root.get(ProjectFiles, {})).add({ thread: part.thread, at, text }, root);
						return why === "" ? taken() : refused(why);
					}),

				report: ({ needsAnswer, summary, pr, changes }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "thread") return refused("Only a project's thread reports.");
						const url = pr.trim();
						if (url !== "" && parsePr(url) === undefined)
							return refused(
								"Give the pull request's URL (https://github.com/owner/name/pull/1), or leave it empty.",
							);
						return within(root, ThreadKind, part.space, part.thread, async (held) => {
							const { status } = held.fields();
							if (status === "stopped" || status === "resolved")
								return refused("This thread was stopped. End your turn.");
							await held.ops.set(
								{
									status: needsAnswer ? "needs" : "done",
									doing: "",
									report: summary.trim(),
									...(url === "" ? {} : { pr: url }),
									...(changes === undefined ? {} : { changes }),
								},
								root,
							);
							return taken("Recorded. End your turn now: the coordinator hears it then.");
						});
					}),

				spent: (used, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role === "thread")
							await within(root, ThreadKind, part.space, part.thread, (held) => held.ops.spend(used, root));
						return null;
					}),

				ended: ({ said: words, failed }, ctx) =>
					asServer(ctx, async (root) => {
						const part = await partOf(root, session);
						if (part?.role !== "thread") return null;
						const thread = await within(root, ThreadKind, part.space, part.thread, async (held) => {
							const now = held.fields();
							if (now.status === "stopped" || now.status === "resolved") return undefined;
							// No report this turn: its last words stand in for one.
							if (now.status === "working" || failed)
								await held.ops.set(
									{ status: failed ? "needs" : "done", doing: "", report: words.trim() },
									root,
								);
							return { ...held.fields(), id: part.thread };
						});
						if (thread === undefined) return null;
						const offered = suggestionsFor(thread);
						await within(root, ProjectKind, part.space, part.project, async (held) => {
							const project = held.fields();
							// Offered before the coordinator is told: they are there even when its model fails.
							await held.ops.set(
								{
									activityAt: Date.now(),
									suggestions: mergeSuggestions(
										offered,
										project.suggestions.filter((one) => one.thread !== part.thread),
										SUGGESTIONS_MAX,
									),
								},
								root,
							);
							if (project.coordinator === "") return;
							await send(
								root,
								project.coordinator,
								reportText(thread),
								{ as: "Thread" },
								{
									kind: ReportEntry.kind,
									data: {
										thread: part.thread,
										title: thread.title,
										status: thread.status,
										summary: thread.report.slice(0, 4000),
										changes: thread.changes,
										pr: thread.pr,
									},
								},
							);
						});
						return null;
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
}
