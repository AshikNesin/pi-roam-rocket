// `RocketRemote` (`rocket.dispatch` v6): serves agent session calls (`done`, `review`, `keep`, `spent`, `idle`).
// Every call is scoped to the calling worker's admitted session id — an agent can only advance its own task.

import { allow, constant, deny, type FacetHost, type PiRoamPrincipal, withTicks } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { REVIEW_ROUNDS, RocketRemote, type TaskId, TaskKind, type ToolAnswer } from "../contract.ts";
import { pullIn } from "../domain/status.ts";
import { titleOf } from "../domain/task-view.ts";
import { addPiece, described, drop, folderOf } from "./evidence.ts";
import { parsePr, prChecks, sameCommit } from "./github.ts";
import { findingsPrompt, reviewerPrompt } from "./prompts.ts";
import { halt, type Root, type SessionTracker, startSession, taskOf, tell, withTask } from "./sessions.ts";

const refuseTool = (message: string): ToolAnswer => ({ ok: false, message });

export function serveDispatchRemote(host: FacetHost<PiRoamPrincipal>, tracker: SessionTracker): void {
	host.serve(
		RocketRemote,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			const asServer = <T>(ctx: Root, fn: (root: Root) => Promise<T>) => runtime.value.host.root(fn, ctx);

			return {
				spent: ({ tokens, micros, doing }, ctx) =>
					asServer(ctx, async (root) => {
						const found = await tracker.lookup(root, session);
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
						const found = await tracker.lookup(root, session);
						if (found === null) return null;
						const ref = await root.get(TaskKind.contract, {
							workspace: found.workspace,
							thing: found.thing as TaskId,
						});
						try {
							const read = withTicks(ref, "read");
							const ops = withTicks(ref, "ops");
							if (read === undefined || ops === undefined) return null;
							const builds = read.status.value === "working" && read.session.value === session;
							const reviews = read.status.value === "reviewing" && read.reviewer.value === session;
							if (!builds && !reviews) return null;
							const words = said.trim().slice(-4000);
							// Quick tasks don't call `done`: detect a PR URL mentioned in the agent's final reply.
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
						const found = await tracker.lookup(root, session);
						if (found === null) return refuseTool("This session works for no Rocket task.");
						const why = await addPiece(folderOf(runtime.value.dataDir, found.thing), piece);
						return why === undefined ? { ok: true, message: "" } : refuseTool(why);
					}),

				done: ({ pr: url, checked, seen: files, untested }, ctx) =>
					asServer(ctx, async (root): Promise<ToolAnswer> => {
						const found = await taskOf(root, session, "session");
						if (found === undefined) return refuseTool("This session builds no Rocket task.");
						const answer = await withTask(
							root,
							found.workspace,
							found.thing,
							async (task, set, _brief, prove) => {
								if (task.status === "merged") return refuseTool("This task is merged already.");
								const pr = parsePr(url);
								if (pr === undefined)
									return refuseTool("Give the pull request's URL (https://github.com/owner/name/pull/1).");
								if (pr.repository.toLowerCase() !== task.repository.toLowerCase())
									return refuseTool(`The pull request must be in ${task.repository}.`);
								let seen: Awaited<ReturnType<typeof prChecks>>;
								try {
									seen = await prChecks(pr.repository, pr.number);
								} catch (error) {
									return refuseTool(
										`Rocket could not read the pull request: ${String((error as Error).message)}`,
									);
								}
								if (!seen.open) return refuseTool("That pull request is not open.");
								if (seen.checks === "failed")
									return refuseTool(
										"Its checks are failing. Read them with `gh pr checks`, fix, push, then call again.",
									);
								if (seen.checks === "pending")
									return refuseTool(
										`Its checks are still running. Wait with \`gh pr checks ${url} --watch\`, then call again.`,
									);
								if (checked.length === 0)
									return refuseTool(
										"Say what you checked: for each thing, the command or steps and what came out. Your person reads it before merging.",
									);
								await halt(root, task.reviewer);
								// A round counts reviewer rejections; a person intervening resets the count to 1.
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
									tracker,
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
						if (found === undefined) return refuseTool("This session reviews no Rocket task.");
						const answer = await withTask(
							root,
							found.workspace,
							found.thing,
							async (task, set, _brief, prove) => {
								if (!pass && findings.trim() === "") return refuseTool("Say what must change, or pass it.");
								if (pass && checked.length === 0)
									return refuseTool(
										"Say what you checked, how, and what you saw: your person reads it before merging.",
									);
								const pr = parsePr(task.pr);
								if (pr === undefined) return refuseTool("The task has no pull request.");
								let seen: Awaited<ReturnType<typeof prChecks>>;
								try {
									seen = await prChecks(pr.repository, pr.number);
								} catch (error) {
									return refuseTool(
										`Rocket could not read the pull request: ${String((error as Error).message)}`,
									);
								}
								if (seen.commit !== "" && !sameCommit(commit, seen.commit))
									return refuseTool(
										`The pull request is at ${seen.commit} now, not ${commit}. Check that commit out, read what changed, then report on it.`,
									);
								if (pass && seen.checks !== "passed")
									return refuseTool(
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
									await tell(root, task.session, findingsPrompt(findings.trim()));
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
}
