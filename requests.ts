// Rocket's Pi Roam requests on the server: one request per waiting episode of a task, followed via `RequestOutcomeOf`
// across restarts and upgrades, so Pi Roam's Inbox and Rocket's Inbox share one source of truth.

import {
	arr,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	contribute,
	type FacetHost,
	int,
	isChordError,
	json,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	query,
	type RequestId,
	type RequestOutcome,
	type Static,
	str,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	RequestOutcomeOf,
	raiseAsServer,
	ServerRuntime,
	serveRequestTypes,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	type Attention,
	MergeRequest,
	type Mode,
	type Proof,
	QuestionRequest,
	REVIEW_ROUNDS,
	ROCKET_REQUEST_TYPES,
	StoppedRequest,
	type TaskFields,
	type TaskId,
	TaskKind,
} from "./contract.ts";
import { parsePr } from "./github.ts";
import { rocketPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Persisted request tracking for one task: guarantees one request per waiting episode and idempotent settlement. */
const TaskRequestRow = obj({
	task: str(),
	workspace: str(),
	/** Open Pi Roam request id for the current waiting episode, or "". */
	request: str(),
	/** Monotonic episode counter: each new waiting episode gets key `rocket:<task>:<kind>:<seq>`. */
	seq: int(),
	/** Episode kind this row has raised for: "", "ready", "waiting", "stopped". */
	kind: str(),
	/** Highest `seq` whose request already settled (prevents re-raising after decline/expiry). */
	settledSeq: int(),
	/** Last request id whose outcome was already applied (prevents re-applying after restart). */
	handled: str(),
	/** Fingerprint of what was asked in this episode (question text, reviewed commit + note, or stop note). */
	digest: opt(str()),
});
type TaskRequestRow = Static<typeof TaskRequestRow>;

const TaskRequestsTable = rocketPlugin.table("task-requests", {
	version: 1,
	columns: { task: str(), data: json(TaskRequestRow, { version: 1 }) },
	key: ["task"],
});

/** What `serveRequests` needs from `server.ts` to execute answers on a task. */
export type TaskActions = {
	readonly merge: (root: Root, workspace: WorkspaceId, task: TaskId) => Promise<void>;
	readonly requestChanges: (root: Root, workspace: WorkspaceId, task: TaskId, text: string) => Promise<void>;
	readonly reply: (root: Root, workspace: WorkspaceId, task: TaskId, text: string) => Promise<void>;
	readonly doneQuick: (root: Root, workspace: WorkspaceId, task: TaskId) => Promise<void>;
	readonly stop: (root: Root, workspace: WorkspaceId, task: TaskId) => Promise<void>;
	readonly noteError: (root: Root, workspace: WorkspaceId, task: TaskId, note: string) => Promise<void>;
	readonly attendError: (root: Root, workspace: WorkspaceId, task: TaskId, said: string) => Promise<void>;
};

export const RocketRequests = rocketPlugin.local("requests", {
	version: 1,
	params: {},
	members: {
		/** Currently open Pi Roam request ids, one entry per waiting task. */
		active: arr(obj({ task: str(), request: str() })),
		/** Reconciles a task's open request with its current state. */
		sync: method(obj({ workspace: str(), task: str() }), nul()),
		/** Stops watching and deletes stored request metadata for a deleted task. */
		forget: method(obj({ task: str() }), nul()),
	},
});

const titleOf = (goal: string): string => goal.trim().split("\n")[0]!.slice(0, 180) || "Task";

type TaskSnapshot = Pick<TaskFields, "goal" | "repository" | "status" | "round" | "pr" | "note" | "session"> &
	Pick<Attention, "waiting" | "said"> &
	Mode &
	Proof;

async function readTask(root: Root, workspace: WorkspaceId, task: TaskId): Promise<TaskSnapshot | undefined> {
	let ref: Awaited<ReturnType<typeof root.get<typeof TaskKind.contract>>>;
	try {
		ref = await root.get(TaskKind.contract, { workspace, thing: task });
	} catch {
		return undefined;
	}
	try {
		const read = withTicks(ref, "read");
		if (read === undefined) return undefined;
		return {
			goal: read.goal.value,
			repository: read.repository.value,
			status: read.status.value,
			round: read.round.value,
			pr: read.pr.value,
			note: read.note.value,
			session: read.session.value,
			waiting: read.waiting.value,
			said: read.said.value,
			quick: read.quick.value,
			proof: read.proof.value,
		};
	} finally {
		ref.release();
	}
}

type DesiredKind = "" | "ready" | "waiting" | "stopped";

function desiredKindOf(task: TaskSnapshot): DesiredKind {
	if (task.waiting && (task.status === "working" || task.status === "reviewing")) return "waiting";
	if (task.status === "ready") return "ready";
	if (task.status === "stopped") return "stopped";
	return "";
}

/** Fingerprint of what the person is being asked so a changed question, reviewed commit, or note raises a new request. */
function digestOf(task: TaskSnapshot, kind: Exclude<DesiredKind, "">): string {
	if (kind === "waiting") return JSON.stringify([task.status === "reviewing", task.quick, task.said]);
	if (kind === "ready") {
		const reviewed = task.proof.findLast((one) => one.by === "reviewer")?.commit ?? "";
		return JSON.stringify([task.pr, reviewed, task.note]);
	}
	return JSON.stringify([task.quick, task.session !== "", task.note]);
}

function failureMessage(what: string, why: string, text?: string): string {
	const kept = text !== undefined && text.trim() !== "" ? `\n\nYour message (not sent):\n\n${text.trim()}` : "";
	return `Could not ${what}: ${why}${kept}`;
}

/** Walks `workspace` and its non-session descendants, collecting every Rocket task. */
async function allTasks(root: Root, workspace: WorkspaceId): Promise<{ workspace: WorkspaceId; task: TaskId }[]> {
	const found: { workspace: WorkspaceId; task: TaskId }[] = [];
	const seen = new Set<WorkspaceId>();
	const visit = async (at: WorkspaceId) => {
		if (seen.has(at)) return;
		seen.add(at);
		const list = await root.get(ThingsList, { workspace: at, kind: TaskKind.name, from: "" });
		try {
			const watched = await list.list.watch(root);
			try {
				for (const row of watched.value.rows) found.push({ workspace: at, task: row.thing as TaskId });
			} finally {
				await watched.stop();
			}
		} finally {
			list.release();
		}
		const ws = await root.get(Workspace, { workspace: at });
		try {
			const kids = await ws.children.watch(root);
			try {
				for (const child of kids.value.rows) {
					if (child.kind !== "pi.sessions.session") await visit(child.workspace);
				}
			} finally {
				await kids.stop();
			}
		} finally {
			ws.release();
		}
	};
	await visit(workspace);
	return found;
}

const BY_ROCKET = { kind: "plugin", plugin: rocketPlugin.name, name: "Rocket" } as const;

export function serveRequests(host: FacetHost<PiRoamPrincipal>, actions: TaskActions): void {
	host.serve(RocketRequests, (_params, self) => {
		const table = self.table(TaskRequestsTable);
		const runtime = self.registry(ServerRuntime);
		const rows = new Map<string, TaskRequestRow>();
		const active = self.writable<readonly { readonly task: string; readonly request: string }[]>([]);
		const queues = new Map<string, Promise<unknown>>();
		const inOutcome = new Set<string>();
		const watchers = new Map<string, () => void>();
		let closed = false;

		const publishActive = () => {
			const next: { readonly task: string; readonly request: string }[] = [];
			for (const [task, row] of rows) if (row.request !== "") next.push({ task, request: row.request });
			active.set(next);
		};

		const save = async (row: TaskRequestRow, ctx: Context) => {
			rows.set(row.task, row);
			await self.tx((tx) => tx.put(table, { task: row.task, data: row }), ctx);
			publishActive();
		};

		const unwatch = (request: string) => {
			const stop = watchers.get(request);
			if (stop !== undefined) {
				watchers.delete(request);
				stop();
			}
		};

		const serialize = <T>(task: string, fn: () => Promise<T>): Promise<T> => {
			const prev = queues.get(task) ?? Promise.resolve();
			const next = prev.catch(() => {}).then(fn);
			queues.set(task, next);
			void next.finally(() => {
				if (queues.get(task) === next) queues.delete(task);
			});
			return next;
		};

		const watchOutcome = (task: string, workspace: WorkspaceId, request: RequestId) => {
			if (closed || watchers.has(request)) return;
			const { context: watchCtx, cancel } = withCancel(BACKGROUND_CONTEXT);
			watchers.set(request, () => cancel());

			void runtime.value.host
				.root(async (root) => {
					const ref = await root.get(RequestOutcomeOf, { request });
					try {
						const outcome = await until(ref.outcome, (value) => value.kind !== "open", root);
						unwatch(request);
						if (outcome.kind !== "open")
							await serialize(task, () => applyOutcome(workspace, task as TaskId, request, outcome));
					} finally {
						ref.release();
					}
				}, watchCtx)
				.catch((error) => {
					const shuttingDown =
						closed || watchCtx.abortSignal?.aborted || (isChordError(error) && error.code === "released");
					if (!shuttingDown) console.error(`rocket: failed to watch request ${request}:`, error);
					unwatch(request);
				});
		};

		const applyOutcome = async (
			workspace: WorkspaceId,
			task: TaskId,
			request: RequestId,
			outcome: RequestOutcome | { readonly kind: "gone" },
		) => {
			if (closed) return;
			const current = rows.get(task);
			if (current === undefined || current.handled === request) return;
			// Ignore settlements for a request that was already superseded or cleared by an external state change.
			if (current.request !== request) return;

			const settled: TaskRequestRow = {
				...current,
				request: "",
				settledSeq: Math.max(current.settledSeq, current.seq),
				handled: request,
			};
			await save(settled, BACKGROUND_CONTEXT);

			if (outcome.kind !== "resolved") return;
			const answer = outcome.result as Record<string, unknown> | null;
			if (answer === null || typeof answer !== "object") return;

			inOutcome.add(task);
			let reraiseOnFailure = false;
			try {
				await runtime.value.host.root(async (root) => {
					const snap = await readTask(root, workspace, task);
					if (snap === undefined) return;
					const action = answer.action;
					const recordFailure = async (what: string, error: unknown, userText?: string) => {
						const why = error instanceof Error ? error.message : String(error);
						const msg = failureMessage(what, why, userText);
						if (current.kind === "waiting") {
							const combined = snap.said.trim() === "" ? msg : `${msg}\n\n---\n\n${snap.said}`;
							await actions.attendError(root, workspace, task, combined.slice(0, 20_000));
						} else {
							await actions.noteError(root, workspace, task, msg.slice(0, 20_000));
						}
						reraiseOnFailure = true;
					};
					if (current.kind === "ready") {
						if (snap.status !== "ready") return;
						if (action === "merge") {
							try {
								await actions.merge(root, workspace, task);
							} catch (error) {
								await recordFailure("merge the pull request", error);
							}
						} else if (action === "changes" && typeof answer.text === "string" && answer.text.trim() !== "") {
							try {
								await actions.requestChanges(root, workspace, task, answer.text.trim());
							} catch (error) {
								await recordFailure("request changes", error, answer.text);
							}
						}
					} else if (current.kind === "waiting") {
						if (!snap.waiting) return;
						if (action === "reply" && typeof answer.text === "string" && answer.text.trim() !== "") {
							try {
								await actions.reply(root, workspace, task, answer.text.trim());
							} catch (error) {
								await recordFailure("send your reply", error, answer.text);
							}
						} else if (action === "done" && snap.quick) {
							try {
								await actions.doneQuick(root, workspace, task);
							} catch (error) {
								await recordFailure("close the task", error);
							}
						} else if (action === "stop") {
							try {
								await actions.stop(root, workspace, task);
							} catch (error) {
								await recordFailure("stop the task", error);
							}
						}
					} else if (current.kind === "stopped") {
						if (snap.status !== "stopped") return;
						if (action === "reply" && typeof answer.text === "string" && answer.text.trim() !== "") {
							try {
								await actions.reply(root, workspace, task, answer.text.trim());
							} catch (error) {
								await recordFailure("send your reply", error, answer.text);
							}
						} else if (action === "done" && snap.quick) {
							try {
								await actions.doneQuick(root, workspace, task);
							} catch (error) {
								await recordFailure("close the task", error);
							}
						}
					}
				}, BACKGROUND_CONTEXT);
			} catch (error) {
				console.error(`rocket: applying outcome of request ${request} for task ${task} failed:`, error);
			} finally {
				inOutcome.delete(task);
			}
			if (reraiseOnFailure) {
				const latest = rows.get(task);
				if (latest !== undefined) await save({ ...latest, kind: "", digest: "" }, BACKGROUND_CONTEXT);
			}
			await reconcile(workspace, task, BACKGROUND_CONTEXT);
		};

		const raiseFor = async (
			root: Root,
			workspace: WorkspaceId,
			task: TaskId,
			snap: TaskSnapshot,
			kind: Exclude<DesiredKind, "">,
			key: string,
		): Promise<RequestId | undefined> => {
			const things = await root.get(Things, {});
			const title = titleOf(snap.goal);
			if (kind === "ready") {
				const pr = parsePr(snap.pr);
				const reviewer = snap.proof.findLast((one) => one.by === "reviewer");
				const builder = snap.proof.findLast((one) => one.by === "builder");
				const passed = reviewer?.pass ?? true;
				const checked = [...(reviewer?.checked ?? []), ...(builder?.checked ?? [])].slice(0, 20);
				const github = reviewer?.github.length ? reviewer.github : (builder?.github ?? []);
				const checksPassed = github.filter((c) =>
					["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.state.toUpperCase()),
				).length;
				const checksFailing = github.filter((c) =>
					["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(
						c.state.toUpperCase(),
					),
				).length;
				const why = !passed
					? `The reviewer still objects after ${REVIEW_ROUNDS} rounds; your call.`
					: snap.note.trim() !== ""
						? "The previous merge could not complete."
						: "The agent offers its work for review.";
				const receipt = await raiseAsServer(
					things,
					MergeRequest,
					{
						workspace,
						by: BY_ROCKET,
						key,
						why,
						input: {
							task,
							title,
							repository: snap.repository,
							pr: snap.pr,
							prNumber: pr?.number ?? 0,
							passed,
							round: snap.round,
							note: snap.note.slice(0, 20_000),
							checked,
							untested: (builder?.untested ?? "").slice(0, 4000),
							checksPassed,
							checksFailing,
						},
					},
					root,
				);
				return receipt.status === "open" ? receipt.request : undefined;
			}
			if (kind === "waiting") {
				const reviewer = snap.status === "reviewing";
				const why = snap.quick
					? "The agent finished and came back to you."
					: reviewer
						? "The reviewer stopped without a verdict."
						: "The builder paused and needs your answer.";
				const receipt = await raiseAsServer(
					things,
					QuestionRequest,
					{
						workspace,
						by: BY_ROCKET,
						key,
						why,
						input: {
							task,
							title,
							repository: snap.repository,
							quick: snap.quick,
							reviewer,
							said: snap.said.slice(0, 20_000),
						},
					},
					root,
				);
				return receipt.status === "open" ? receipt.request : undefined;
			}
			const why = snap.note.trim() !== "" ? "The task stopped with an error." : "The task was stopped.";
			const receipt = await raiseAsServer(
				things,
				StoppedRequest,
				{
					workspace,
					by: BY_ROCKET,
					key,
					why,
					input: {
						task,
						title,
						repository: snap.repository,
						quick: snap.quick,
						hasSession: snap.session !== "",
						note: snap.note.slice(0, 20_000),
					},
				},
				root,
			);
			return receipt.status === "open" ? receipt.request : undefined;
		};

		const reconcile = async (workspace: WorkspaceId, task: TaskId, ctx: Context) => {
			if (closed) return;
			const snap = await runtime.value.host.root((root) => readTask(root, workspace, task), ctx);
			const existing = rows.get(task) ?? {
				task,
				workspace,
				request: "",
				seq: 0,
				kind: "",
				settledSeq: 0,
				handled: "",
			};

			if (snap === undefined) {
				if (existing.request !== "") unwatch(existing.request);
				if (rows.has(task)) {
					rows.delete(task);
					await self.tx((tx) => tx.delete(table, { task }), ctx);
					publishActive();
				}
				return;
			}

			const desired = desiredKindOf(snap);
			if (desired === "") {
				if (existing.request !== "") unwatch(existing.request);
				if (existing.request !== "" || existing.kind !== "" || (existing.digest ?? "") !== "") {
					await save({ ...existing, workspace, request: "", kind: "", digest: "" }, ctx);
				}
				return;
			}

			const digest = digestOf(snap, desired);
			const sameDigest = existing.digest === undefined || existing.digest === digest;

			// Already have an open request for this exact waiting episode and content.
			if (existing.kind === desired && existing.request !== "" && sameDigest) {
				if (existing.digest === undefined) await save({ ...existing, digest }, ctx);
				watchOutcome(task, workspace, existing.request as RequestId);
				return;
			}

			// This episode's request already settled (e.g. declined or expired) with the same content; don't raise in a loop.
			if (
				existing.kind === desired &&
				existing.request === "" &&
				sameDigest &&
				existing.settledSeq >= existing.seq &&
				existing.seq > 0
			) {
				return;
			}

			// Start a new episode (or resume an episode that crashed before saving its request id).
			if (existing.request !== "") unwatch(existing.request);
			const resuming =
				existing.kind === desired && existing.request === "" && sameDigest && existing.settledSeq < existing.seq;
			const seq = resuming ? existing.seq : existing.seq + 1;
			const prepared: TaskRequestRow = {
				...existing,
				workspace,
				request: "",
				seq,
				kind: desired,
				digest,
			};
			if (!resuming) await save(prepared, ctx);

			const key = `rocket:${task}:${desired}:${seq}`;
			try {
				const raised = await runtime.value.host.root(
					(root) => raiseFor(root, workspace, task, snap, desired, key),
					ctx,
				);
				if (raised === undefined) {
					// Request with this key already settled (e.g. answered while we were down).
					await save({ ...prepared, settledSeq: seq }, ctx);
					return;
				}
				await save({ ...prepared, request: raised }, ctx);
				watchOutcome(task, workspace, raised);
			} catch (error) {
				// No eligible editors in the workspace, or workspace archived/unavailable: don't break task state writes.
				console.error(`rocket: could not raise ${desired} request for task ${task}:`, error);
			}
		};

		self.open(
			async (ctx) => {
				const saved = await self.tx((tx) => tx.page(table, query(TaskRequestsTable), 5000), ctx);
				for (const item of saved.items) rows.set(item.task, item.data);
				publishActive();
				// Re-attach watchers for any open requests from before restart.
				for (const row of rows.values()) {
					if (row.request !== "") watchOutcome(row.task, row.workspace as WorkspaceId, row.request as RequestId);
				}
				// Reconcile all existing tasks across the Pi (picks up tasks already waiting when upgrading to 2.20.0).
				void runtime.value.host
					.root(async (root) => {
						const pi = await (await root.get(Things, {})).pi({}, root);
						const tasks = await allTasks(root, pi);
						for (const { workspace, task } of tasks) {
							if (closed) return;
							await serialize(task, () => reconcile(workspace, task, BACKGROUND_CONTEXT));
						}
					}, BACKGROUND_CONTEXT)
					.catch((error) => console.error("rocket: startup request reconciliation failed:", error));
			},
			() => {
				closed = true;
				for (const stop of watchers.values()) stop();
				watchers.clear();
			},
		);

		return {
			active: self.derive([active], ([list]) => [...list]),
			sync: async ({ workspace, task }, ctx) => {
				if (inOutcome.has(task)) return null;
				await serialize(task, () => reconcile(workspace as WorkspaceId, task as TaskId, ctx));
				return null;
			},
			forget: async ({ task }, ctx) => {
				await serialize(task, async () => {
					const existing = rows.get(task);
					if (existing?.request) unwatch(existing.request);
					if (rows.delete(task)) {
						await self.tx((tx) => tx.delete(table, { task }), ctx);
						publishActive();
					}
				});
				return null;
			},
		};
	});

	contribute(host, rocketPlugin.id("request-types"), (self) => {
		serveRequestTypes(self, ROCKET_REQUEST_TYPES);
		// Keep `RocketRequests` open for the lifetime of the server so RequestOutcomeOf watchers stay alive without any page open.
		self.get(RocketRequests, {});
	});
}
