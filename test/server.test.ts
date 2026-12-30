// Server integration tests on a real Pi Roam test server (ROCKET_OFFLINE=1): the HTTP and MCP API for projects and
// their threads, stats counted from threads, API keys, Pushover (set up, tested, and told when a thread needs its
// person), and what a real session's model step spends on its thread.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	ThingsList,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { RocketAdmin } from "../src/contract.ts";
import {
	type ProjectFields,
	type ProjectInput,
	ProjectKind,
	type ProjectReach,
	ProjectSpace,
	type ThreadFields,
	type ThreadHow,
	ThreadKind,
} from "../src/project-contract.ts";
import { cleanFixtures, type FixtureDirs, prepareFixtures, ROOT, RocketHarness } from "./harness.ts";

/** Runs the diff renderer subprocess directly (server tests cannot call `drawDiff`, which needs facet evaluation). */
function drawPatch(patch: string): Promise<{ readonly name: string; readonly html: string }[]> {
	return new Promise((resolve, reject) => {
		const child = execFile(
			process.execPath,
			[join(ROOT, "scripts", "draw-diff.mjs")],
			{ maxBuffer: 256 * 1024 * 1024 },
			(error, stdout) => (error === null ? resolve(JSON.parse(stdout)) : reject(error)),
		);
		child.stdin?.end(patch);
	});
}

process.env.ROCKET_OFFLINE = "1";

let fixtures: FixtureDirs;
let h: RocketHarness;

before(async () => {
	fixtures = await prepareFixtures();
});
after(() => cleanFixtures(fixtures));

beforeEach(async () => {
	h = await RocketHarness.open(fixtures);
});
afterEach(() => h?.close());

/** A model whose answers follow `script`. */
async function model(name: string, script: readonly string[]) {
	const provider = await testModelProvider(h.server, { workspace: h.pi, by: h.owner, name, script }, context);
	return { provider, model: ids.model("faux-1"), thinking: "off" } as const;
}

/** A model's answer that reports, for a thread's script. */
const report = (args: object) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__report(${JSON.stringify({ needsAnswer: false, pr: "", ...args })});`,
	});

/** A project with a coordinator that says it is ready, and the threads' model given. */
async function project(name: string, input: ProjectInput = {}): Promise<WorkspaceId> {
	return h.asServer(async (ctx) => {
		const made = await makeWorkspace(
			await ctx.get(Things, {}),
			ProjectSpace,
			{
				workspace: h.pi,
				name,
				input: { coordinatorModel: await model("Boss", ["Ready."]), ...input },
				by: { kind: "person", person: h.owner.person },
			},
			ctx,
		);
		return made.workspace;
	});
}

/** A thread made as its person would. */
async function thread(space: WorkspaceId, title: string, brief = "Do it."): Promise<string> {
	return h.asServer(async (ctx) => {
		const made = await makeThing(
			await ctx.get(Things, {}),
			ThreadKind,
			{ workspace: space, name: title, input: { title, brief }, by: { kind: "person", person: h.owner.person } },
			ctx,
		);
		return made.thing as string;
	});
}

const PROJECT_KEYS = ["coordinator", "problem", "schedules", "activityAt"] as const;
const THREAD_KEYS = [
	"title",
	"status",
	"session",
	"report",
	"tokens",
	"micros",
	"stage",
	"round",
	"merged",
	"proof",
	"pr",
	"repository",
	"startedAt",
	"updatedAt",
	"doing",
] as const;

/** A project's and a thread's fields as the server holds them. */
async function heldOf<K extends typeof ProjectKind | typeof ThreadKind>(
	space: WorkspaceId,
	Kind: K,
	thing: string,
	keys: readonly string[],
) {
	return h.asServer(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: space, kind: Kind.name, from: "" });
		const listed = await list.list.watch(ctx);
		const id = thing === "" ? (listed.value.rows[0]?.thing as string | undefined) : thing;
		await listed.stop();
		list.release();
		if (id === undefined) throw new Error(`no ${Kind.name} in ${space}`);
		const ref = await ctx.get(Kind.contract as typeof ThreadKind.contract, { workspace: space, thing: id as never });
		try {
			const read = withTicks(ref, "read") as unknown as Record<string, { readonly value: unknown }>;
			return Object.fromEntries(keys.map((key) => [key, read[key]!.value]));
		} finally {
			ref.release();
		}
	});
}
const projectOf = (space: WorkspaceId) =>
	heldOf(space, ProjectKind, "", PROJECT_KEYS) as Promise<
		Pick<ProjectFields & ProjectReach, (typeof PROJECT_KEYS)[number]>
	>;
const threadOf = (space: WorkspaceId, id: string) =>
	heldOf(space, ThreadKind, id, THREAD_KEYS) as Promise<Pick<ThreadFields & ThreadHow, (typeof THREAD_KEYS)[number]>>;

async function until<T>(what: string, read: () => Promise<T>, ok: (now: T) => boolean): Promise<T> {
	for (let tries = 0; tries < 300; tries++) {
		const now = await read();
		if (ok(now)) return now;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`never got there: ${what}: ${JSON.stringify(await read())}`);
}

it("serves projects, their threads and stats over HTTP and MCP to an API key", async () => {
	const shop = await project("Shop", {
		repositories: ["acme/shop"],
		threadModel: await model("Hand", [report({ summary: "Added the health check." }), "Reported."]),
	});
	const docs = await project("Docs", { repositories: ["acme/docs"] });

	const keyOf = (scope: string) =>
		h.admin(h.owner, (remote, ctx) => remote.createKey({ name: scope, scope, workspace: h.pi }, ctx)) as Promise<{
			key: { id: string; hint: string };
			token: string;
		}>;
	const reader = await keyOf("read");
	const writer = await keyOf("write");
	assert.ok(!reader.key.hint.includes(reader.token.slice(-20)));
	const call = async (path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
		const answered = await fetch(`http://127.0.0.1:${h.server.port}/x/rocket/v1${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
				"content-type": "application/json",
				...headers,
			},
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
		});
		// biome-ignore lint/suspicious/noExplicitAny: HTTP response JSON inspected loosely in tests
		return { status: answered.status, json: (await answered.json()) as any };
	};

	// A key, and only a key, from this site's own pages.
	assert.equal((await call("/projects")).status, 401);
	assert.equal((await call("/projects", `${reader.token}x`)).status, 401);
	assert.equal((await call("/projects", h.server.token(h.owner))).status, 401);
	assert.equal((await call("/projects", reader.token, undefined, { "sec-fetch-site": "cross-site" })).status, 403);

	const listed = await call("/projects", reader.token);
	assert.equal(listed.status, 200, JSON.stringify(listed.json));
	assert.deepEqual(listed.json.data.map((one: { name: string }) => one.name).sort(), ["Docs", "Shop"]);
	assert.deepEqual(listed.json.data.find((one: { name: string }) => one.name === "Shop").repositories, ["acme/shop"]);
	// Tasks are gone: their work is a project's thread now.
	assert.equal((await call("/tasks", reader.token)).status, 404);
	assert.equal((await call("/nope", reader.token)).status, 404);

	// Threads start in a project, and read back.
	assert.equal(
		(await call(`/projects/${shop}/threads`, reader.token, { title: "Nope", brief: "Not yours." })).status,
		403,
	);
	// A thread needs a brief; its title is the brief's first line when left out.
	assert.equal((await call(`/projects/${shop}/threads`, writer.token, { title: "x", brief: "" })).status, 400);
	const started = await call(`/projects/${shop}/threads`, writer.token, {
		title: "Health check",
		brief: "Add a /health endpoint.",
	});
	assert.equal(started.status, 201, JSON.stringify(started.json));
	assert.deepEqual(
		[started.json.data.title, started.json.data.status, started.json.data.repository],
		["Health check", "working", "acme/shop"],
	);
	const threads = await call(`/projects/${shop}/threads`, reader.token);
	assert.deepEqual(
		threads.json.data.map((one: { id: string; title: string }) => [one.id, one.title]),
		[[started.json.data.id, "Health check"]],
	);
	assert.deepEqual((await call(`/projects/${docs}/threads`, reader.token)).json.data, []);
	const nowhere = await call(`/projects/${uuidv7()}/threads`, reader.token);
	assert.equal(nowhere.status, 404, JSON.stringify(nowhere.json));

	// Write to a coordinator.
	assert.equal((await call(`/projects/${shop}/message`, reader.token, { text: "Hi." })).status, 403);
	assert.equal((await call(`/projects/${shop}/message`, writer.token, { text: "  " })).status, 400);
	const told = await call(`/projects/${shop}/message`, writer.token, { text: "How is it going?" });
	assert.deepEqual([told.status, told.json.data.ok, told.json.data.space], [200, true, shop]);

	// Make a project.
	assert.equal((await call("/projects", reader.token, { name: "API Shop" })).status, 403);
	assert.equal((await call("/projects", writer.token, { name: "" })).status, 400);
	const made = await call("/projects", writer.token, {
		name: "API Shop",
		repository: "https://github.com/acme/api.git",
		instructions: "Keep it small.",
	});
	assert.equal(made.status, 201);
	assert.deepEqual([made.json.data.name, made.json.data.repositories], ["API Shop", ["acme/api"]]);
	assert.equal((await call("/projects", reader.token)).json.data.length, 3);

	// Stats count every project's threads.
	const done = await until(
		"the thread's report",
		() => threadOf(shop, started.json.data.id),
		(one) => one.status === "done",
	);
	assert.equal(done.report, "Added the health check.");
	const stats = await call("/stats", reader.token);
	assert.equal(stats.status, 200);
	assert.equal(stats.json.data.threads, 1);
	assert.equal(stats.json.data.ready, 1);
	assert.deepEqual(
		(({ repository, threads: count, merged }: { repository: string; threads: number; merged: number }) => ({
			repository,
			threads: count,
			merged,
		}))(stats.json.data.repositories[0]),
		{ repository: "acme/shop", threads: 1, merged: 0 },
	);

	// A thread of its own: no project named, so the quick project is made once and reused; one named goes there.
	assert.equal((await call("/threads", reader.token, { brief: "x" })).status, 403);
	assert.equal((await call("/threads", writer.token, { brief: " " })).status, 400);
	const own = await call("/threads", writer.token, {
		brief: "Tidy the README.\nSay what changed.",
		repository: "https://github.com/acme/tidy.git",
	});
	assert.equal(own.status, 201, JSON.stringify(own.json));
	assert.deepEqual(
		[own.json.data.title, own.json.data.repository, own.json.data.projectName, own.json.data.status],
		["Tidy the README.", "acme/tidy", "Quick tasks", "working"],
	);
	const again = await call("/threads", writer.token, { brief: "Second one.", project: shop });
	assert.deepEqual([again.json.data.project, again.json.data.projectName], [shop, "Shop"]);
	assert.equal(
		(await call("/projects", reader.token)).json.data.filter((one: { name: string }) => one.name === "Quick tasks")
			.length,
		1,
	);
	const every = (await call("/threads", reader.token)).json.data.map((one: { title: string; projectName: string }) => [
		one.title,
		one.projectName,
	]);
	assert.deepEqual(every, [
		["Second one.", "Shop"],
		["Tidy the README.", "Quick tasks"],
		["Health check", "Shop"],
	]);

	// MCP over streamable HTTP.
	const mcp = async (token: string | undefined, method: string, params?: unknown, id: number | null = 1) =>
		call("/mcp", token, { jsonrpc: "2.0", ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });
	assert.equal((await mcp(undefined, "initialize")).status, 401);
	const hello = await mcp(reader.token, "initialize", { protocolVersion: "2025-03-26", capabilities: {} });
	assert.ok(hello.json.result !== undefined, JSON.stringify(hello.json));
	assert.deepEqual(
		[hello.status, hello.json.result.protocolVersion, hello.json.result.serverInfo.name],
		[200, "2025-03-26", "rocket"],
	);
	assert.equal((await mcp(reader.token, "notifications/initialized", undefined, null)).status, 202);
	assert.equal((await mcp(reader.token, "nope")).json.error.code, -32601);
	const tools = (await mcp(reader.token, "tools/list")).json.result.tools.map((tool: { name: string }) => tool.name);
	assert.deepEqual(tools, [
		"get_stats",
		"list_projects",
		"create_project",
		"message_project",
		"list_project_threads",
		"start_project_thread",
		"start_thread",
		"list_threads",
	]);
	const tool = async (token: string, name: string, args: unknown = {}) => {
		const said = (await mcp(token, "tools/call", { name, arguments: args })).json.result;
		return { failed: said.isError as boolean, text: said.content[0].text as string };
	};
	// The quick project is a project like any other.
	assert.equal(JSON.parse((await tool(reader.token, "list_projects")).text).length, 4);
	assert.equal((await tool(reader.token, "start_project_thread", { id: shop, title: "x", brief: "y" })).failed, true);
	assert.match((await tool(writer.token, "start_project_thread", {})).text, /Missing: id, title, brief/);
	const begun = await tool(writer.token, "start_project_thread", {
		id: shop,
		title: "From MCP",
		brief: "Do the thing.",
	});
	assert.equal(begun.failed, false, begun.text);
	assert.equal(JSON.parse(begun.text).title, "From MCP");
	const counted = await tool(reader.token, "get_stats");
	assert.equal(JSON.parse(counted.text).threads, 4);
	assert.equal((await tool(writer.token, "list_project_threads", { id: "nope" })).failed, true);
	// Without a project, MCP's thread goes to the quick project too; every thread lists with its project.
	assert.match((await tool(writer.token, "start_thread", {})).text, /Missing: brief/);
	const viaMcp = await tool(writer.token, "start_thread", { brief: "Via MCP." });
	assert.equal(viaMcp.failed, false, viaMcp.text);
	assert.deepEqual([JSON.parse(viaMcp.text).title, JSON.parse(viaMcp.text).projectName], ["Via MCP.", "Quick tasks"]);
	assert.equal(JSON.parse((await tool(reader.token, "list_threads")).text).length, 5);
	assert.equal((await mcp(writer.token, "tools/call", { name: "nope" })).json.error.code, -32602);

	await h.admin(h.owner, (remote, ctx) => remote.removeKey({ id: writer.key.id }, ctx));
	assert.equal((await call("/projects", writer.token)).status, 401);
});

it("tells the owner's phone through Pushover when a thread needs them, and never gives the keys back", async () => {
	const got: URLSearchParams[] = [];
	const pushover = createServer((request, answer) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			const sent = new URLSearchParams(body);
			got.push(sent);
			const ok = sent.get("token") === "app-token";
			answer.writeHead(ok ? 200 : 400, { "content-type": "application/json" });
			answer.end(JSON.stringify(ok ? { status: 1 } : { status: 0, errors: ["application token is invalid"] }));
		});
	});
	await new Promise<void>((resolve) => pushover.listen(0, "127.0.0.1", resolve));
	process.env.ROCKET_PUSHOVER_URL = `http://127.0.0.1:${(pushover.address() as { port: number }).port}`;
	try {
		const arrived = async (count: number) => {
			for (let tries = 0; tries < 200 && got.length < count; tries++)
				await new Promise((resolve) => setTimeout(resolve, 30));
			assert.equal(got.length, count, got.map((sent) => sent.get("title")).join(" | "));
			return got[count - 1]!;
		};
		const set = (token: string) =>
			h.admin(h.owner, (remote, ctx) =>
				remote.setPushover({ user: "user-key", token, origin: "https://pi.example/" }, ctx),
			);
		const test = () =>
			h.admin(h.owner, (remote, ctx) => remote.testPushover({}, ctx)) as Promise<{ ok: boolean; message: string }>;
		assert.match((await test()).message, /not set up/);

		await set("wrong");
		assert.match((await test()).message, /application token is invalid/);
		await set("app-token");
		assert.deepEqual(await test(), { ok: true, message: "Sent." });
		assert.equal((await arrived(2)).get("user"), "user-key");
		assert.equal(got[1]!.get("url"), "https://pi.example/?app=rocket.app");
		const seen = await h.admin(h.owner, async (remote, ctx) => {
			const watched = await remote.pushover.watch(ctx);
			const now = watched.value;
			await watched.stop();
			return now;
		});
		assert.equal(seen, true);

		// A thread that asks its person something calls for them.
		const space = await project("Shop", {
			threadModel: await model("Hand", [
				report({ summary: "Which payment provider should I use?", needsAnswer: true }),
				"Asked.",
			]),
		});
		const id = await thread(space, "Retry webhooks", "Make a retried webhook never charge twice.");
		const sent = await arrived(3);
		assert.equal(sent.get("title"), "Needs you: Retry webhooks");
		assert.equal(sent.get("message"), "Which payment provider should I use?");
		assert.equal((await threadOf(space, id)).status, "needs");

		// One that merely finishes does not.
		await until(
			"the coordinator told",
			() => projectOf(space),
			(one) => one.activityAt > 0,
		);
		await h.admin(h.owner, (remote, ctx) => remote.removePushover({}, ctx));
		assert.match((await test()).message, /not set up/);
		const { coordinator } = await projectOf(space);
		await assert.rejects(h.admin(h.agent(coordinator), (remote, ctx) => remote.testPushover({}, ctx)));
		await assert.rejects(
			h.admin(h.agent(coordinator), (remote, ctx) =>
				remote.createKey({ name: "x", scope: "write", workspace: h.pi }, ctx),
			),
		);
	} finally {
		delete process.env.ROCKET_PUSHOVER_URL;
		pushover.close();
	}
});

it("hears from a real session's model step what it used, and counts it on its thread", async () => {
	const space = await project("Shop", {
		repositories: ["acme/shop"],
		threadModel: await model("Hand", [report({ summary: "Counted the tests.", checked: [] }), "Reported."]),
	});
	const id = await thread(space, "Count the tests", "Count the tests.");
	const used = await until(
		"a step's usage on the thread",
		() => threadOf(space, id),
		(one) => one.status === "done" && one.tokens > 0,
	);
	assert.equal(used.report, "Counted the tests.");
	assert.ok(used.micros >= 0);
});
it("keeps global instructions in the Pi-wide store across restarts, for the owner only", async () => {
	const read = () =>
		h.admin(h.owner, async (remote, ctx) => {
			const watched = await remote.globalInstructions.watch(ctx);
			const value = watched.value;
			await watched.stop();
			return value;
		});
	assert.equal(await read(), "");
	await h.admin(h.owner, (remote, ctx) => remote.setGlobalInstructions({ text: "  Keep it small.  " }, ctx));
	assert.equal(await read(), "Keep it small.");
	await h.restart();
	assert.equal(await read(), "Keep it small.");
	await assert.rejects(
		h.admin(h.agent(uuidv7()), (remote, ctx) => remote.setGlobalInstructions({ text: "Nope" }, ctx)),
	);
	await assert.rejects(
		h.admin(h.owner, (remote, ctx) => remote.setGlobalInstructions({ text: "x".repeat(16_001) }, ctx)),
	);
	await h.admin(h.owner, (remote, ctx) => remote.setGlobalInstructions({ text: "   " }, ctx));
	assert.equal(await read(), "");
	await h.admin(h.owner, (remote, ctx) => remote.setGlobalInstructions({ text: "Again" }, ctx));
	await h.admin(h.owner, (remote, ctx) => remote.clearGlobalInstructions({}, ctx));
	assert.equal(await read(), "");
});

it("reads this machine's host status for the owner only", async () => {
	const read = () =>
		h.admin(h.owner, (remote, ctx) => remote.hostStatus({}, ctx)) as Promise<{
			cpuPercent: number | null;
			ramPercent: number;
			freeBytes: number;
			at: number;
		}>;
	let measured = false;
	for (let pass = 0; pass < 3; pass++) {
		const status = await read();
		if (status.cpuPercent !== null) {
			assert.ok(Number.isFinite(status.cpuPercent), `cpu ${status.cpuPercent}`);
			assert.ok(status.cpuPercent >= 0 && status.cpuPercent <= 100, `cpu ${status.cpuPercent}`);
			measured = true;
		}
		assert.ok(Number.isFinite(status.ramPercent), `ram ${status.ramPercent}`);
		assert.ok(status.ramPercent >= 0 && status.ramPercent <= 100, `ram ${status.ramPercent}`);
		assert.ok(Number.isInteger(status.freeBytes), `free ${status.freeBytes}`);
		assert.ok(status.freeBytes > 0, `free ${status.freeBytes}`);
		assert.ok(status.freeBytes <= totalmem(), `free ${status.freeBytes} of ${totalmem()}`);
		assert.ok(Number.isInteger(status.at) && status.at > 0, `at ${status.at}`);
		if (pass < 2) await new Promise((resolve) => setTimeout(resolve, 60));
	}
	assert.ok(measured, "a later read measures CPU from a tick delta");
	await assert.rejects(h.admin(h.agent(uuidv7()), (remote, ctx) => remote.hostStatus({}, ctx)));
});

it("adds global instructions to a project session's prompt live, and adds none when empty", async () => {
	// The test harness expects the shipped faux provider at its own path, outside the plugin folder: copy Rocket beside
	// a symlinked node_modules, as the upgrade test does.
	const work = await mkdtemp(join(tmpdir(), "rocket-prompt-"));
	const plugin = join(work, "plugin");
	await mkdir(plugin);
	await symlink(join(ROOT, "node_modules"), join(work, "node_modules"));
	for (const part of ["src", "scripts", "plugin.json", "package.json"])
		await cp(join(ROOT, part), join(plugin, part), { recursive: true });
	const server = await testServer(
		{ plugins: [plugin], shipped: [TEST_MODEL_PROVIDER, fixtures.places], builtIn: fixtures.builtIn },
		context,
	);
	try {
		const who = await machineOwner(server, context);
		const by = { kind: "person", person: who.person, name: who.name } as const;
		const asOwner = async <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
			(await server.client(by, context)).root(fn, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const setGlobal = (text: string) =>
			asOwner((ctx) => ctx.get(RocketAdmin, {}).then((remote) => remote.setGlobalInstructions({ text }, ctx)));
		const clearGlobal = () =>
			asOwner((ctx) => ctx.get(RocketAdmin, {}).then((remote) => remote.clearGlobalInstructions({}, ctx)));
		// A project's settings thing above the worker's session, so Rocket's project part shapes it as a project session.
		await server.host.root(async (ctx) => {
			const now = Date.now();
			await makeThing(
				await ctx.get(Things, {}),
				ProjectKind,
				{
					workspace: pi,
					name: "Project settings",
					input: {
						icon: "box",
						color: "gray",
						instructions: "PROJECT RULE",
						repositories: [],
						coordinator: "",
						problem: "",
						coordinatorModel: null,
						threadModel: null,
						owner: who.person,
						createdAt: now,
						activityAt: now,
						suggestions: [],
					},
					by: { kind: "person", person: who.person },
				},
				ctx,
			);
		}, context);
		const worker = await testHarness(server, { plugins: [plugin] }, context);
		const askUntil = async (done: (sections: ReadonlyMap<string, string>) => boolean) => {
			for (let tries = 0; tries < 100; tries++) {
				await worker.ask(`Turn ${tries}.`, context);
				if (done(worker.sections())) return worker.sections();
				await new Promise((resolve) => setTimeout(resolve, 30));
			}
			throw new Error(`the prompt never changed: ${JSON.stringify([...worker.sections()])}`);
		};
		try {
			await worker.ask("No global words yet.", context);
			assert.equal(worker.sections().has("global_instructions"), false);
			assert.match(worker.sections().get("project_instructions") ?? "", /PROJECT RULE/);

			await setGlobal("GLOBAL RULE ONE");
			const first = await askUntil((sections) =>
				(sections.get("global_instructions") ?? "").includes("GLOBAL RULE ONE"),
			);
			assert.match(first.get("global_instructions") ?? "", /owner's standing instructions/i);
			assert.match(first.get("project_instructions") ?? "", /PROJECT RULE/);

			await setGlobal("GLOBAL RULE TWO");
			const second = await askUntil((sections) => {
				const text = sections.get("global_instructions") ?? "";
				return text.includes("GLOBAL RULE TWO") && !text.includes("GLOBAL RULE ONE");
			});
			assert.match(second.get("project_instructions") ?? "", /PROJECT RULE/);

			await clearGlobal();
			const cleared = await askUntil((sections) => !sections.has("global_instructions"));
			assert.match(cleared.get("project_instructions") ?? "", /PROJECT RULE/);
		} finally {
			await worker.close(context);
		}
	} finally {
		await server.close(context);
		await rm(work, { recursive: true, force: true });
	}
});

it("draws a patch with triage metadata for every file status, binary files included", async () => {
	const patch = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,2 +1,2 @@
-one
+two
 same
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+hello
+world
diff --git a/src/gone.ts b/src/gone.ts
deleted file mode 100644
index 4444444..0000000
--- a/src/gone.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-bye
-now
diff --git a/src/old.ts b/src/moved.ts
similarity index 80%
rename from src/old.ts
rename to src/moved.ts
index 5555555..6666666 100644
--- a/src/old.ts
+++ b/src/moved.ts
@@ -1,1 +1,1 @@
-old
+new
diff --git a/src/base.ts b/src/copy.ts
similarity index 100%
copy from src/base.ts
copy to src/copy.ts
diff --git a/logo.png b/logo.png
new file mode 100644
index 0000000..7777777
Binary files /dev/null and b/logo.png differ
`;
	const files = await drawPatch(patch);
	assert.deepEqual(
		files.map(({ html: _html, ...rest }) => rest),
		[
			{ name: "src/app.ts", status: "modified", additions: 1, deletions: 1, binary: false },
			{ name: "src/new.ts", status: "added", additions: 2, deletions: 0, binary: false },
			{ name: "src/gone.ts", status: "deleted", additions: 0, deletions: 2, binary: false },
			{ name: "src/moved.ts", status: "renamed", oldName: "src/old.ts", additions: 1, deletions: 1, binary: false },
			{ name: "src/copy.ts", status: "copied", oldName: "src/base.ts", additions: 0, deletions: 0, binary: false },
			{ name: "logo.png", status: "added", additions: 0, deletions: 0, binary: true },
		],
	);
	for (const file of files) {
		assert.ok(file.html.includes("data-diff"), `${file.name} has a rendered diff`);
		assert.ok(!file.html.includes("<div data-diffs-header"), `${file.name} leaves the header to the Diff tab`);
	}
	assert.deepEqual(await drawPatch(""), []);
});
