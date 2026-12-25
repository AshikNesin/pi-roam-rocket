// Rocket in a session: a count of what each model response spent, for the task the session works for, and the two
// agent tools. `done` is the builder's only way forward and `review` the reviewer's; the server decides
// what each call does from the session that makes it.

import { bool, contribute, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { RocketRemote, ToolAnswer } from "./contract.ts";
import { rocketPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	contribute(host, rocketPlugin.id("tools"), (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: "rocket",
				hooks: [
					hook(GenerationTask, {
						afterResponse: (message, _api, context) => {
							const { usage } = message;
							const tokens =
								usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
							if (tokens <= 0) return;
							const spent = { tokens: Math.round(tokens), micros: Math.round(usage.cost.total * 1_000_000) };
							// Counting never holds a turn up or fails it.
							void chord(async (ctx) => (await ctx.get(RocketRemote, {})).spent(spent, ctx), context).catch(
								() => {},
							);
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
