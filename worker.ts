// Rocket's worker facet: the `rocket__run` tools a run session's agent (and its fresh reviewer session) calls, and
// the two gates the agent cannot talk its way past — `openPr` needs complete evidence, `requestMerge` parks on the
// human gate by risk tier.

import { arr, bool, contribute, defineFacet, int, obj, oneOf, str } from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { MergeRequest, type MergeRequestInput, RocketRemote, RunId } from "./contract.ts";
import { rocketPlugin } from "./plugin.ts";

/** The installed names of the two gated tools. */
export const OPEN_PR_TOOL = "rocket__run__openPr";
export const REQUEST_MERGE_TOOL = "rocket__run__requestMerge";
/** The memo key under which a parked merge call keeps its request id (a call's own task). */
const ASKED = rocketPlugin.id("merge-asked");

const INSTRUCTIONS =
	"Every tool takes `run`: the run id from your first input. Call `restate` before coding; record one observed result per done-when check, every command with its output and a screenshot before `openPr`; `requestReview` after CI passes; `requestMerge` when the review passes. Findings from the reviewer are fixed or answered with `answerFinding` before requesting review again (3 rounds at most). A third failed round stops the run for a person; never weaken a check to reach green.";

const NAMESPACE = {
	name: "rocket__run",
	description: `Rocket run tools for the run session's agent: restate the checks, record evidence, open the PR, request review, request the human-gated merge. ${INSTRUCTIONS}`,
};

const OK = obj({ ok: bool() });

// biome-ignore lint/suspicious/noExplicitAny: the Chord context and remote object are used loosely here
async function getRemote(ctx: any): Promise<Record<string, (...args: any[]) => Promise<any>>> {
	return await ctx.get(RocketRemote, {});
}

export default defineFacet((host) => {
	contribute(host, rocketPlugin.id("run-tools"), (self) => {
		const tools = [
			defineTool({
				name: "rocket__run__restate",
				description:
					"Before coding, restates the task's done-when checks, exactly as written in the first input. Saves them on the run and moves it to implement.",
				parameters: obj({ run: RunId, checks: arr(str({ min: 1, max: 2000 }), { min: 1, max: 3 }) }),
				structuredOutputSchema: OK,
				execute: async ({ run, checks }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.restate!({ run, checks }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__recordCheck",
				description:
					"Records what you observed for done-when check `index` (0-based) after running the real app through the changed journey.",
				parameters: obj({ run: RunId, index: int({ min: 0 }), observed: str({ min: 1, max: 4000 }) }),
				structuredOutputSchema: OK,
				execute: async ({ run, index, observed }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.recordCheck!({ run, index, observed }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__recordCommand",
				description: "Records one command you ran (a cheap check, build or app boot) and its output.",
				parameters: obj({
					run: RunId,
					command: str({ min: 1, max: 4000 }),
					output: str({ min: 1, max: 20000 }),
				}),
				structuredOutputSchema: OK,
				execute: async ({ run, command, output }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.recordCommand!({ run, command, output }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__recordScreenshot",
				description: "Records the path of a screenshot of the changed journey in the real app.",
				parameters: obj({ run: RunId, path: str({ min: 1, max: 1000 }) }),
				structuredOutputSchema: OK,
				execute: async ({ run, path }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.recordScreenshot!({ run, path }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__selfVerified",
				description:
					"Stamps the commit with how it was verified (a one-line summary) after the evidence is recorded.",
				parameters: obj({ run: RunId, summary: str({ max: 500 }) }),
				structuredOutputSchema: OK,
				execute: async ({ run, summary }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.selfVerified!({ run, summary }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__openPr",
				description:
					"Records the PR you opened: url, number, head sha, branch and the changed files. Blocked unless one observed result per check, a command with output and a screenshot are recorded.",
				parameters: obj({
					run: RunId,
					url: str({ min: 1, max: 1000 }),
					number: int({ min: 1 }),
					sha: str({ min: 1, max: 200 }),
					branch: str({ min: 1, max: 300 }),
					files: arr(str({ min: 1, max: 500 }), { max: 500 }),
				}),
				structuredOutputSchema: OK,
				execute: async ({ run, url, number, sha, branch, files }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.openPr!({ run, url, number, sha, branch, files }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__requestReview",
				description:
					"After CI passes: starts a fresh-context reviewer on the diff (round 1 to 3). Refused while findings are open.",
				parameters: obj({ run: RunId }),
				structuredOutputSchema: obj({ started: bool(), reason: str() }),
				execute: async ({ run }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							return (await remote.requestReview!({ run }, ctx)) as { started: boolean; reason: string };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__answerFinding",
				description: "Fixes or answers review finding `index`: say what you changed or why it is not a problem.",
				parameters: obj({ run: RunId, index: int({ min: 0 }), answer: str({ min: 1, max: 4000 }) }),
				structuredOutputSchema: OK,
				execute: async ({ run, index, answer }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.answerFinding!({ run, index, answer }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__reportReview",
				description:
					'Reviewer only: reports the review\'s verdict and its findings. verdict "pass" only with zero findings.',
				parameters: obj({
					run: RunId,
					verdict: oneOf("pass", "fail"),
					findings: arr(obj({ title: str({ min: 1, max: 300 }), detail: str({ min: 1, max: 4000 }) }), {
						max: 50,
					}),
				}),
				structuredOutputSchema: OK,
				execute: async ({ run, verdict, findings }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.reportReview!({ run, verdict, findings }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__requestMerge",
				description:
					"When the review passed: requests the merge. Low tier merges on green; medium and high park on a person's decision in their Inbox.",
				parameters: obj({ run: RunId }),
				structuredOutputSchema: OK,
				execute: async ({ run }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							await remote.merged!({ run }, ctx);
							return { ok: true };
						}, context),
					),
			}),
			defineTool({
				name: "rocket__run__failRound",
				description:
					"Reports a failed self-verify round: goes back to implement; a third failure stops the run for a person.",
				parameters: obj({ run: RunId, reason: str({ min: 1, max: 2000 }) }),
				structuredOutputSchema: obj({ stopped: bool() }),
				execute: async ({ run, reason }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							return (await remote.failRound!({ run, reason }, ctx)) as { stopped: boolean };
						}, context),
					),
			}),
		];

		const hooks = [
			hook(ToolTask, {
				beforeTool: async (call, api, context) => {
					if (call.name === OPEN_PR_TOOL) {
						const run = String(call.arguments.run ?? "");
						const decision = await chord(async (ctx) => {
							const remote = await getRemote(ctx);
							return (await remote.gateOpenPr!({ run }, ctx)) as { action: string; reason: string };
						}, context);
						if (decision.action === "block") return { block: decision.reason };
						return undefined;
					}
					if (call.name !== REQUEST_MERGE_TOOL) return undefined;
					const run = String(call.arguments.run ?? "");
					const asked = await api.memo<{ request: string }>(ASKED, context);
					if (asked !== undefined) {
						const settled = await api.readSignal(RequestSettled, asked.request, context);
						if (settled?.kind === "value") {
							if (settled.value.status === "resolved") {
								const result = settled.value.result as { allow?: boolean; comment?: string } | null;
								if (result?.allow === true) {
									const check = await chord(async (ctx) => {
										const remote = await getRemote(ctx);
										return (await remote.verifyMerge!({ run }, ctx)) as { action: string; reason: string };
									}, context);
									if (check.action === "allow") return undefined;
									await chord(async (ctx) => {
										const remote = await getRemote(ctx);
										await remote.mergeDenied!({ run, comment: check.reason }, ctx);
									}, context);
									return { block: check.reason };
								}
								const comment = typeof result?.comment === "string" ? result.comment : "";
								await chord(async (ctx) => {
									const remote = await getRemote(ctx);
									await remote.mergeDenied!({ run, comment }, ctx);
								}, context);
								return {
									block: `rocket: sent back: ${comment === "" ? "revise and request merge again" : comment}`,
								};
							}
							await chord(async (ctx) => {
								const remote = await getRemote(ctx);
								await remote.mergeDenied!({ run, comment: "" }, ctx);
							}, context);
							return { block: "rocket: the merge request was closed without an approval" };
						}
						if (settled?.kind === "expired") return { block: "rocket: the merge request expired" };
						return { sleep: { signals: [RequestSettled.key(asked.request)] } };
					}
					const decision = await chord(async (ctx) => {
						const remote = await getRemote(ctx);
						return (await remote.gateMerge!({ run }, ctx)) as {
							action: string;
							reason: string;
							input?: MergeRequestInput;
						};
					}, context);
					if (decision.action === "block") return { block: decision.reason };
					if (decision.action === "allow") return undefined;
					const input = decision.input;
					if (input === undefined) return { block: "rocket: the merge gate gave no question to ask" };
					const receipt = await raiseAsAgents(
						MergeRequest,
						{ input, why: "Rocket's human gate: decide this merge." },
						withRequestInvocation(
							{ conversationId: api.conversationId, callId: call.id, taskId: api.taskId },
							context,
						),
					);
					await api.memo(ASKED, { request: receipt.request }, context);
					if (receipt.status !== "open" && receipt.status !== "resolved")
						return { block: "rocket: the merge request could not be opened" };
					return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
				},
			}),
		];

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: "rocket",
				namespace: NAMESPACE,
				tools,
				hooks,
			}),
		]);
	});
});
