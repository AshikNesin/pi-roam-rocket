// Rocket on a real Pi Roam server with a scripted model and GitHub left alone (ROCKET_OFFLINE): a task starts its
// builder, `done` starts a fresh reviewer, findings go back to the builder, a pass makes it ready, a person merges.

import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { REVIEW_ROUNDS, RocketRemote, type TaskFields, type TaskId, TaskKind } from "../contract.ts";
import { checksOf, parsePr } from "../github.ts";

process.env.ROCKET_OFFLINE = "1";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PR = "https://github.com/acme/shop/pull/7";

it("reads a pull request's URL and its checks", () => {
	assert.deepEqual(parsePr(PR), { repository: "acme/shop", number: 7 });
	assert.equal(parsePr("https://github.com/acme/shop/issues/7"), undefined);
	assert.equal(checksOf([]), "passed");
	assert.equal(checksOf(["SUCCESS", "skipped"]), "passed");
	assert.equal(checksOf(["SUCCESS", "IN_PROGRESS"]), "pending");
	assert.equal(checksOf(["SUCCESS", "FAILURE", "IN_PROGRESS"]), "failed");
});

let scratch: string;
let builtIn: string;
let faux: string;
let places: string;

before(async () => {
	scratch = await mkdtemp(join(tmpdir(), "rocket-"));
	const packageRoot = fileURLToPath(new URL("../node_modules/@earendil-works/pi-roam/", import.meta.url));
	builtIn = join(scratch, "plugins");
	await cp(join(packageRoot, "plugins"), builtIn, { recursive: true });
	faux = join(scratch, "faux-model-provider");
	await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
	places = join(scratch, "test-places");
	await cp(TEST_PLACES, places, { recursive: true });
});
after(() => rm(scratch, { recursive: true, force: true }));

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT], shipped: [faux, places], builtIn }, context);
	owner = await machineOwner(t, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
});
afterEach(() => t?.close(context));

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}
async function as<T>(who: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
const agent = (session: string) => ({ kind: "worker", session: session as SessionId }) as const;
const done = (session: string, pr = PR) =>
	as(agent(session), async (ctx) => (await ctx.get(RocketRemote, {})).done({ pr }, ctx));
const review = (session: string, pass: boolean, findings = "") =>
	as(agent(session), async (ctx) => (await ctx.get(RocketRemote, {})).review({ pass, findings }, ctx));

/** Runs `fn` on the task as `who` sees it. */
async function onTask<T>(
	who: PiRoamPrincipal | "server",
	task: string,
	// biome-ignore lint/suspicious/noExplicitAny: the test reads whichever ticks the caller got
	fn: (ticks: { read: any; edit: any; ops: any }, ctx: Ctx<PiRoamPrincipal>) => Promise<T> | T,
): Promise<T> {
	const run = async (ctx: Ctx<PiRoamPrincipal>) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: pi, thing: task as TaskId });
		try {
			return await fn(
				{ read: withTicks(ref, "read"), edit: withTicks(ref, "edit"), ops: withTicks(ref, "ops") },
				ctx,
			);
		} finally {
			ref.release();
		}
	};
	return who === "server" ? asServer(run) : as(who, run);
}

const FIELDS = [
	"goal",
	"repository",
	"model",
	"owner",
	"session",
	"reviewer",
	"status",
	"round",
	"pr",
	"note",
	"startedAt",
] as const;

function read(task: string): Promise<TaskFields> {
	return onTask(
		"server",
		task,
		({ read: state }) => Object.fromEntries(FIELDS.map((key) => [key, state[key].value])) as TaskFields,
	);
}

async function until(task: string, ok: (state: TaskFields) => boolean): Promise<TaskFields> {
	for (let tries = 0; tries < 200; tries++) {
		const state = await read(task);
		if (ok(state)) return state;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`the task never got there: ${JSON.stringify(await read(task))}`);
}

/** Makes a task right under Pi as the owner and waits for its builder session. */
async function start(repository = "acme/shop"): Promise<{ task: string; state: TaskFields }> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Ok."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const task = await asServer(async (ctx) => {
		const made = await makeThing(
			await ctx.get(Things, {}),
			TaskKind,
			{
				workspace: pi,
				name: "Fix retry",
				input: { goal: "A retried webhook never charges twice.", repository, model },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return made.thing;
	});
	return { task, state: await until(task, (state) => state.session !== "" || state.status === "stopped") };
}

const merge = (task: string) => onTask(owner, task, ({ edit }, ctx) => edit.merge({}, ctx));

it("carries a task from its goal through review rounds to a person's merge", async () => {
	const { task, state: started } = await start("https://github.com/acme/shop.git");
	assert.equal(started.status, "working", started.note);
	assert.equal(started.repository, "acme/shop");
	assert.equal(started.owner, owner.person);

	// Only the task's own builder moves it, and only with a pull request of its repository.
	assert.equal((await done(uuidv7())).ok, false);
	assert.match((await done(started.session, "not a url")).message, /URL/);
	assert.match((await done(started.session, "https://github.com/acme/other/pull/1")).message, /acme\/shop/);
	assert.equal((await read(task)).status, "working");

	// Done: a fresh reviewer session starts.
	assert.equal((await done(started.session)).ok, true);
	let state = await read(task);
	assert.equal(state.status, "reviewing");
	assert.equal(state.pr, PR);
	assert.equal(state.round, 1);
	assert.notEqual(state.reviewer, "");
	assert.notEqual(state.reviewer, state.session);

	// The builder can't review its own work; a failing review needs findings; findings send it back.
	assert.equal((await review(state.session, true)).ok, false);
	assert.equal((await review(state.reviewer, false, " ")).ok, false);
	assert.equal((await review(state.reviewer, false, "src/retry.ts:12 charges before the idempotency check")).ok, true);
	state = await read(task);
	assert.equal(state.status, "working");
	assert.match(state.note, /idempotency/);
	assert.equal(state.reviewer, "");

	// Nothing merges before a review passes.
	await assert.rejects(merge(task), /nothing to merge/);

	// Round 2 passes: ready, and a person merges.
	await done(state.session);
	state = await read(task);
	assert.equal(state.round, 2);
	await review(state.reviewer, true);
	state = await read(task);
	assert.equal(state.status, "ready");
	assert.equal(state.note, "");
	await merge(task);
	assert.equal((await read(task)).status, "merged");
	assert.equal((await done(state.session)).ok, false);
});

it("hands a task the reviewer keeps failing to the person, and lets no agent merge or write it", async () => {
	const { task, state: started } = await start();
	for (let round = 1; round <= REVIEW_ROUNDS; round++) {
		await done(started.session);
		const state = await read(task);
		assert.equal(state.round, round);
		await review(state.reviewer, false, "still wrong");
	}
	let state = await read(task);
	assert.equal(state.status, "ready");
	assert.match(state.note, /still objects after 3 rounds/);

	// The person writes to the builder instead; its next `done` starts the count again.
	await done(state.session);
	state = await read(task);
	assert.equal(state.status, "reviewing");
	assert.equal(state.round, 1);

	// A session's agent gets neither Merge nor Rocket's own writes.
	const ticks = await onTask(agent(state.session), task, ({ edit, ops }) => ({
		edit: edit !== undefined,
		ops: ops !== undefined,
	})).catch(() => ({ edit: false, ops: false }));
	assert.deepEqual(ticks, { edit: false, ops: false });
});

it("refuses a repository that is no owner/name, and stops a task at a person's word", async () => {
	const make = (repository: string) =>
		asServer(async (ctx) =>
			makeThing(
				await ctx.get(Things, {}),
				TaskKind,
				{
					workspace: pi,
					name: "Nope",
					input: { goal: "Anything.", repository },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			),
		);
	await assert.rejects(make("just-a-name"), /owner\/name/);
	const { task } = await start();
	await onTask(owner, task, ({ edit }, ctx) => edit.stop({}, ctx));
	assert.equal((await read(task)).status, "stopped");
});
