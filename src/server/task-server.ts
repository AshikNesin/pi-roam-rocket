// `TaskKind` (`rocket.task` v9) server implementation: stored thing values, task lifecycle (`making`, `made`, `deleted`),
// and every task method (`merge`, `stop`, `reply`, `diff`, `pull`, `evidence`, `prove`, `spend`, `attend`, `set`).

import { type FacetHost, invalid, type PiRoamPrincipal, type Watchable } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	Activity,
	Attention,
	Mode as ModeSchema,
	PIECE_BYTES,
	Proof,
	type PullRead,
	TaskFields,
	TaskKind,
	Usage,
} from "../contract.ts";
import { repositoryOf, titleOf } from "../domain/task-view.ts";
import { plain } from "../domain/words.ts";
import { rocketPlugin } from "../plugin.ts";
import { drawDiff } from "./draw-diff.ts";
import { folderOf, prune, readPiece } from "./evidence.ts";
import { mergePr, parsePr, prDiff, prView } from "./github.ts";
import { builderPrompt, changesPrompt, quickPrompt } from "./prompts.ts";
import { RocketRequests } from "./requests.ts";
import {
	ATTENTION_FIELDS,
	BUILT,
	EMPTY_TASK,
	halt,
	MOVING,
	QUIET,
	type Root,
	type SessionTracker,
	startSession,
	TASK_FIELDS,
	tell,
	UNPROVEN,
	UNSPENT,
	USAGE_FIELDS,
	withTask,
} from "./sessions.ts";
import { RocketStore } from "./store.ts";

/** Maximum hand-over entries retained per task (most recent entries kept). */
const MAX_PROOFS = 20;

export function serveTaskKind(host: FacetHost<PiRoamPrincipal>, tracker: SessionTracker): void {
	const Info = rocketPlugin.thingValue(TaskKind, "state", { version: 1, schema: TaskFields, empty: EMPTY_TASK });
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
			const runtime = self.registry(ServerRuntime);

			const syncRequest = (ctx: Root) => requests.sync({ workspace, task: thing }, ctx);
			const phone = (what: string, words: string, ctx: Root) =>
				void store
					.push({ title: `${what}: ${titleOf(info.value.value.goal)}`, message: plain(words) }, ctx)
					.catch(() => {});
			const clearWaiting = async (ctx: Root) => {
				if (attention.value.value.waiting) await attention.update(() => MOVING, ctx);
			};

			const state = Object.fromEntries(
				TASK_FIELDS.map((key) => [key, () => self.derive([info.value], ([s]) => s[key])]),
			) as { [K in keyof TaskFields]: () => Watchable<TaskFields[K]> };
			const usage = Object.fromEntries(
				USAGE_FIELDS.map((key) => [key, () => self.derive([spent.value], ([now]) => now[key])]),
			) as { [K in keyof Usage]: () => Watchable<number> };
			const calls = Object.fromEntries(
				ATTENTION_FIELDS.map((key) => [key, () => self.derive([attention.value], ([now]) => now[key])]),
			) as { [K in keyof Attention]: () => Watchable<Attention[K]> };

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
					await shown.update((now) => ({ proof: [...now.proof, entry].slice(-MAX_PROOFS) }), ctx);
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
					const wasWaiting = attention.value.value.waiting;
					await clearWaiting(ctx);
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
					const trimmed = text.trim();
					if (trimmed === "") throw invalid("args", "rocket: write a reply");
					const task = info.value.value;
					const to = task.status === "reviewing" ? task.reviewer : task.session;
					if (to === "" || task.status === "merged")
						throw invalid("args", "rocket: nobody is waiting for an answer");
					// Replying to a ready task asks the builder for changes and moves it back to `working`.
					if (task.status === "ready") {
						await runtime.value.host.root((root) => tell(root, to, changesPrompt(trimmed)), ctx);
						await info.update(
							(now) => ({ ...now, status: "working" as const, reviewer: "", note: trimmed }),
							ctx,
						);
					} else {
						await runtime.value.host.root((root) => tell(root, to, trimmed), ctx);
						if (task.status === "stopped")
							await info.update((now) => ({ ...now, status: "working" as const }), ctx);
					}
					await clearWaiting(ctx);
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
						if (view.status === "merged" && info.value.value.status === "ready") {
							await info.update((now) => ({ ...now, status: "merged" as const, note: "" }), ctx);
							await spent.update((now) => ({ ...now, endedAt: now.endedAt || Date.now() }), ctx);
							await clearWaiting(ctx);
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
					// A quick task has nothing to merge: its person closes it whenever they have what they asked for.
					if (mode.value.value.quick) {
						if (task.status === "merged") return null;
						await runtime.value.host.root((root) => halt(root, task.session), ctx);
						await info.update((now) => ({ ...now, status: "merged" as const, note: "" }), ctx);
						await spent.update((now) => ({ ...now, endedAt: Date.now() }), ctx);
						await clearWaiting(ctx);
						await syncRequest(ctx);
						return null;
					}
					if (task.status !== "ready" || pr === undefined) throw invalid("args", "rocket: nothing to merge yet");
					// Only merge the exact commit that was reviewed: GitHub refuses if new commits were pushed since.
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
					await clearWaiting(ctx);
					await syncRequest(ctx);
					return null;
				},

				stop: async (_args, ctx) => {
					const task = info.value.value;
					if (task.status === "merged") return null;
					await runtime.value.host.root(async (root) => {
						await halt(root, task.session);
						await halt(root, task.reviewer);
					}, ctx);
					await info.update((now) => ({ ...now, status: "stopped" as const, reviewer: "" }), ctx);
					await clearWaiting(ctx);
					await syncRequest(ctx);
					return null;
				},

				brief: (_args, ctx) => store.instructions({ repository: info.value.value.repository }, ctx),

				set: async (change, ctx) => {
					const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
					const before = info.value.value.status;
					await info.update((now) => ({ ...now, ...given }), ctx);
					if (change.status !== undefined) await clearWaiting(ctx);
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
			const repository = quick && input.repository.trim() === "" ? "" : repositoryOf(input.repository);
			if (repository === undefined) throw invalid("args", "rocket: name the repository as owner/name");
			if (by.kind !== "person") throw invalid("args", "rocket: a person starts a task");
			await Info.start(
				thing,
				{
					...EMPTY_TASK,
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
		made: async ({ thing, workspace }, ctx) => {
			await withTask(ctx, workspace, thing, async (task, set, brief) => {
				if (task.session !== "") return;
				try {
					const standing = await brief().catch(() => "");
					const prompt = `${task.quick ? quickPrompt(task) : builderPrompt(task)}${
						standing === "" ? "" : `\n\nThis project's standing instructions, from its person:\n${standing}`
					}`;
					await startSession(ctx, tracker, workspace, task, titleOf(task.goal), prompt, (session) =>
						set({ session }),
					);
				} catch (error) {
					await set({
						status: "stopped",
						note: `The builder could not start: ${String((error as Error).message)}`,
					});
				}
			});
		},
		deleted: async (thing, ctx) => {
			tracker.forgetTask(thing);
			await (await ctx.get(RocketStore, {})).forget({ task: thing }, ctx);
			await (await ctx.get(RocketRequests, {})).forget({ task: thing }, ctx);
		},
	});
}
