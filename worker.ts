// Rocket in a session: a count of what each model response spent, for the task the session works for, and the two
// agent tools. `done` is the builder's only way forward and `review` the reviewer's; the server decides
// what each call does from the session that makes it.

import { randomUUID } from "node:crypto";
import {
	arr,
	bool,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { chord, defineExtension, type ExecutionEnv, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { Checked, EVIDENCE_BYTES, EVIDENCE_FILES, PIECE_BYTES, RocketRemote, ToolAnswer } from "./contract.ts";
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

/** What a hand-over's `files` are: paths on the session's machine. */
const Files = arr(obj({ path: str({ min: 1, max: 4000 }), caption: str({ max: 500 }) }), { max: EVIDENCE_FILES });
type Files = Static<typeof Files>;
const FILES =
	" `files` are pictures (PNG, JPEG, WebP, GIF) and recordings (MP4, WebM) on this machine that show it working, each with a caption; empty when there is nothing to see.";

const read = <T>(result: { ok: true; value: T } | { ok: false; error: Error }, path: string): T => {
	if (result.ok) return result.value;
	throw new Error(`${path} could not be read: ${result.error.message}`);
};

/** Sends the files at these paths to Rocket, a piece at a time; answers them as a hand-over names them, or why not. */
async function sent(
	files: Files,
	env: ExecutionEnv | undefined,
	context: Context,
): Promise<{ seen: { id: string; caption: string }[] } | { why: string }> {
	const seen: { id: string; caption: string }[] = [];
	if (env === undefined)
		return files.length === 0 ? { seen } : { why: "This session has no machine to read files on." };
	for (const { path, caption } of files) {
		const id = randomUUID();
		let why: string | undefined;
		try {
			const full = read(await env.absolutePath(path, context), path);
			const reader = read(await env.openBinaryReader(full, undefined, context), path);
			try {
				const { size } = read(await reader.info(context), path);
				if (size === 0 || size > EVIDENCE_BYTES)
					return { why: `${path}: a file must hold something and be at most ${EVIDENCE_BYTES / 1024 / 1024} MB.` };
				for (let at = 0; at < size && why === undefined; ) {
					const bytes = read(await reader.read(at, Math.min(PIECE_BYTES, size - at), context), path);
					if (bytes.length === 0) return { why: `${path} changed while it was read.` };
					const piece = { id, at, bytes, last: at + bytes.length >= size };
					const answer = await chord(async (ctx) => (await remoteOf(ctx)).keep(piece, ctx), context);
					if (!answer.ok) why = `${path}: ${answer.message}`;
					at += bytes.length;
				}
			} finally {
				await reader.close(context);
			}
		} catch (error) {
			why = String((error as Error).message);
		}
		if (why !== undefined) return { why };
		seen.push({ id, caption });
	}
	return { seen };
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
							"Builder: hands the task's pull request over for review. Refused, with the reason, while the pull request's checks are failing or still running. `checked` is shown to the person who merges: each thing you proved, how (the command, or what you did) and what you saw, in its own words. `untested` says what you did not check, or is empty." +
							FILES,
						parameters: obj({
							pr: str({ min: 1, max: 1000 }),
							checked: arr(Checked, { max: 40 }),
							files: Files,
							untested: str({ max: 4000 }),
						}),
						structuredOutputSchema: ToolAnswer,
						execute: async ({ files, ...given }, api, context) => {
							const sending = await sent(files, api.env, context);
							if ("why" in sending) return answered({ ok: false, message: sending.why });
							const { seen } = sending;
							return answered(
								await chord(async (ctx) => (await remoteOf(ctx)).done({ ...given, seen }, ctx), context),
							);
						},
					}),
					defineTool({
						name: "rocket__task__review",
						description:
							"Reviewer: reports the verdict on the task's pull request. `pass: true` only when nothing must change; otherwise `findings` lists what must, each with file and line. `commit` is the commit you read (`git rev-parse HEAD`). `checked` is shown to the person who merges: each thing you made sure of, how (the command, or what you read) and what you saw." +
							FILES,
						parameters: obj({
							pass: bool(),
							commit: str({ min: 7, max: 64 }),
							checked: arr(Checked, { max: 40 }),
							files: Files,
							findings: str({ max: 20000 }),
						}),
						structuredOutputSchema: ToolAnswer,
						execute: async ({ files, ...given }, api, context) => {
							const sending = await sent(files, api.env, context);
							if ("why" in sending) return answered({ ok: false, message: sending.why });
							const { seen } = sending;
							return answered(
								await chord(async (ctx) => (await remoteOf(ctx)).review({ ...given, seen }, ctx), context),
							);
						},
					}),
				],
			}),
		]);
	});
});
