// Rocket in a session: a count of what each model response spent, for the task the session works for, and the two
// agent tools. `done` is the builder's only way forward and `review` the reviewer's; the server decides
// what each call does from the session that makes it.

import {
	bool,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { RocketRemote, ToolAnswer } from "./contract.ts";
import { doingOf } from "./doing.ts";
import { rocketPlugin } from "./plugin.ts";

/** The last thing each conversation's model said, until its turn ends. */
const lastWords = new Map<string, string>();

const remoteOf = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(RocketRemote, {});
type Remote = Awaited<ReturnType<typeof remoteOf>>;

/** The longest a turn waits for what it tells Rocket. */
const TELL_MS = 2_000;

/**
 * Tells Rocket something in the order it happened (a turn's last response before its end), never failing the turn.
 * Settles once it is told, or after `TELL_MS`: a model step's context ends with the step and takes a call still going
 * with it, so the step waits for its own.
 */
let told: Promise<unknown> = Promise.resolve();
function report(
	context: Context,
	call: (remote: Remote, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
): Promise<unknown> {
	told = told.then(() => chord(async (ctx) => call(await remoteOf(ctx), ctx), context)).catch(() => {});
	let timer: NodeJS.Timeout;
	const late = new Promise((resolve) => {
		timer = setTimeout(resolve, TELL_MS);
	});
	return Promise.race([told, late]).finally(() => clearTimeout(timer));
}

export default defineFacet((host) => {
	contribute(host, rocketPlugin.id("tools"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: "rocket",
				hooks: [
					hook(GenerationTask, {
						afterResponse: async (message, api, context) => {
							const text = message.content
								.map((part) => (part.type === "text" ? part.text : ""))
								.join("")
								.trim();
							if (text !== "") lastWords.set(String(api.conversationId), text);
							const { usage } = message;
							const tokens =
								usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
							const doing = doingOf(message.content).slice(0, 300);
							if (tokens <= 0 && doing === "") return;
							const spent = {
								tokens: Math.max(0, Math.round(tokens)),
								micros: Math.max(0, Math.round(usage.cost.total * 1_000_000)),
								...(doing !== "" ? { doing } : {}),
							};
							await report(context, (remote, ctx) => remote.spent(spent, ctx));
						},
						// A turn that ends is told to Rocket: a task still waiting on this session then waits for its person.
						onRunEnd: (end, api, context) => {
							const key = String(api.conversationId);
							const words = lastWords.get(key) ?? "";
							lastWords.delete(key);
							const said =
								end.kind === "unanswered"
									? `The turn failed (${end.reason}${end.detail !== undefined ? `: ${end.detail}` : ""}).`
									: words;
							void report(context, (remote, ctx) => remote.idle({ said: said.slice(-20000) }, ctx));
						},
					}),
				],
				namespace: {
					name: "rocket__task",
					description: "Rocket's tools for the session building or reviewing a Rocket task.",
				},
				tools: [
					defineTool({
						name: "rocket__task__done",
						description:
							"Builder: hands the task's pull request over for review. Refused, with the reason, while the pull request's checks are failing or still running.",
						parameters: obj({ pr: str({ min: 1, max: 1000 }) }),
						structuredOutputSchema: ToolAnswer,
						execute: async ({ pr }, _api, context) =>
							answered(await chord(async (ctx) => (await ctx.get(RocketRemote, {})).done({ pr }, ctx), context)),
					}),
					defineTool({
						name: "rocket__task__review",
						description:
							"Reviewer: reports the verdict on the task's pull request. `pass: true` only when nothing must change; otherwise `findings` lists what must, each with file and line.",
						parameters: obj({ pass: bool(), findings: str({ max: 20000 }) }),
						structuredOutputSchema: ToolAnswer,
						execute: async ({ pass, findings }, _api, context) =>
							answered(
								await chord(
									async (ctx) => (await ctx.get(RocketRemote, {})).review({ pass, findings }, ctx),
									context,
								),
							),
					}),
				],
			}),
		]);
	});
});
