// Server integration tests on a real Pi Roam test server (ROCKET_OFFLINE=1): build/review/merge loop, evidence,
// spending, activity, quick tasks, project instructions, automations, HTTP/MCP API, Pushover, and PR reads.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, uuidv7 } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { type Automation, type Proof, REVIEW_ROUNDS, RocketRemote, TaskKind } from "../src/contract.ts";
import { cleanFixtures, type FixtureDirs, PICTURE, PR, prepareFixtures, RAN, RocketHarness } from "./harness.ts";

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

it("carries a task from its goal through review rounds to a person's merge", async () => {
	const { task, state: started } = await h.start("https://github.com/acme/shop.git");
	assert.equal(started.status, "working", started.note);
	assert.equal(started.repository, "acme/shop");
	assert.equal(started.owner, h.owner.person);

	// Only the task's own builder moves it, and only with a pull request of its repository.
	assert.equal((await h.done(uuidv7())).ok, false);
	assert.match((await h.done(started.session, "not a url")).message, /URL/);
	assert.match((await h.done(started.session, "https://github.com/acme/other/pull/1")).message, /acme\/shop/);
	assert.equal((await h.read(task)).status, "working");

	assert.match((await h.done(started.session, PR, [])).message, /what you checked/);
	const proof = () => h.onTask("server", task, ({ read: now }) => now.proof.value as Proof["proof"]);
	assert.deepEqual(await proof(), []);

	// Done: a fresh reviewer session starts.
	assert.equal((await h.done(started.session)).ok, true);
	let state = await h.read(task);
	assert.equal(state.status, "reviewing");
	assert.equal(state.pr, PR);
	assert.equal(state.round, 1);
	assert.notEqual(state.reviewer, "");
	assert.notEqual(state.reviewer, state.session);

	// The builder can't review its own work; a failing review needs findings; findings send it back.
	assert.equal((await h.review(state.session, true)).ok, false);
	assert.equal((await h.review(state.reviewer, false, " ")).ok, false);
	assert.equal(
		(await h.review(state.reviewer, false, "src/retry.ts:12 charges before the idempotency check")).ok,
		true,
	);
	state = await h.read(task);
	assert.equal(state.status, "working");
	assert.match(state.note, /idempotency/);
	assert.equal(state.reviewer, "");

	await assert.rejects(h.merge(task), /nothing to merge/);

	// Round 2 passes: ready, and a person merges.
	await h.done(state.session);
	state = await h.read(task);
	assert.equal(state.round, 2);
	assert.match((await h.review(state.reviewer, true, "", [])).message, /what you checked/);
	await h.review(state.reviewer, true);
	state = await h.read(task);
	assert.equal(state.status, "ready");
	assert.equal(state.note, "");

	const kept = await proof();
	assert.deepEqual(
		kept.map((one) => [one.by, one.round, one.pass]),
		[
			["builder", 1, true],
			["reviewer", 1, false],
			["builder", 2, true],
			["reviewer", 2, true],
		],
	);
	assert.match(kept[1]!.findings, /idempotency/);
	assert.deepEqual(kept[2]!.checked, RAN);
	assert.equal(kept[2]!.untested, "Real webhooks.");
	await h.merge(task);
	assert.equal((await h.read(task)).status, "merged");
	assert.equal((await h.done(state.session)).ok, false);
});

it("moves a ready task back to working when a person replies directly via TaskKind", async () => {
	const { task, state } = await h.start();
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");

	// Replying directly (HTTP API, MCP, or TaskView fallback) requests changes and resets status to working.
	await h.onTask(h.owner, task, ({ edit }, ctx) =>
		edit.reply({ text: "Add a regression test for empty input." }, ctx),
	);
	const afterReply = await h.read(task);
	assert.equal(afterReply.status, "working");
	assert.equal(afterReply.reviewer, "");
	assert.equal(afterReply.note, "Add a regression test for empty input.");
	assert.equal(await h.taskRequestOf(task), "");
});

it("hands a task the reviewer keeps failing to the person, and lets no agent merge or write it", async () => {
	const { task, state: started } = await h.start();
	for (let round = 1; round <= REVIEW_ROUNDS; round++) {
		await h.done(started.session);
		const state = await h.read(task);
		assert.equal(state.round, round);
		await h.review(state.reviewer, false, "still wrong");
	}
	let state = await h.read(task);
	assert.equal(state.status, "ready");
	assert.match(state.note, /still objects after 3 rounds/);

	await h.done(state.session);
	state = await h.read(task);
	assert.equal(state.status, "reviewing");
	assert.equal(state.round, 1);

	const ticks = await h
		.onTask(h.agent(state.session), task, ({ edit, ops }) => ({
			edit: edit !== undefined,
			ops: ops !== undefined,
		}))
		.catch(() => ({ edit: false, ops: false }));
	assert.deepEqual(ticks, { edit: false, ops: false });
});

it("refuses a repository that is no owner/name, and stops a task at a person's word", async () => {
	const make = (repository: string) =>
		h.asServer(async (ctx) =>
			makeThing(
				await ctx.get(Things, {}),
				TaskKind,
				{
					workspace: h.pi,
					name: "Nope",
					input: { goal: "Anything.", repository },
					by: { kind: "person", person: h.owner.person },
				},
				ctx,
			),
		);
	await assert.rejects(make("just-a-name"), /owner\/name/);
	const { task } = await h.start();
	await h.onTask(h.owner, task, ({ edit }, ctx) => edit.stop({}, ctx));
	assert.equal((await h.read(task)).status, "stopped");
});

it("keeps the pictures a hand-over brings, and nothing else", async () => {
	const { task, state } = await h.start();
	const id = randomUUID();
	assert.match((await h.keep(state.session, randomUUID(), new Uint8Array([60, 104, 116]))).message, /Only pictures/);
	assert.match((await h.keep(state.session, "../../escape")).message, /no file's id/);
	const evidence = (file: string, from: number) =>
		h.onTask(h.owner, task, ({ read: now }, ctx) =>
			(now.evidence as (args: object, ctx: unknown) => Promise<{ bytes: Uint8Array; size: number }>)(
				{ id: file, from },
				ctx,
			),
		);

	assert.equal((await h.keep(state.session, id)).ok, true);
	await h.done(state.session, PR, [], [{ id, caption: "" }]);
	await assert.rejects(evidence(id, 0), /not kept/);
	assert.equal((await h.keep(state.session, id)).ok, true);
	const stray = randomUUID();
	await h.keep(state.session, stray);
	assert.equal((await h.done(state.session, PR, RAN, [{ id, caption: "After" }])).ok, true);
	const first = await evidence(id, 0);
	const rest = await evidence(id, first.bytes.length);
	assert.equal(first.size, PICTURE.length);
	assert.deepEqual(Buffer.concat([first.bytes, rest.bytes]), Buffer.from(PICTURE));
	await assert.rejects(evidence(stray, 0), /not kept/);
	const [entry] = await h.onTask("server", task, ({ read: now }) => now.proof.value as Proof["proof"]);
	assert.deepEqual(entry!.seen, [{ id, caption: "After", type: "image/png", size: PICTURE.length }]);
});

it("hears from a real session's model step what it used", async () => {
	const { task } = await h.start();
	const tokens = () => h.onTask("server", task, ({ read: now }) => now.tokens.value as number);
	for (let tries = 0; tries < 200 && (await tokens()) === 0; tries++)
		await new Promise((resolve) => setTimeout(resolve, 50));
	assert.ok((await tokens()) > 0);
});

it("counts a session's spending on its task, and keeps the owner's side from agents", async () => {
	const { task, state } = await h.start();
	const spend = (session: string, tokens: number, micros: number) =>
		h.as(h.agent(session), async (ctx) => (await ctx.get(RocketRemote, {})).spent({ tokens, micros }, ctx));
	await spend(state.session, 1200, 30_000);
	await h.done(state.session);
	const reviewer = (await h.read(task)).reviewer;
	await spend(reviewer, 800, 20_000);
	await h.review(reviewer, true);
	await spend(reviewer, 100, 1000);
	await spend(uuidv7(), 999_999, 999_999);
	const used = () =>
		h.onTask("server", task, ({ read: now }) => [now.tokens.value, now.micros.value, now.endedAt.value]);
	const [tokens, micros, endedAt] = await used();
	assert.ok(tokens >= 2100 && tokens < 999_999, `${tokens} tokens`);
	assert.deepEqual([micros, endedAt], [51_000, 0]);
	await h.merge(task);
	assert.ok((await used())[2] > 0);

	await assert.rejects(
		h.admin(h.agent(state.session), (remote, ctx) =>
			remote.createKey({ name: "x", scope: "write", workspace: h.pi }, ctx),
		),
	);
});

it("runs an automation's task, and serves the loop over HTTP and MCP to an API key", async () => {
	const provider = await testModelProvider(h.server, { workspace: h.pi, by: h.owner, script: ["Ok."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const input = {
		workspace: h.pi,
		goal: "Update the dependencies.",
		repository: "acme/shop",
		model,
		every: "weekday",
		hours: 1,
		at: "09:00",
		zone: "UTC",
		enabled: true,
	};
	await assert.rejects(
		h.admin(h.owner, (remote, ctx) => remote.saveAutomation({ ...input, at: "9am" }, ctx)),
		/HH:MM/,
	);
	const saved: Automation = await h.admin(h.owner, (remote, ctx) => remote.saveAutomation(input, ctx));
	assert.ok(saved.nextAt > Date.now());
	assert.equal(saved.owner, h.owner.person);
	const paused: Automation = await h.admin(h.owner, (remote, ctx) =>
		remote.saveAutomation({ ...input, id: saved.id, enabled: false }, ctx),
	);
	assert.deepEqual([paused.id, paused.nextAt], [saved.id, 0]);

	const ran: { task: string } = await h.admin(h.owner, (remote, ctx) => remote.runAutomation({ id: saved.id }, ctx));
	const made = await h.until(ran.task, (state) => state.session !== "" || state.status === "stopped");
	assert.equal(made.goal, "Update the dependencies.");
	assert.equal(made.owner, h.owner.person);

	const keyOf = (scope: string) =>
		h.admin(h.owner, (remote, ctx) => remote.createKey({ name: scope, scope, workspace: h.pi }, ctx)) as Promise<{
			key: { id: string; hint: string };
			token: string;
		}>;
	const aliased: Automation = await h.admin(h.owner, (remote, ctx) =>
		remote.saveAutomation({ ...input, workspace: PI_WORKSPACE, goal: "Tidy the changelog." }, ctx),
	);
	const viaAlias: { task: string } = await h.admin(h.owner, (remote, ctx) =>
		remote.runAutomation({ id: aliased.id }, ctx),
	);
	assert.equal((await h.read(viaAlias.task)).goal, "Tidy the changelog.");
	await h.onTask(h.owner, viaAlias.task, ({ edit }, ctx) => edit.stop({}, ctx));
	await h.admin(h.owner, (remote, ctx) => remote.removeAutomation({ id: aliased.id }, ctx));

	const lost: Automation = await h.admin(h.owner, (remote, ctx) =>
		remote.saveAutomation({ ...input, workspace: uuidv7(), goal: "Nowhere." }, ctx),
	);
	await assert.rejects(h.admin(h.owner, (remote, ctx) => remote.runAutomation({ id: lost.id }, ctx)));
	const failures = () =>
		h.admin(h.owner, async (remote, ctx) => {
			const watched = await remote.failures.watch(ctx);
			const now = watched.value.map((one: { id: string }) => one.id);
			await watched.stop();
			return now;
		});
	assert.deepEqual(await failures(), [lost.id]);
	await h.admin(h.owner, (remote, ctx) => remote.removeAutomation({ id: lost.id }, ctx));
	assert.deepEqual(await failures(), []);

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

	assert.equal((await call("/tasks")).status, 401);
	assert.equal((await call("/tasks", `${reader.token}x`)).status, 401);
	assert.equal((await call("/tasks", h.server.token(h.owner))).status, 401);
	assert.equal((await call("/tasks", reader.token, undefined, { "sec-fetch-site": "cross-site" })).status, 403);

	const listed = await call("/tasks", reader.token);
	assert.equal(listed.status, 200);
	assert.deepEqual(
		listed.json.data.map((task: { id: string }) => task.id),
		[viaAlias.task, ran.task],
	);
	assert.equal(listed.json.data[0].owner, undefined);
	assert.equal((await call(`/tasks/${ran.task}`, reader.token)).json.data.goal, "Update the dependencies.");
	assert.equal((await call("/stats", reader.token)).json.data.tasks, 2);
	assert.equal((await call("/automations", reader.token)).json.data[0].runs, 1);
	assert.equal((await call("/nope", reader.token)).status, 404);

	const startBody = { goal: "Add a health check.", repository: "acme/shop" };
	assert.equal((await call("/tasks", reader.token, startBody)).status, 403);
	assert.equal((await call("/tasks", writer.token, { goal: "" })).status, 400);
	const started = await call("/tasks", writer.token, startBody);
	assert.equal(started.status, 201);
	assert.equal(started.json.data.goal, "Add a health check.");
	assert.equal((await call(`/tasks/${started.json.data.id}/merge`, writer.token, {})).status, 400);
	const stopped = await call(`/tasks/${started.json.data.id}/stop`, writer.token, {});
	assert.equal(stopped.json.data.status, "stopped");
	assert.equal((await call(`/automations/${saved.id}/run`, writer.token, {})).status, 201);
	assert.equal((await call("/tasks", reader.token)).json.data.length, 4);

	const quick = await call("/tasks", writer.token, { goal: "Which file holds the prices?", quick: true });
	assert.equal(quick.status, 201);
	assert.deepEqual([quick.json.data.quick, quick.json.data.repository], [true, ""]);
	assert.equal((await call("/tasks", writer.token, { goal: "No repository, not quick." })).status, 400);
	assert.equal((await call(`/tasks/${quick.json.data.id}/reply`, reader.token, { text: "And taxes?" })).status, 403);
	assert.equal((await call(`/tasks/${quick.json.data.id}/reply`, writer.token, { text: "" })).status, 400);
	assert.equal((await call(`/tasks/${quick.json.data.id}/reply`, writer.token, { text: "And taxes?" })).status, 200);
	assert.equal((await call(`/tasks/${quick.json.data.id}/merge`, writer.token, {})).json.data.status, "merged");
	assert.equal((await call("/tasks?repository=acme/shop", reader.token)).json.data.length, 4);
	assert.equal((await call("/projects", reader.token, { repository: "acme/shop", instructions: "x" })).status, 403);
	assert.equal((await call("/projects", writer.token, { repository: "nope", instructions: "x" })).status, 400);
	const set = await call("/projects", writer.token, { repository: "acme/shop", instructions: " Run npm test. " });
	assert.deepEqual(set.json.data, { repository: "acme/shop", instructions: "Run npm test." });
	const shop = (await call("/projects", reader.token)).json.data.find(
		(one: { repository: string }) => one.repository === "acme/shop",
	);
	assert.deepEqual([shop.instructions, shop.tasks], ["Run npm test.", 4]);
	await call("/projects", writer.token, { repository: "acme/shop", instructions: "" });

	// MCP over streamable HTTP.
	const mcp = async (token: string | undefined, method: string, params?: unknown, id: number | null = 1) =>
		call("/mcp", token, { jsonrpc: "2.0", ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });
	assert.equal((await mcp(undefined, "initialize")).status, 401);
	const hello = await mcp(reader.token, "initialize", { protocolVersion: "2025-03-26", capabilities: {} });
	assert.deepEqual(
		[hello.status, hello.json.result.protocolVersion, hello.json.result.serverInfo.name],
		[200, "2025-03-26", "rocket"],
	);
	assert.equal((await mcp(reader.token, "notifications/initialized", undefined, null)).status, 202);
	assert.equal((await mcp(reader.token, "nope")).json.error.code, -32601);
	const tools = (await mcp(reader.token, "tools/list")).json.result.tools.map((tool: { name: string }) => tool.name);
	assert.ok(
		["list_tasks", "start_task", "reply_to_task", "merge_task", "set_project_instructions"].every((name) =>
			tools.includes(name),
		),
	);
	const tool = async (token: string, name: string, args: unknown = {}) => {
		const said = (await mcp(token, "tools/call", { name, arguments: args })).json.result;
		return { failed: said.isError as boolean, text: said.content[0].text as string };
	};
	const seen = await tool(reader.token, "list_tasks", { repository: "acme/shop" });
	assert.deepEqual([seen.failed, JSON.parse(seen.text).length], [false, 4]);
	assert.equal((await tool(reader.token, "start_task", { goal: "x", quick: true })).failed, true);
	assert.match((await tool(writer.token, "start_task", {})).text, /Missing: goal/);
	const begun = await tool(writer.token, "start_task", { goal: "Count the tests.", quick: true });
	assert.equal(begun.failed, false);
	const merged = await tool(writer.token, "merge_task", { id: JSON.parse(begun.text).id });
	assert.equal(JSON.parse(merged.text).status, "merged");
	assert.equal((await tool(writer.token, "get_task", { id: "nope" })).failed, true);
	assert.equal((await mcp(writer.token, "tools/call", { name: "nope" })).json.error.code, -32602);

	await h.admin(h.owner, (remote, ctx) => remote.removeKey({ id: writer.key.id }, ctx));
	assert.equal((await call("/tasks", writer.token)).status, 401);
	await h.admin(h.owner, (remote, ctx) => remote.removeAutomation({ id: saved.id }, ctx));
	assert.deepEqual((await call("/automations", reader.token)).json.data, []);
});

it("calls for its person when a session stops without handing over, and passes the answer on", async () => {
	const { task, state } = await h.start();
	const idle = (session: string, said: string) =>
		h.as(h.agent(session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
	const call = () => h.onTask("server", task, ({ read: now }) => [now.waiting.value, now.said.value]);
	const tokensOf = () => h.onTask("server", task, ({ read: now }) => now.tokens.value as number);
	const waitForTurn = async (afterTokens: number) => {
		for (let tries = 0; tries < 200; tries++) {
			if ((await tokensOf()) > afterTokens && (await call())[0] === true) return;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`faux turn never finished (tokens=${await tokensOf()}, after=${afterTokens})`);
	};

	await waitForTurn(0);
	await h.onTask("server", task, ({ ops }, ctx) => ops.attend({ waiting: false, said: "" }, ctx));

	await idle(uuidv7(), "Hello?");
	assert.deepEqual(await call(), [false, ""]);

	await idle(state.session, "Which payment provider should I use?");
	assert.deepEqual(await call(), [true, "Which payment provider should I use?"]);

	await assert.rejects(h.onTask(h.agent(state.session), task, ({ edit }, ctx) => edit.reply({ text: "Any." }, ctx)));
	const beforeReply = await tokensOf();
	await h.onTask(h.owner, task, ({ edit }, ctx) => edit.reply({ text: "Stripe." }, ctx));
	assert.deepEqual(await call(), [false, ""]);
	await waitForTurn(beforeReply);

	await idle(state.session, "");
	assert.deepEqual(await call(), [true, "The builder stopped without handing over a pull request."]);
	await h.as(h.agent(state.session), async (ctx) =>
		(await ctx.get(RocketRemote, {})).spent({ tokens: 10, micros: 0 }, ctx),
	);
	assert.equal((await call())[0], false);

	await idle(state.session, "Still thinking.");
	const beforeReview = await tokensOf();
	await h.done(state.session);
	assert.equal((await call())[0], false);
	await idle(state.session, "Done, over to the reviewer.");
	assert.equal((await call())[0], false);
	await waitForTurn(beforeReview);
	const reviewer = (await h.read(task)).reviewer;
	await idle(reviewer, "I could not check it out.");
	assert.deepEqual(await call(), [true, "The reviewer stopped without a verdict.\n\nI could not check it out."]);
	await h.review(reviewer, true);
	assert.equal((await call())[0], false);
});

it("tells the owner's phone through Pushover when a task needs them, and never gives the keys back", async () => {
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
			for (let tries = 0; tries < 100 && got.length < count; tries++)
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

		const { task, state } = await h.start();
		const idle = (said: string) =>
			h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
		await idle("Which provider?");
		await idle("Which provider?");
		let sent = await arrived(3);
		assert.equal(sent.get("title"), "Waiting on you: A retried webhook never charges twice.");
		assert.equal(sent.get("message"), "Which provider?");
		await h.done(state.session);
		await h.review((await h.read(task)).reviewer, true);
		sent = await arrived(4);
		assert.equal(sent.get("title"), "Ready to merge: A retried webhook never charges twice.");

		await h.admin(h.owner, (remote, ctx) => remote.removePushover({}, ctx));
		assert.match((await test()).message, /not set up/);
		await assert.rejects(h.admin(h.agent(state.session), (remote, ctx) => remote.testPushover({}, ctx)));
	} finally {
		delete process.env.ROCKET_PUSHOVER_URL;
		pushover.close();
	}
});

it("keeps what a session is doing on its task, without counting it as spending", async () => {
	const { task, state } = await h.start();
	const tell = (given: { tokens: number; micros: number; doing?: string }) =>
		h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).spent(given, ctx));
	const seen = () => h.onTask("server", task, ({ read: now }) => [now.doing.value, now.tokens.value]);
	await tell({ tokens: 100, micros: 5, doing: "Running npm test" });
	assert.deepEqual(await seen(), ["Running npm test", 100]);
	await tell({ tokens: 0, micros: 0, doing: "Editing src/a.ts" });
	assert.deepEqual(await seen(), ["Editing src/a.ts", 100]);
	await tell({ tokens: 10, micros: 0 });
	assert.deepEqual(await seen(), ["Editing src/a.ts", 110]);
});

it("does a quick task without a repository, a review or a merge: it comes back, and its person closes it", async () => {
	await assert.rejects(h.start(""));
	const { task, state } = await h.start("", true);
	assert.equal(state.repository, "");
	const seen = () =>
		h.onTask("server", task, ({ read: now }) => [
			now.quick.value,
			now.status.value,
			now.waiting.value,
			now.said.value,
		]);
	assert.deepEqual(await seen(), [true, "working", false, ""]);

	const idle = (said: string) =>
		h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
	await idle("Renamed the file.");
	assert.deepEqual(await seen(), [true, "working", true, "Renamed the file."]);
	await h.onTask(h.owner, task, ({ edit }, ctx) => edit.reply({ text: "And the import?" }, ctx));
	assert.equal((await seen())[2], false);
	await idle("");
	assert.deepEqual(await seen(), [true, "working", true, "Done."]);

	await assert.rejects(h.onTask(h.agent(state.session), task, ({ edit }, ctx) => edit.merge({}, ctx)));
	await h.merge(task);
	assert.deepEqual(await seen(), [true, "merged", false, ""]);

	const built = await h.start();
	assert.equal(await h.onTask("server", built.task, ({ read: now }) => now.quick.value), false);
});

it("gives a project's standing instructions to its tasks, whatever the repository's case, and to the owner alone to set", async () => {
	const brief = (task: string) => h.onTask("server", task, ({ ops }, ctx) => ops.brief({}, ctx));
	const before = await h.start("acme/shop");
	assert.equal(await brief(before.task), "");

	await h.admin(h.owner, (remote, ctx) =>
		remote.saveProject({ repository: "Acme/Shop", instructions: "  Run npm test before a pull request.  " }, ctx),
	);
	assert.equal(await brief(before.task), "Run npm test before a pull request.");
	assert.equal(await brief((await h.start("acme/docs")).task), "");
	await h.admin(h.owner, (remote, ctx) =>
		remote.saveProject({ repository: "", instructions: "Answer in a line." }, ctx),
	);
	assert.equal(await brief((await h.start("", true)).task), "Answer in a line.");

	await assert.rejects(h.onTask(h.agent(before.state.session), before.task, ({ ops }, ctx) => ops.brief({}, ctx)));
	await h.admin(h.owner, (remote, ctx) => remote.saveProject({ repository: "acme/shop", instructions: "" }, ctx));
	assert.equal(await brief(before.task), "");
});

it("reads a task's pull request for whoever may read the task, and a quick task keeps one its agent named", async () => {
	const { task, state } = await h.start();
	const pull = () => h.onTask(h.owner, task, ({ read: now }, ctx) => now.pull({}, ctx));
	assert.deepEqual(await pull(), { kind: "none" });
	await h.done(state.session);
	await h.until(task, (now) => now.pr !== "");
	const seen = await pull();
	assert.equal(seen.kind, "read");
	if (seen.kind === "read") {
		assert.equal(seen.number, 7);
		assert.equal(seen.url, PR);
		assert.equal(seen.status, "open");
	}

	const quick = await h.start("acme/shop", true);
	await h.as(h.agent(quick.state.session), async (ctx) =>
		(await ctx.get(RocketRemote, {})).idle(
			{ said: "Opened https://github.com/other/repo/pull/1 and https://github.com/acme/shop/pull/9." },
			ctx,
		),
	);
	assert.equal((await h.read(quick.task)).pr, "https://github.com/acme/shop/pull/9");
});
