// Projects end to end on a real Pi Roam test server with real session workers and scripted models: a coordinator
// starts a thread, the thread reports, its changes are kept and drawn, the coordinator is woken, and prompts are offered.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import {
	changesText,
	countChanges,
	fromPerson,
	memoryIndex,
	mergeSuggestions,
	presetOf,
	projectLine,
	reportText,
	suggestionsFor,
	threadGroups,
	threadLine,
	WORKFLOWS,
} from "../src/domain/project.ts";
import {
	type ProjectFields,
	type ProjectHow,
	type ProjectInput,
	ProjectKind,
	type ProjectMemory,
	ProjectRemote,
	ProjectSpace,
	type Suggestion,
	type ThreadFields,
	type ThreadHow,
	type ThreadInput,
	ThreadKind,
} from "../src/project-contract.ts";
import { ProjectThreads } from "../src/server/project-threads.ts";
import { cleanFixtures, type FixtureDirs, prepareFixtures, RocketHarness } from "./harness.ts";

process.env.ROCKET_OFFLINE = "1";

let fixtures: FixtureDirs;
let h: RocketHarness;
let work: string;
/** When the running test began: what it keeps, `kept` reads of the transcript, was written after it. */
let since = 0;

before(async () => {
	fixtures = await prepareFixtures();
	work = await mkdtemp(join(tmpdir(), "rocket-projects-"));
	// One server for the file: each test makes projects of its own under `h.pi`, so they never share state.
	h = await RocketHarness.open(fixtures);
});
after(async () => {
	await h?.close();
	await cleanFixtures(fixtures);
	await rm(work, { recursive: true, force: true });
});
beforeEach(() => {
	since = Date.now();
});

const start = (args: object) =>
	callAnswer("codemode", { code: `return await tools.rocket__project__start_thread(${JSON.stringify(args)});` });
const report = (args: object) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__report(${JSON.stringify({ summary: "Done.", needsAnswer: false, pr: "", ...args })});`,
	});

async function model(name: string, script: readonly string[]): Promise<ModelChoice> {
	const provider = await testModelProvider(h.server, { workspace: h.pi, by: h.owner, name, script }, context);
	return { provider, model: ids.model("faux-1"), thinking: "medium" };
}

async function make(input: ProjectInput): Promise<WorkspaceId> {
	return h.asServer(
		async (ctx) =>
			(
				await makeWorkspace(
					await ctx.get(Things, {}),
					ProjectSpace,
					{ workspace: h.pi, name: "Shop", input, by: { kind: "person", person: h.owner.person } },
					ctx,
				)
			).workspace,
	);
}

/** Every thing of `Kind` in `space`: its fields as they are now, and its `edit` calls as the owner. */
async function every(space: WorkspaceId, Kind: typeof ProjectKind | typeof ThreadKind) {
	return h.as(h.owner, async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: Kind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const found = [];
		for (const { thing } of listed.value.rows) {
			const ref = await ctx.get(Kind.contract as typeof ThreadKind.contract, {
				workspace: space,
				thing: thing as never,
			});
			const read = withTicks(ref, "read") as unknown as Record<string, { readonly value: unknown }>;
			const keys = Kind === (ThreadKind as unknown) ? THREAD_KEYS : PROJECT_KEYS;
			found.push({ id: thing as string, ...Object.fromEntries(keys.map((key) => [key, read[key]!.value])) });
			ref.release();
		}
		await listed.stop();
		list.release();
		return found;
	});
}
const PROJECT_KEYS = [
	"workflow",
	"reviewerModel",
	"coordinatorModel",
	"autoMemory",
	"reviewers",
	"notes",
	"coordinator",
	"problem",
	"instructions",
	"repositories",
	"suggestions",
	"icon",
	"color",
];
const THREAD_KEYS = [
	"workflow",
	"stage",
	"reviewer",
	"round",
	"merged",
	"proof",
	"title",
	"brief",
	"status",
	"session",
	"report",
	"changes",
	"pr",
	"repository",
	"type",
	"tokens",
];
const project = async (space: WorkspaceId) =>
	(await every(space, ProjectKind))[0] as unknown as ProjectFields & ProjectHow & ProjectMemory & { id: string };
const threads = async (space: WorkspaceId) =>
	(await every(space, ThreadKind)) as unknown as (ThreadFields & ThreadHow & { id: string })[];

const exists = (path: string) =>
	stat(path).then(
		() => true,
		() => false,
	);

async function until<T>(what: string, read: () => Promise<T>, ok: (now: T) => boolean): Promise<T> {
	for (let tries = 0; tries < 300; tries++) {
		const now = await read();
		if (ok(now)) return now;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`never got there: ${what}: ${JSON.stringify(await read())}`);
}

// biome-ignore lint/suspicious/noExplicitAny: a test calls whichever method it names
const edit = (space: WorkspaceId, Kind: any, thing: string, fn: (edit: any, read: any, ctx: any) => Promise<unknown>) =>
	h.as(h.owner, async (ctx) => {
		const ref = await ctx.get(Kind.contract, { workspace: space, thing });
		try {
			return await fn(withTicks(ref as never, "edit" as never), withTicks(ref as never, "read" as never), ctx);
		} finally {
			(ref as { release(): void }).release();
		}
	});

const answers = (session: string) =>
	h.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: session as SessionId });
		try {
			return (await control.answer({ entries: 20 }, ctx)).answers;
		} finally {
			control.release();
		}
	});

/** Whether `text` is in anything the server kept during this test: here, in a session's transcript. */
async function kept(text: string): Promise<boolean> {
	for (const entry of await readdir(h.server.dataDir, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const file = join(entry.parentPath, entry.name);
		const info = await stat(file).catch(() => undefined);
		if (info === undefined || info.mtimeMs < since) continue;
		const found = await readFile(file).catch(() => undefined);
		if (found?.includes(text)) return true;
	}
	return false;
}

const ready = (space: WorkspaceId) =>
	until(
		"a coordinator",
		() => project(space),
		(now) => now.coordinator !== "" || now.problem !== "",
	);

it("makes a project with its coordinator, and changes its settings", async () => {
	const space = await make({
		color: "orange",
		instructions: "  Ask before deleting.  ",
		repositories: ["https://github.com/acme/shop.git", "acme/Shop", "acme/docs"],
	});
	const made = await ready(space);
	assert.equal(made.problem, "");
	assert.deepEqual([made.icon, made.color, made.instructions], ["box", "orange", "Ask before deleting."]);
	assert.deepEqual(made.repositories, ["acme/shop", "acme/docs"], "each once, as owner/name");
	await edit(space, ProjectKind, made.id, (now, _read, ctx) =>
		now.configure({ icon: "orbit", instructions: "New." }, ctx),
	);
	const changed = await project(space);
	assert.deepEqual([changed.icon, changed.instructions, changed.color], ["orbit", "New.", "orange"]);
	await assert.rejects(
		() => edit(space, ProjectKind, made.id, (now, _read, ctx) => now.configure({ repositories: ["not one"] }, ctx)),
		/owner\/name/,
	);
	await assert.rejects(() => make({ repositories: ["nope"] }), /owner\/name/);
});

it("runs a thread, keeps its changes in its own copy, wakes the coordinator, and offers what to do next", async () => {
	const repo = join(work, "repo");
	const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
	execFileSync("git", ["init", "-q", repo]);
	await writeFile(join(repo, "a.txt"), "one\ntwo\n");
	git("add", "-A");
	git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
	await writeFile(join(repo, "a.txt"), "one\nTWO\n");
	await writeFile(join(repo, "new.txt"), "fresh\n");

	const space = await make({
		instructions: "RULE",
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", [
			start({ title: "Fix login", brief: "Fix the login." }),
			"On it.",
			"The login is fixed.",
			"Opening it.",
			"It is open.",
		]),
		threadModel: await model("Hand", [
			report({ summary: "Fixed the **login**.", folder: repo }),
			"Reported.",
			report({ summary: "Opened it.", pr: "https://github.com/acme/shop/pull/7" }),
			"Reported again.",
		]),
	});
	const { id, coordinator } = await ready(space);
	await edit(space, ProjectKind, id, (now, _read, ctx) => now.say({ text: "please fix the login" }, ctx));

	const [thread] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	assert.ok(thread !== undefined);
	assert.deepEqual([thread.title, thread.repository, thread.type], ["Fix login", "acme/shop", "work"]);
	assert.equal(thread.report, "Fixed the **login**.");
	assert.deepEqual(thread.changes, { files: 2, added: 2, removed: 1 }, "an edit and a new file, uncommitted");
	assert.equal(
		execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repo }).toString(),
		"",
		"its index is left alone",
	);
	const drawn = (await edit(space, ThreadKind, thread.id, (_now, read, ctx) => read.diff({}, ctx))) as {
		name: string;
		html: string;
		status: string;
		additions: number;
		deletions: number;
		binary: boolean;
	}[];
	assert.deepEqual(
		drawn
			.map(({ html, ...rest }) => ({ ...rest, rendered: html.includes("data-diff") }))
			.sort((a, b) => a.name.localeCompare(b.name)),
		[
			{ name: "a.txt", status: "modified", additions: 1, deletions: 1, binary: false, rendered: true },
			{ name: "new.txt", status: "added", additions: 1, deletions: 0, binary: false, rendered: true },
		],
	);

	const offered = await until(
		"suggestions",
		() => project(space),
		(now) => now.suggestions.length > 0,
	);
	assert.deepEqual(
		offered.suggestions.map((one) => one.label),
		["Open a pull request", "Push to the main branch", "Walk me through it"],
	);
	await until(
		"the coordinator's word",
		() => answers(coordinator),
		(all) => all.at(-1)?.text === "The login is fixed.",
	);
	assert.equal((await project(space)).suggestions.length, 3, "the report's own turn leaves them");

	// A pressed suggestion goes in as the person, and takes the offers away.
	await edit(space, ProjectKind, id, (now, _read, ctx) => now.say({ text: offered.suggestions[0]!.prompt }, ctx));
	assert.deepEqual((await project(space)).suggestions, []);
	const heard = await until(
		"the pressed prompt's answer",
		() => answers(coordinator),
		(all) => all.at(-1)?.text === "Opening it.",
	);
	assert.equal(heard.at(-1)?.author?.kind, "person");

	// Written to again, the thread works again and reports its pull request.
	await edit(space, ThreadKind, thread.id, (now, _read, ctx) => now.reply({ text: "Open a pull request." }, ctx));
	const [again] = await until(
		"a pull request",
		() => threads(space),
		([one]) => one?.pr !== "" && one?.status === "done",
	);
	assert.equal(again?.pr, "https://github.com/acme/shop/pull/7");
	const merge = await until(
		"a merge offered",
		() => project(space),
		(now) => now.suggestions.length > 0,
	);
	assert.equal(merge.suggestions[0]?.label, "Merge #7");
});

it("takes a thread's last words when it reports nothing, and says when it could not answer", async () => {
	const space = await make({
		threadModel: await model("Quiet", ["Which database?"]),
		coordinatorModel: await model("Boss", ["Ok."]),
	});
	const { id } = await ready(space);
	assert.ok(id);
	const boss = (await project(space)).coordinator as SessionId;
	const remote = <T>(session: string, fn: (now: Awaited<ReturnType<typeof get>>, ctx: never) => Promise<T>) =>
		h.as(h.agent(session), async (ctx) => fn(await get(ctx as never), ctx as never));
	// biome-ignore lint/suspicious/noExplicitAny: the remote as whoever calls holds it
	const get = async (ctx: any): Promise<any> => ctx.get(ProjectRemote, {});

	const begun = await remote(boss, (now, ctx) =>
		now.start({ title: "Look", brief: "Look into it.", type: "research" }, ctx),
	);
	assert.equal((begun as { ok: boolean }).ok, true);
	const [thread] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	assert.equal(thread?.report, "Which database?");
	assert.equal(thread?.repository, "");

	// Each call is checked against the caller's part.
	const no = (await remote(thread!.session, (now, ctx) => now.start({ title: "x", brief: "y" }, ctx))) as {
		ok: boolean;
	};
	assert.equal(no.ok, false, "a thread starts no thread");
	const bad = (await remote(boss, (now, ctx) =>
		now.report({ needsAnswer: false, summary: "x", pr: "", checked: [], untested: "" }, ctx),
	)) as {
		ok: boolean;
	};
	assert.equal(bad.ok, false, "a coordinator reports nothing");
	const lost = (await remote(boss, (now, ctx) => now.tell({ thread: "elsewhere", text: "x" }, ctx))) as {
		message: string;
	};
	assert.match(lost.message, /no thread/);

	// Put away, it stays so; written to, it works again.
	await remote(boss, (now, ctx) => now.resolve({ thread: thread!.id }, ctx));
	assert.equal((await threads(space))[0]?.status, "resolved");
	await remote(thread!.session, (now, ctx) => now.ended({ said: "late", failed: false }, ctx));
	assert.equal((await threads(space))[0]?.status, "resolved", "a late turn end changes nothing");
	await remote(boss, (now, ctx) => now.tell({ thread: thread!.id, text: "Postgres." }, ctx));
	await until(
		"done again",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	await remote(thread!.session, (now, ctx) => now.heard({ person: false }, ctx));
	await remote(thread!.session, (now, ctx) => now.ended({ said: "The turn failed (x).", failed: true }, ctx));
	assert.equal((await threads(space))[0]?.status, "needs");
});

it("finds a turn's end nobody heard, also after a restart, and tells the coordinator once", async () => {
	const space = await make({
		coordinatorModel: await model("Boss", ["Noted.", "Noted twice."]),
		threadModel: await model("Hand", ["All good."]),
	});
	const { coordinator } = await ready(space);
	const sweep = () => h.asServer(async (ctx) => (await ctx.get(ProjectThreads, {})).sweep({ grace: 0 }, ctx));
	const thread = await h.asServer(
		async (ctx) =>
			(
				await makeThing(
					await ctx.get(Things, {}),
					ThreadKind,
					{
						workspace: space,
						name: "Look",
						input: { title: "Look", brief: "Look." },
						by: { kind: "person", person: h.owner.person },
					},
					ctx,
				)
			).thing,
	);
	await until(
		"the first word",
		() => answers(coordinator),
		(all) => all.at(-1)?.text === "Noted.",
	);
	await sweep();
	assert.equal((await threads(space))[0]?.status, "done", "nothing is owed once it is told");

	// Set to work, and the server goes away before the turn's end is heard: here there is none at all.
	await h.asServer(async (ctx) => {
		const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing: thread });
		await withTicks(ref, "ops")!.set({ status: "working" }, ctx);
		ref.release();
	});
	await h.restart();
	assert.equal((await threads(space))[0]?.status, "working");
	await sweep();
	const [found] = await threads(space);
	assert.deepEqual([found?.status, found?.report], ["needs", "The turn ended without an answer."]);
	await sweep();
	await until(
		"told of it",
		() => answers(coordinator),
		(all) => all.at(-1)?.text === "Noted twice.",
	);
});

const CHECKED = [{ what: "The tests pass.", how: "npm test", saw: "48 passed" }];
const PULL = "https://github.com/acme/shop/pull/7";

/** A stand-in gh in a folder of its own: prChecks passes and pr view --json body,files answers from config.json. */
const FAKE_GH =
	'#!/usr/bin/env node\nimport { readFileSync, writeFileSync } from "node:fs";\nimport { dirname, join } from "node:path";\nimport { fileURLToPath } from "node:url";\nconst dir = dirname(fileURLToPath(import.meta.url));\nconst args = process.argv.slice(2);\nconst config = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));\nfunction main() {\n\tif (args[0] === "pr" && args[1] === "view") {\n\t\tconst fields = args[args.indexOf("--json") + 1] ?? "";\n\t\tif (fields.includes("body") || fields.includes("files")) {\n\t\t\tif (config.failDetails) {\n\t\t\t\tprocess.stderr.write("fake gh: unreadable description\\n");\n\t\t\t\tprocess.exitCode = 1;\n\t\t\t\treturn;\n\t\t\t}\n\t\t\tconst countFile = join(dir, "count");\n\t\t\tlet count = 0;\n\t\t\ttry {\n\t\t\t\tcount = Number(readFileSync(countFile, "utf8")) || 0;\n\t\t\t} catch {}\n\t\t\twriteFileSync(countFile, String(count + 1));\n\t\t\tconst list = Array.isArray(config.details) ? config.details : [config.details];\n\t\t\tconst details = list[Math.min(count, list.length - 1)];\n\t\t\tprocess.stdout.write(\n\t\t\t\tJSON.stringify({\n\t\t\t\t\tnumber: 7,\n\t\t\t\t\ttitle: "Change",\n\t\t\t\t\turl: config.url ?? "https://github.com/acme/shop/pull/7",\n\t\t\t\t\tstate: "OPEN",\n\t\t\t\t\t...details,\n\t\t\t\t}),\n\t\t\t);\n\t\t\treturn;\n\t\t}\n\t\tprocess.stdout.write(\n\t\t\tJSON.stringify({\n\t\t\t\tstate: "OPEN",\n\t\t\t\theadRefOid: "0123456789abcdef0123456789abcdef01234567",\n\t\t\t\tstatusCheckRollup: [],\n\t\t\t}),\n\t\t);\n\t\treturn;\n\t}\n\tprocess.stderr.write("fake gh: unsupported " + args.join(" ") + "\\n");\n\tprocess.exitCode = 1;\n}\nmain();\n';

async function fakeGh(details: object | readonly object[], extra: { failDetails?: boolean } = {}) {
	const dir = await mkdtemp(join(work, "gh-"));
	await writeFile(join(dir, "gh"), FAKE_GH, { mode: 0o755 });
	await writeFile(join(dir, "config.json"), JSON.stringify({ details, ...extra }));
	return dir;
}

/** Runs `fn` with the fake gh first on PATH and Rocket online (not ROCKET_OFFLINE). */
async function withOnlineGh(dir: string, fn: () => Promise<void>) {
	const paths = process.env.PATH ?? "";
	const offline = process.env.ROCKET_OFFLINE;
	process.env.PATH = `${dir}:${paths}`;
	delete process.env.ROCKET_OFFLINE;
	try {
		await fn();
	} finally {
		process.env.PATH = paths;
		if (offline === undefined) delete process.env.ROCKET_OFFLINE;
		else process.env.ROCKET_OFFLINE = offline;
	}
}

const files = (...paths: string[]) => paths.map((path) => ({ path }));
const verdict = (args: object) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__review(${JSON.stringify({ commit: "0123456789", checked: CHECKED, findings: "", ...args })});`,
	});

/** Calls the project's remote as `session`. */
const as = <T>(session: string, fn: (now: never, ctx: never) => Promise<T>) =>
	h.as(h.agent(session), async (ctx) => fn((await ctx.get(ProjectRemote, {})) as never, ctx as never));
// biome-ignore lint/suspicious/noExplicitAny: a test calls whichever method it names
type Any = any;

const thread = (space: WorkspaceId, input: ThreadInput) =>
	h.asServer(
		async (ctx) =>
			(
				await makeThing(
					await ctx.get(Things, {}),
					ThreadKind,
					{ workspace: space, name: input.title, input, by: { kind: "person", person: h.owner.person } },
					ctx,
				)
			).thing,
	);

it("holds a thread to its workflow: a pull request, proof, a review that sends it back, and a merge", async () => {
	const repo = join(work, "flow");
	execFileSync("git", ["init", "-q", repo]);
	await writeFile(join(repo, "a.txt"), "one\n");
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [
			// Refused: a change without a pull request, then one without proof. Then handed over.
			report({ summary: "Changed it.", folder: repo }),
			report({ summary: "Opened it.", pr: PULL }),
			report({ summary: "Proved it.", pr: PULL, checked: CHECKED, untested: "Windows." }),
			"Reported.",
			// Sent back by the reviewer, it asks; answered, it hands over again.
			report({ summary: "Which one?", needsAnswer: true }),
			"Asked.",
			report({ summary: "Fixed it.", pr: PULL, checked: CHECKED }),
			"Reported again.",
		]),
	});
	const { id, coordinator } = await ready(space);
	const strict = await model("Strict", [
		verdict({ pass: false, findings: "a.txt:1 says one, not two" }),
		"Failed it.",
	]);
	const kind = await model("Kind", [verdict({ pass: true }), "Passed it."]);
	const reviewed = { pullRequest: true, review: true, proof: true, merge: "auto" } as const;
	await edit(space, ProjectKind, id, (now, _read, ctx) =>
		now.tune({ workflow: reviewed, reviewerModel: strict }, ctx),
	);
	await thread(space, { title: "Count to two", brief: "Say two." });

	const [asked] = await until(
		"its question",
		() => threads(space),
		([one]) => one?.report === "Which one?",
	);
	assert.ok(asked !== undefined);
	assert.deepEqual([asked.status, asked.stage, asked.round, asked.pr], ["needs", "", 1, PULL]);
	assert.deepEqual(
		asked.proof.map((one) => [one.by, one.round, one.pass, one.note]),
		[
			["thread", 1, true, "Windows."],
			["reviewer", 1, false, "a.txt:1 says one, not two"],
		],
		"the two refused reports left nothing",
	);
	assert.ok((await project(space)).reviewers.includes(asked.reviewer));
	await until(
		"told of the question",
		() => answers(coordinator),
		(all) => all.length === 1,
	);

	// Later changes of the project's workflow don't reach a thread under way; its reviewer's model does.
	await edit(space, ProjectKind, id, (now, _read, ctx) =>
		now.tune({ workflow: { ...reviewed, review: false, merge: "ask" }, reviewerModel: kind }, ctx),
	);
	await edit(space, ThreadKind, asked.id, (now, _read, ctx) => now.reply({ text: "Two." }, ctx));
	const [merged] = await until(
		"the merge",
		() => threads(space),
		([one]) => one?.merged === true && one.status === "resolved",
	);
	assert.deepEqual([merged?.status, merged?.stage, merged?.report], ["resolved", "", "Fixed it."]);
	assert.deepEqual(
		merged?.proof.slice(-2).map((one) => [one.by, one.pass]),
		[
			["thread", true],
			["reviewer", true],
		],
	);
	await until(
		"told of the merge",
		() => answers(coordinator),
		(all) => all.length === 2,
	);
	assert.deepEqual((await project(space)).suggestions, [], "a merged pull request asks for nothing");
});

it("YOLO workflow: reviews the change against its brief and merges by itself once it passes", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL, checked: CHECKED }), "Reported."]),
	});
	const { id, coordinator } = await ready(space);
	const kind = await model("Kind", [verdict({ pass: true }), "Passed it."]);
	await edit(space, ProjectKind, id, (now, _read, ctx) =>
		now.tune({ workflow: WORKFLOWS.yolo, reviewerModel: kind }, ctx),
	);
	await thread(space, { title: "Ship it", brief: "Add the feature that was asked for." });
	const [merged] = await until(
		"the automatic merge",
		() => threads(space),
		([one]) => one?.merged === true && one.status === "resolved",
	);
	assert.deepEqual(
		[merged?.status, merged?.stage, merged?.report, merged?.workflow.merge],
		["resolved", "", "Opened it.", "auto"],
	);
	assert.deepEqual([merged?.proof.at(-1)?.by, merged?.proof.at(-1)?.pass], ["reviewer", true]);
	await until(
		"told of the merge",
		() => answers(coordinator),
		(all) => all.length === 1,
	);
	assert.ok(await kept("First check that the pull request does what this brief asked"));
	assert.ok(await kept("show-me-style"), "the thread is told to make its pull request description visual");
});

it("never auto-merges a YOLO thread whose reviewer stops without a verdict", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL, checked: CHECKED }), "Reported."]),
	});
	const { id } = await ready(space);
	const mute = await model("Mute", ["Looks fine to me."]);
	await edit(space, ProjectKind, id, (now, _read, ctx) =>
		now.tune({ workflow: WORKFLOWS.yolo, reviewerModel: mute }, ctx),
	);
	await thread(space, { title: "Careful", brief: "Change it." });
	const [one] = await until(
		"a person's turn",
		() => threads(space),
		([now]) => now?.status === "needs",
	);
	assert.match(one!.report, /reviewer stopped without a verdict/);
	assert.deepEqual([one?.merged, one?.status], [false, "needs"]);
});

it("lets a thread override a direct project's workflow with YOLO", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL, checked: CHECKED }), "Reported."]),
	});
	const { id } = await ready(space);
	const kind = await model("Kind", [verdict({ pass: true }), "Passed it."]);
	await edit(space, ProjectKind, id, (now, _read, ctx) => now.tune({ reviewerModel: kind }, ctx));
	await thread(space, { title: "Go", brief: "Change it.", workflow: "yolo" });
	const [one] = await until(
		"the automatic merge",
		() => threads(space),
		([now]) => now?.merged === true && now.status === "resolved",
	);
	assert.deepEqual(one?.workflow, WORKFLOWS.yolo);
});

it("asks a person when a reviewer gives no verdict", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL, checked: CHECKED }), "Reported."]),
	});
	const { id } = await ready(space);
	const mute = await model("Mute", ["Looks fine to me."]);
	await edit(space, ProjectKind, id, (now, _read, ctx) => now.tune({ reviewerModel: mute }, ctx));
	// The project itself is direct: this one thread is asked for with a review.
	await thread(space, { title: "Careful", brief: "Change it.", workflow: "reviewed" });
	const [one] = await until(
		"a person's turn",
		() => threads(space),
		([now]) => now?.status === "needs",
	);
	assert.match(one!.report, /^Opened it\.\n\nThe reviewer stopped without a verdict:\nLooks fine to me\.$/);
	assert.equal(one!.stage, "");
});

it("refuses a UI pull request without visual proof, then accepts it with screenshots", async () => {
	const ui = files("src/web/project-settings.tsx", "src/web/project-settings.module.css");
	const without = { body: "Adds a settings dialog.\n\nChecked: npm test.", files: ui };
	const withShots = {
		body: "Adds a settings dialog.\n\n![before](./before.png)\n![after](./after.png)\n\nChecked: npm test.",
		files: ui,
	};
	const fake = await fakeGh([without, withShots]);
	await withOnlineGh(fake, async () => {
		const space = await make({
			repositories: ["acme/shop"],
			coordinatorModel: await model("Boss", ["Noted."]),
			threadModel: await model("Hand", [
				report({ summary: "Opened it.", pr: PULL, checked: CHECKED }),
				report({ summary: "Added screenshots.", pr: PULL, checked: CHECKED }),
				"Reported.",
			]),
		});
		await ready(space);
		const id = await thread(space, {
			title: "Settings dialog",
			brief: "Change the settings UI.",
			workflow: "pull-request",
		});
		const [done] = await until(
			"the thread accepted with screenshots",
			() => threads(space),
			([one]) => one?.id === id && one?.status === "done" && one?.pr === PULL,
		);
		assert.equal(done?.report, "Added screenshots.");
		assert.equal(await readFile(join(fake, "count"), "utf8"), "2");
		assert.ok(await kept("This pull request changes UI files"), "the first report was refused");
	});
});

it("accepts UI pull requests with a video and non-UI pull requests without media", async () => {
	const video = await fakeGh({
		body: "Adds a settings dialog.\n\n![demo](./clip.mp4)\n\nChecked: npm test.",
		files: files("src/web/App.tsx"),
	});
	await withOnlineGh(video, async () => {
		const space = await make({
			repositories: ["acme/shop"],
			coordinatorModel: await model("Boss", ["Noted."]),
			threadModel: await model("Hand", [
				report({ summary: "Added a video.", pr: PULL, checked: CHECKED }),
				"Reported.",
			]),
		});
		await ready(space);
		const id = await thread(space, { title: "Video UI", brief: "Change the UI.", workflow: "pull-request" });
		const [done] = await until(
			"the thread with a video",
			() => threads(space),
			([one]) => one?.id === id && one?.status === "done" && one?.pr === PULL,
		);
		assert.equal(done?.report, "Added a video.");
	});
	const backend = await fakeGh({
		body: "Changes the server.\n\nChecked: npm test.",
		files: files("src/server/github.ts", "README.md"),
	});
	await withOnlineGh(backend, async () => {
		const space = await make({
			repositories: ["acme/shop"],
			coordinatorModel: await model("Boss", ["Noted."]),
			threadModel: await model("Hand", [
				report({ summary: "Changed the server.", pr: PULL, checked: CHECKED }),
				"Reported.",
			]),
		});
		await ready(space);
		const id = await thread(space, { title: "Backend", brief: "Change the server.", workflow: "pull-request" });
		const [done] = await until(
			"the non-UI thread",
			() => threads(space),
			([one]) => one?.id === id && one?.status === "done" && one?.pr === PULL,
		);
		assert.equal(done?.report, "Changed the server.");
		assert.equal(await readFile(join(backend, "count"), "utf8"), "1");
	});
});

it("fails open for UI pull requests when GitHub is offline or the description is unreadable", async () => {
	const offline = await fakeGh({
		body: "No media.\n\nChecked: npm test.",
		files: files("src/web/App.tsx"),
	});
	const paths = process.env.PATH ?? "";
	process.env.PATH = offline + ":" + paths;
	try {
		const space = await make({
			repositories: ["acme/shop"],
			coordinatorModel: await model("Boss", ["Noted."]),
			threadModel: await model("Hand", [
				report({ summary: "Offline UI.", pr: PULL, checked: CHECKED }),
				"Reported.",
			]),
		});
		await ready(space);
		const id = await thread(space, { title: "Offline UI", brief: "Change the UI.", workflow: "pull-request" });
		const [done] = await until(
			"the offline UI thread",
			() => threads(space),
			([one]) => one?.id === id && one?.status === "done" && one?.pr === PULL,
		);
		assert.equal(done?.report, "Offline UI.");
	} finally {
		process.env.PATH = paths;
	}
	const broken = await fakeGh({}, { failDetails: true });
	await withOnlineGh(broken, async () => {
		const space = await make({
			repositories: ["acme/shop"],
			coordinatorModel: await model("Boss", ["Noted."]),
			threadModel: await model("Hand", [
				report({ summary: "Unreadable UI.", pr: PULL, checked: CHECKED }),
				"Reported.",
			]),
		});
		await ready(space);
		const id = await thread(space, { title: "Unreadable UI", brief: "Change the UI.", workflow: "pull-request" });
		const [done] = await until(
			"the UI thread with unreadable gh",
			() => threads(space),
			([one]) => one?.id === id && one?.status === "done" && one?.pr === PULL,
		);
		assert.equal(done?.report, "Unreadable UI.");
	});
});

it("refuses a reviewer pass when a UI pull request has no visual proof in its description", async () => {
	const ui = files("src/web/App.tsx");
	const withShots = {
		body: "Adds a button.\n\n![before](./before.png)\n\nChecked: npm test.",
		files: ui,
	};
	const noShots = { body: "Adds a button.\n\nChecked: npm test.", files: ui };
	const fake = await fakeGh([withShots, noShots, noShots]);
	await withOnlineGh(fake, async () => {
		const space = await make({
			repositories: ["acme/shop"],
			coordinatorModel: await model("Boss", ["Noted."]),
			threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL, checked: CHECKED }), "Reported."]),
		});
		const { id } = await ready(space);
		const reviewer = await model("Trying", [verdict({ pass: true }), verdict({ pass: true }), "Tried to pass."]);
		await edit(space, ProjectKind, id, (now, _read, ctx) =>
			now.tune({ workflow: WORKFLOWS.reviewed, reviewerModel: reviewer }, ctx),
		);
		await thread(space, { title: "Button", brief: "Add a button." });
		const [one] = await until(
			"a person's turn",
			() => threads(space),
			([now]) => now?.status === "needs",
		);
		assert.match(one!.report, /reviewer stopped without a verdict/);
		assert.deepEqual([one?.merged, one?.status], [false, "needs"]);
		assert.ok(await kept("That is a finding, not a pass"), "the pass was refused for missing visual proof");
	});
});

it("lets the coordinator merge only in a turn its person started, unless the project merges by itself", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL }), "Reported."]),
	});
	const { coordinator } = await ready(space);
	const id = await thread(space, { title: "Small", brief: "Change it.", workflow: "pull-request" });
	await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	await until(
		"the coordinator's word",
		() => answers(coordinator),
		(all) => all.length === 1,
	);
	const merge = () =>
		as(coordinator, (now: Any, ctx) => now.merge({ thread: id }, ctx) as Promise<{ ok: boolean; message: string }>);

	const refused = await merge();
	assert.equal(refused.ok, false, "a thread's report woke it, and no person asked");
	assert.match(refused.message, /Your person decides/);
	assert.equal((await threads(space))[0]?.merged, false);

	await as(coordinator, (now: Any, ctx) => now.heard({ person: true }, ctx));
	assert.equal((await merge()).ok, true);
	const [one] = await threads(space);
	assert.deepEqual([one?.merged, one?.status], [true, "resolved"]);
	assert.match((await merge()).message, /merged already/);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal((await answers(coordinator)).length, 1, "it is not told of what it did itself");
});

it("tells the coordinator what a reviewed thread noted before its review, and of a merge its person makes", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Ready to merge.", "Merged, I see."]),
		threadModel: await model("Hand", [
			callAnswer("codemode", {
				code: `await tools.rocket__project__remember({ title: "Tests need Postgres", body: "" }); return await tools.rocket__project__report(${JSON.stringify({ summary: "Opened it.", needsAnswer: false, pr: PULL, checked: CHECKED })});`,
			}),
			"Reported.",
		]),
	});
	const { id, coordinator } = await ready(space);
	const kind = await model("Kind", [verdict({ pass: true }), "Passed it."]);
	await edit(space, ProjectKind, id, (now, _read, ctx) => now.tune({ reviewerModel: kind }, ctx));
	const made = await thread(space, { title: "Careful", brief: "Change it.", workflow: "reviewed" });
	await until(
		"told of the review",
		() => answers(coordinator),
		(all) => all.length === 1,
	);
	assert.ok(await kept("Noted for the project: Tests need Postgres"), "noted before the review began");

	await edit(space, ThreadKind, made, (now, _read, ctx) => now.merge({}, ctx));
	await until(
		"told of the merge",
		() => answers(coordinator),
		(all) => all.length === 2,
	);
	assert.ok(await kept(`was merged by your person: ${PULL}`));
	const [one] = await threads(space);
	assert.deepEqual([one?.merged, one?.status], [true, "resolved"]);
	assert.deepEqual((await project(space)).suggestions, []);
});

it("remembers: its person's notes and its agents', told to every session, and kept from agents when switched off", async () => {
	const space = await make({
		coordinatorModel: await model("Boss", [
			callAnswer("codemode", {
				code: 'return await tools.rocket__project__remember({ title: "Deploys are on Fridays", body: "Never on Monday." });',
			}),
			"Kept.",
			"Noted.",
		]),
		threadModel: await model("Hand", [
			callAnswer("codemode", {
				code: 'const kept = await tools.rocket__project__remember({ title: "Tests need Postgres", body: "" }); return kept;',
			}),
			"Learned something.",
		]),
	});
	const { id, coordinator } = await ready(space);
	const change = (fn: (now: Any, ctx: Any) => Promise<unknown>) =>
		edit(space, ProjectKind, id, (now, _read, ctx) => fn(now, ctx));
	await change((now, ctx) => now.remember({ title: " Use pnpm ", body: "Not npm." }, ctx));
	await change((now, ctx) => now.say({ text: "Remember that we deploy on Fridays." }, ctx));
	const { notes } = await until(
		"two notes",
		() => project(space),
		(now) => now.notes.length === 2,
	);
	assert.deepEqual(
		notes.map(({ title, body, by, from }) => [title, body, by, from]),
		[
			["Use pnpm", "Not npm.", "person", ""],
			["Deploys are on Fridays", "Never on Monday.", "coordinator", ""],
		],
	);

	const made = await thread(space, { title: "Look", brief: "Look." });
	const learned = await until(
		"a third",
		() => project(space),
		(now) => now.notes.length === 3,
	);
	assert.deepEqual([learned.notes[2]?.by, learned.notes[2]?.from], ["thread", made]);
	const [one] = await until(
		"a done thread",
		() => threads(space),
		([now]) => now?.status === "done",
	);

	// A person's note is a person's to drop; an agent's own is not.
	const forget = (note: string) =>
		as(coordinator, (now: Any, ctx) => now.forget({ note }, ctx) as Promise<{ ok: boolean; message: string }>);
	assert.match((await forget(notes[0]!.id)).message, /Your person wrote/);
	assert.equal((await forget(notes[1]!.id)).ok, true);

	// Rewritten in place, and every agent kept out once their notes are switched off.
	await change((now, ctx) => now.remember({ id: notes[0]!.id, title: "Use pnpm 12", body: "" }, ctx));
	await change((now, ctx) => now.tune({ autoMemory: false }, ctx));
	const no = await as(
		one!.session,
		(now: Any, ctx) => now.remember({ title: "x", body: "" }, ctx) as Promise<{ ok: boolean }>,
	);
	assert.equal(no.ok, false);
	assert.equal((await forget(made)).ok, false);
	await change((now, ctx) => now.forget({ id: learned.notes[2]!.id }, ctx));
	const left = await project(space);
	assert.deepEqual(
		left.notes.map((note) => [note.id, note.title, note.by]),
		[[notes[0]!.id, "Use pnpm 12", "person"]],
	);
	await assert.rejects(() => change((now, ctx) => now.remember({ id: "gone", title: "x", body: "" }, ctx)), /gone/);
});

it("puts the coordinator on another model, and keeps an unsound workflow sound", async () => {
	const space = await make({ coordinatorModel: await model("First", ["From the first."]) });
	const { id, coordinator } = await ready(space);
	const change = (fn: (now: Any, ctx: Any) => Promise<unknown>) =>
		edit(space, ProjectKind, id, (now, _read, ctx) => fn(now, ctx));
	await change((now, ctx) => now.say({ text: "Hello" }, ctx));
	await until(
		"the first model",
		() => answers(coordinator),
		(all) => all.at(-1)?.text === "From the first.",
	);
	// Scripts answer by how many answers there were: the second model's second is its first here.
	const second = await model("Second", ["", "From the second."]);
	await change((now, ctx) => now.tune({ coordinatorModel: second }, ctx));
	assert.deepEqual((await project(space)).coordinatorModel, second);
	await change((now, ctx) => now.say({ text: "And now?" }, ctx));
	await until(
		"the second model",
		() => answers(coordinator),
		(all) => all.at(-1)?.text === "From the second.",
	);

	await change((now, ctx) =>
		now.tune({ workflow: { pullRequest: false, review: true, proof: true, merge: "auto" } }, ctx),
	);
	assert.deepEqual((await project(space)).workflow, { pullRequest: false, review: false, proof: true, merge: "ask" });
});

it("words a report, what is offered, and a project's lines", () => {
	const thread = {
		id: "t1",
		title: "Fix login",
		type: "work" as const,
		status: "done" as const,
		report: "Done.",
		changes: { files: 1, added: 2, removed: 0 },
		pr: "",
	};
	assert.equal(changesText({ files: 3, added: 20, removed: 4 }), "3 files, +20 −4");
	assert.equal(changesText({ files: 0, added: 0, removed: 0 }), "");
	assert.deepEqual(countChanges("2\t1\ta.ts\n-\t-\tlogo.png\n\nnoise"), { files: 2, added: 2, removed: 1 });
	assert.match(reportText(thread), /"Fix login" \(t1\) is done\.\nChanged 1 file, \+2 −0\. The changes are only in/);
	assert.match(reportText({ ...thread, status: "needs", report: "" }), /needs something[\s\S]*said nothing/);
	assert.deepEqual(suggestionsFor({ ...thread, status: "needs" }), []);
	assert.deepEqual(suggestionsFor({ ...thread, changes: { files: 0, added: 0, removed: 0 } }), []);
	assert.equal(suggestionsFor({ ...thread, type: "research" })[0]?.label, "Act on it");
	const old = [
		{ id: "a", label: "A", prompt: "a", thread: "t1", title: "" },
		{ id: "b", label: "B", prompt: "b", thread: "t2", title: "" },
	] satisfies Suggestion[];
	assert.deepEqual(
		mergeSuggestions([old[0]!], old, 4).map((one) => one.id),
		["a", "b"],
	);
	assert.equal(mergeSuggestions(suggestionsFor(thread), old, 4).length, 4);
	assert.match(
		reportText({ ...thread, pr: PULL, merged: true, learned: ["Use pnpm"] }),
		/Pull request \(merged\): .*\n.*\nNoted for the project: Use pnpm\n/,
	);
	assert.deepEqual(suggestionsFor({ ...thread, pr: PULL, merged: true }), []);
	assert.deepEqual(
		[presetOf(WORKFLOWS.reviewed), presetOf({ ...WORKFLOWS.reviewed, merge: "auto" }), presetOf(WORKFLOWS.yolo)],
		["reviewed", "yolo", "yolo"],
	);
	assert.equal(presetOf({ ...WORKFLOWS["pull-request"], merge: "auto" }), undefined);
	assert.equal(presetOf({ ...WORKFLOWS.direct, proof: true }), undefined);
	const notes = ["a", "b", "c"].map((name) => ({
		id: name,
		title: `Note ${name}`,
		body: "",
		by: "person" as const,
		from: "",
		at: 0,
	}));
	assert.equal(memoryIndex(notes), "- Note c (c)\n- Note b (b)\n- Note a (a)");
	assert.equal(memoryIndex(notes, 24), "- Note c (c)\n- and 2 older");
	assert.equal(fromPerson('<sender kind="person" person="p" name="A"/>hi'), true);
	assert.equal(fromPerson('<sender kind="plugin" name="Thread"/>hi'), false);
	assert.deepEqual(
		threadGroups([
			{ status: "stopped" as const, updatedAt: 1 },
			{ status: "needs" as const, updatedAt: 2 },
			{ status: "done" as const, updatedAt: 3 },
		]).map((group) => [group.name, group.threads.length]),
		[
			["needs", 1],
			["done", 2],
		],
	);
	assert.equal(threadLine({ status: "working", doing: "", report: "old" }), "Starting…");
	assert.equal(
		threadLine({ status: "working", doing: "Reading", report: "", stage: "reviewing", round: 2 }),
		"In review · round 2",
	);
	assert.equal(threadLine({ status: "done", doing: "", report: "\n**Fixed** it.\nMore." }), "Fixed it.");
	assert.equal(projectLine([{ status: "working" }, { status: "needs" }], 0), "1 working · 1 needs you");
	assert.equal(projectLine([], 0, 3 * 3_600_000), "Active 3h ago");
});

it("passes extra repositories to a multi-repo thread", async () => {
	const space = await make({
		repositories: ["acme/shop", "acme/shared"],
		coordinatorModel: await model("Boss", ["Got it."]),
		threadModel: await model("Hand", ["Done across both."]),
	});
	const { coordinator } = await ready(space);
	const started = await as(
		coordinator,
		(now: Any, ctx) =>
			now.start(
				{
					title: "Update shared type",
					brief: "Update the type in shared and shop.",
					repositories: ["acme/shared", "acme/shop"],
				},
				ctx,
			) as Promise<{ ok: boolean; thread: string }>,
	);
	assert.equal(started.ok, true);
	await until(
		"multi-repo thread done",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	assert.ok(await kept("Primary repository: acme/shop"));
	assert.ok(await kept("Additional repositories to clone alongside it: acme/shared"));
});

it("messages another project only when both connections switches are on", async () => {
	const alpha = await make({
		repositories: ["acme/alpha"],
		coordinatorModel: await model("BossA", ["OK."]),
	});
	const beta = await make({
		repositories: ["acme/beta"],
		coordinatorModel: await model("BossB", ["Heard from alpha."]),
	});
	const a = await ready(alpha);
	const b = await ready(beta);

	const list = (await as(a.coordinator, (now: Any, ctx) => now.projects({}, ctx))) as {
		id: string;
		canReceive: boolean;
	}[];
	assert.equal(list.find((one) => one.id === beta)?.canReceive, false, "projects default to not accepting messages");

	// Refused while sender's canSend is off.
	const r1 = (await as(a.coordinator, (now: Any, ctx) =>
		now.messageProject({ project: beta, text: "Ping" }, ctx),
	)) as { ok: boolean; message: string };
	assert.equal(r1.ok, false);
	assert.match(r1.message, /not allowed to message/);

	// Turn sender on, receiver still off.
	await edit(alpha, ProjectKind, a.id, (now, _read, ctx) => now.connect({ canSend: true, canReceive: false }, ctx));
	const r2 = (await as(a.coordinator, (now: Any, ctx) =>
		now.messageProject({ project: beta, text: "Ping" }, ctx),
	)) as { ok: boolean; message: string };
	assert.equal(r2.ok, false);
	assert.match(r2.message, /does not accept messages/);

	// Turn receiver on: message goes through and wakes beta's coordinator.
	await edit(beta, ProjectKind, b.id, (now, _read, ctx) => now.connect({ canSend: false, canReceive: true }, ctx));
	const r3 = (await as(a.coordinator, (now: Any, ctx) =>
		now.messageProject({ project: beta, text: "Please bump the shared SDK." }, ctx),
	)) as { ok: boolean; message: string };
	assert.equal(r3.ok, true);
	await until(
		"beta coordinator answered",
		() => answers(b.coordinator),
		(all) => all.length === 1,
	);
	assert.ok(await kept("Please bump the shared SDK."));
});

it("schedules, lists, runs, and removes project schedules", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Scheduled."]),
		threadModel: await model("Hand", ["Checked deps."]),
	});
	const { id, coordinator } = await ready(space);

	const created = (await as(coordinator, (now: Any, ctx) =>
		now.schedule(
			{
				title: "Weekly dep check",
				brief: "Check outdated dependencies.",
				type: "research",
				every: "day",
				at: "09:00",
				zone: "UTC",
			},
			ctx,
		),
	)) as { ok: boolean; id: string };
	assert.equal(created.ok, true);
	assert.ok(created.id.length > 0);

	const list = (await as(coordinator, (now: Any, ctx) => now.schedules({}, ctx))) as {
		id: string;
		title: string;
		runs: number;
	}[];
	assert.equal(list.length, 1);
	assert.equal(list[0]?.title, "Weekly dep check");

	// Run the schedule now and confirm it starts a thread and increments runs.
	const ran = (await edit(space, ProjectKind, id, (now, _read, ctx) => now.runSchedule({ id: created.id }, ctx))) as {
		thread: string;
	};
	assert.ok(ran.thread.length > 0);
	await until(
		"scheduled thread done",
		() => threads(space),
		([one]) => one?.id === ran.thread && one.status === "done",
	);

	const afterRun = (await as(coordinator, (now: Any, ctx) => now.schedules({}, ctx))) as {
		id: string;
		runs: number;
		lastThread: string;
	}[];
	assert.equal(afterRun[0]?.runs, 1);
	assert.equal(afterRun[0]?.lastThread, ran.thread);

	const removed = (await as(coordinator, (now: Any, ctx) => now.unschedule({ id: created.id }, ctx))) as {
		ok: boolean;
	};
	assert.equal(removed.ok, true);
	assert.equal(((await as(coordinator, (now: Any, ctx) => now.schedules({}, ctx))) as unknown[]).length, 0);
});

it("removes a merged thread's scratch folder and keeps its report", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL }), "Reported."]),
	});
	await ready(space);
	const id = await thread(space, { title: "Ship it", brief: "Open a pull request.", workflow: "pull-request" });
	const [done] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done" && one.pr === PULL,
	);
	assert.ok(done !== undefined);
	const location = await h.sessionLocation(done.session);
	assert.ok(location !== null, "the thread works in a scratch folder");
	await mkdir(join(location.folder, "repo"), { recursive: true });
	await writeFile(join(location.folder, "repo", "change.txt"), "changed\n");
	assert.equal(await exists(join(location.folder, "repo", "change.txt")), true);

	await edit(space, ThreadKind, id, (now, _read, ctx) => now.merge({}, ctx));
	const [merged] = await until(
		"a merged thread",
		() => threads(space),
		([one]) => one?.merged === true && one?.status === "resolved",
	);
	assert.equal(merged?.report, "Opened it.", "its report stays");
	assert.equal(merged?.pr, PULL, "its pull request stays");
	assert.equal(await exists(location.folder), false, "the scratch folder is removed");
});

it("leaves a user-chosen folder alone when a thread is put away", async () => {
	const space = await make({
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", ["Done."]),
	});
	await ready(space);
	const id = await thread(space, { title: "Read it", brief: "Look into it.", type: "research" });
	const [done] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	const folder = join(work, `folder-${Date.now()}`);
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "mine.txt"), "keep\n");
	await h.moveSession(done!.session, folder);
	const moved = await h.sessionLocation(done!.session);
	assert.equal(moved !== null && (await exists(moved.folder)), true, "the folder is a folder-location session");
	assert.equal(moved?.folder, folder);

	await edit(space, ThreadKind, id, (now, _read, ctx) => now.resolve({}, ctx));
	await until(
		"a resolved thread",
		() => threads(space),
		([one]) => one?.status === "resolved",
	);
	assert.equal(await exists(join(folder, "mine.txt")), true, "a user-chosen folder is untouched");
});

it("keeps a working or unmerged thread's scratch folder", async () => {
	const waiting = callAnswer("codemode", {
		code: "await new Promise((resolve) => setTimeout(resolve, 1500)); return 'Waited.';",
	});
	const space = await make({
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [waiting, "Finished."]),
	});
	await ready(space);
	const id = await thread(space, { title: "Look", brief: "Look into it.", type: "research" });
	const [working] = await until(
		"a working thread",
		() => threads(space),
		([one]) => one?.id === id && one?.status === "working" && one?.session !== "",
	);
	const location = await h.sessionLocation(working!.session);
	assert.ok(location !== null);
	assert.equal(await exists(location.folder), true, "a working thread keeps its scratch folder");

	await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.id === id && one?.status === "done",
	);
	assert.equal(await exists(location.folder), true, "an unmerged thread keeps its scratch folder");
});

it("removes only a finished thread's scratch folder, not another session's", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL }), "Reported."]),
	});
	await ready(space);
	const other = await h.sessionAt();
	const otherLocation = await h.sessionLocation(other);
	assert.ok(otherLocation !== null, "the other session works in a scratch folder");
	const id = await thread(space, { title: "Ship it", brief: "Open a pull request.", workflow: "pull-request" });
	const [done] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done" && one.pr === PULL,
	);
	const location = await h.sessionLocation(done!.session);
	assert.ok(location !== null);
	assert.notEqual(location.folder, otherLocation.folder);

	await edit(space, ThreadKind, id, (now, _read, ctx) => now.merge({}, ctx));
	await until(
		"a merged thread",
		() => threads(space),
		([one]) => one?.merged === true && one?.status === "resolved",
	);
	assert.equal(await exists(location.folder), false, "its own scratch folder is removed");
	assert.equal(await exists(otherLocation.folder), true, "another session's scratch folder is untouched");
});

it("does not let a failed scratch removal break a merge", async () => {
	const space = await make({
		repositories: ["acme/shop"],
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", [report({ summary: "Opened it.", pr: PULL }), "Reported."]),
	});
	await ready(space);
	const id = await thread(space, { title: "Ship it", brief: "Open a pull request.", workflow: "pull-request" });
	const [done] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done" && one.pr === PULL,
	);
	const location = await h.sessionLocation(done!.session);
	assert.ok(location !== null);
	const root = dirname(location.folder);
	const mode = (await stat(root)).mode & 0o777;
	await chmod(root, 0o500);
	try {
		await edit(space, ThreadKind, id, (now, _read, ctx) => now.merge({}, ctx));
	} finally {
		await chmod(root, mode);
	}
	const [merged] = await until(
		"a merged thread",
		() => threads(space),
		([one]) => one?.merged === true && one?.status === "resolved",
	);
	assert.deepEqual([merged?.merged, merged?.status], [true, "resolved"]);
	assert.equal(await exists(location.folder), true, "the folder stays when its removal fails");
});

it("makes the scratch folder again when a put-away thread is picked up", async () => {
	const space = await make({
		coordinatorModel: await model("Boss", ["Noted."]),
		threadModel: await model("Hand", ["First.", "Second."]),
	});
	await ready(space);
	const id = await thread(space, { title: "Look", brief: "Look into it.", type: "research" });
	const [done] = await until(
		"a done thread",
		() => threads(space),
		([one]) => one?.status === "done",
	);
	const location = await h.sessionLocation(done!.session);
	assert.ok(location !== null);
	assert.equal(await exists(location.folder), true);

	await edit(space, ThreadKind, id, (now, _read, ctx) => now.resolve({}, ctx));
	await until(
		"a resolved thread",
		() => threads(space),
		([one]) => one?.status === "resolved",
	);
	assert.equal(await exists(location.folder), false, "put away, its scratch folder is removed");

	await edit(space, ThreadKind, id, (now, _read, ctx) => now.reply({ text: "Again." }, ctx));
	assert.equal(await exists(location.folder), true, "picked up again, its scratch folder is back");
	const [again] = await until(
		"done again",
		() => threads(space),
		([one]) => one?.status === "done" && one?.report === "Second.",
	);
	assert.equal(again?.report, "Second.");
});
