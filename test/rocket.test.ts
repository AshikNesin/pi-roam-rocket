// Rocket on a real Pi Roam server with a scripted model and GitHub left alone (ROCKET_OFFLINE): a task starts its
// builder, `done` starts a fresh reviewer, findings go back to the builder, a pass makes it ready, a person merges.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	editor,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	Question,
	Request,
	type RequestId,
	RequestInbox,
	type SessionId,
	uuidv7,
	viewer,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type Automation,
	MergeRequest,
	PIECE_BYTES,
	type Proof,
	QuestionRequest,
	REVIEW_ROUNDS,
	RocketAdmin,
	RocketRemote,
	StoppedRequest,
	type TaskFields,
	type TaskId,
	TaskKind,
} from "../contract.ts";
import { doingOf } from "../doing.ts";
import { due } from "../factory.ts";
import { checksOf, parsePr, sameCommit } from "../github.ts";
import { collectLivePage, countLiveWaiting, isLiveWaitingRow } from "../inbox-filter.ts";
import { rank } from "../rank.ts";
import { inWords, nextRun, upcomingOf } from "../schedule.ts";
import { statsOf } from "../stats.ts";
import { askAgain, countChecks, keptAfter, pauseAfter, pullIn, pullViewOf, statusOf } from "../status.ts";
import { hasActiveSession, projectThreadGroups, type ThreadSummary, threadSubtitle } from "../threads.ts";
import { isNewer, rocketIn, VERSION, versionIn, wayOf } from "../update.ts";
import { plain } from "../words.ts";

process.env.ROCKET_OFFLINE = "1";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PR = "https://github.com/acme/shop/pull/7";

it("says an agent's words without Markdown's marks", () => {
	assert.equal(
		plain(
			"## Done\n\n- Opened [pull request 9](https://github.com/acme/shop/pull/9)\n- **All** of `npm test` passes",
		),
		"Done\n\n- Opened pull request 9\n- All of npm test passes",
	);
	assert.equal(plain("```sh\nnpm test\n```"), "npm test");
	assert.equal(plain("2 ** 3, snake_case, a[0] and [x] stay"), "2 ** 3, snake_case, a[0] and [x] stay");
});

it("reads a pull request's URL and its checks", () => {
	assert.equal(sameCommit("9f2c41d", "9f2c41d07be1"), true);
	assert.equal(sameCommit("9f2c41e", "9f2c41d07be1"), false);
	assert.equal(sameCommit("9f", "9f2c41d07be1"), false);
	assert.deepEqual(parsePr(PR), { repository: "acme/shop", number: 7 });
	assert.equal(parsePr("https://github.com/acme/shop/issues/7"), undefined);
	assert.equal(checksOf([]), "passed");
	assert.equal(checksOf(["SUCCESS", "skipped"]), "passed");
	assert.equal(checksOf(["SUCCESS", "IN_PROGRESS"]), "pending");
	assert.equal(checksOf(["SUCCESS", "FAILURE", "IN_PROGRESS"]), "failed");
});

it("picks a pull request's status in order, first match wins", () => {
	const checks = (states: readonly string[]) =>
		countChecks(states.map((state) => ({ state, status: "COMPLETED", conclusion: state })));
	const view = (extra: Record<string, unknown> = {}) => ({
		state: "OPEN",
		mergeable: "MERGEABLE",
		reviewDecision: "",
		isDraft: false,
		...extra,
	});
	assert.equal(statusOf(view({ state: "MERGED" }), checks(["FAILURE"])), "merged");
	assert.equal(statusOf(view({ state: "CLOSED" }), checks(["FAILURE"])), "closed");
	assert.equal(statusOf(view(), checks(["FAILURE"])), "failing");
	assert.equal(statusOf(view({ mergeable: "CONFLICTING" }), checks(["SUCCESS"])), "conflicts");
	assert.equal(statusOf(view({ reviewDecision: "CHANGES_REQUESTED" }), checks(["SUCCESS"])), "changes");
	assert.equal(statusOf(view(), checks(["IN_PROGRESS"])), "running");
	assert.equal(statusOf(view({ isDraft: true }), checks(["SUCCESS"])), "draft");
	assert.equal(statusOf(view({ reviewDecision: "REVIEW_REQUIRED" }), checks(["SUCCESS"])), "review");
	assert.equal(statusOf(view({ reviewDecision: "APPROVED" }), checks(["SUCCESS"])), "approved");
	assert.equal(statusOf(view(), checks(["SUCCESS"])), "open");
	assert.equal(statusOf(view({ reviewRequests: [{}] }), checks([])), "review");
	const read = pullViewOf(
		JSON.stringify({
			number: 7,
			title: "Add notes",
			url: "https://github.com/acme/shop/pull/7",
			state: "OPEN",
			reviewDecision: "REVIEW_REQUIRED",
			statusCheckRollup: [{ conclusion: "SUCCESS", status: "COMPLETED" }],
		}),
	);
	assert.equal(read?.status, "review");
	assert.equal(pullViewOf("not json"), undefined);
});

it("asks GitHub again on a pause that fits the last answer, and keeps the last good status", () => {
	assert.equal(pauseAfter(undefined), 300_000);
	assert.equal(pauseAfter({ kind: "unavailable" }), 300_000);
	assert.equal(pauseAfter({ kind: "none" }), 60_000);
	assert.equal(pauseAfter({ kind: "read", status: "running", checks: { failing: 0, running: 1, passed: 0 } }), 20_000);
	assert.equal(pauseAfter({ kind: "read", status: "review", checks: { failing: 0, running: 0, passed: 2 } }), 60_000);
	assert.equal(
		pauseAfter({ kind: "read", status: "merged", checks: { failing: 0, running: 0, passed: 2 } }),
		undefined,
	);
	assert.equal(
		pauseAfter({ kind: "read", status: "closed", checks: { failing: 0, running: 0, passed: 0 } }),
		undefined,
	);
	const known = { status: "review" };
	assert.deepEqual(keptAfter({ kind: "unavailable" }, known, undefined), known);
	assert.deepEqual(keptAfter(undefined, known, undefined), known);
	assert.equal(keptAfter({ kind: "none" }, known, undefined), undefined);
	assert.deepEqual(keptAfter({ kind: "read" }, known, { status: "approved" }), { status: "approved" });
	assert.equal(
		pullIn("Opened https://github.com/acme/shop/pull/9 for you.", "acme/shop"),
		"https://github.com/acme/shop/pull/9",
	);
	assert.equal(pullIn("See https://github.com/other/repo/pull/1", "acme/shop"), undefined);
	assert.equal(pullIn("Opened https://github.com/acme/notes/pull/3", ""), "https://github.com/acme/notes/pull/3");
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
const RAN = [{ what: "The tests pass.", how: "npm test", saw: "48 passed" }];
/** A picture's first bytes, and more than one piece of them. */
const PICTURE = new Uint8Array(PIECE_BYTES + 10).fill(7);
PICTURE.set([0x89, 0x50, 0x4e, 0x47]);
const keep = (session: string, id: string, bytes = PICTURE) =>
	as(agent(session), async (ctx) => {
		const remote = await ctx.get(RocketRemote, {});
		for (let at = 0; ; at += PIECE_BYTES) {
			const last = at + PIECE_BYTES >= bytes.length;
			const answer = await remote.keep({ id, at, bytes: bytes.slice(at, at + PIECE_BYTES), last }, ctx);
			if (last || !answer.ok) return answer;
		}
	});
const done = (session: string, pr = PR, checked = RAN, seen: { id: string; caption: string }[] = []) =>
	as(agent(session), async (ctx) =>
		(await ctx.get(RocketRemote, {})).done({ pr, checked, seen, untested: "Real webhooks." }, ctx),
	);
const review = (session: string, pass: boolean, findings = "", checked = RAN) =>
	as(agent(session), async (ctx) =>
		(await ctx.get(RocketRemote, {})).review({ pass, findings, checked, seen: [], commit: "0123456789" }, ctx),
	);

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
async function start(repository = "acme/shop", quick = false): Promise<{ task: string; state: TaskFields }> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Ok."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const task = await asServer(async (ctx) => {
		const made = await makeThing(
			await ctx.get(Things, {}),
			TaskKind,
			{
				workspace: pi,
				name: "Fix retry",
				input: { goal: "A retried webhook never charges twice.", repository, model, ...(quick ? { quick } : {}) },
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

	// Nor without saying what it checked: that is what the person reads before merging.
	assert.match((await done(started.session, PR, [])).message, /what you checked/);
	const proof = () => onTask("server", task, ({ read: now }) => now.proof.value as Proof["proof"]);
	assert.deepEqual(await proof(), []);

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
	assert.match((await review(state.reviewer, true, "", [])).message, /what you checked/);
	await review(state.reviewer, true);
	state = await read(task);
	assert.equal(state.status, "ready");
	assert.equal(state.note, "");

	// Every hand-over is kept, the findings of an earlier round too.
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

it("finds an automation's next run in its own time zone, and the ones that are due", () => {
	const utc = (text: string) => Date.parse(text);
	const daily = { every: "day", hours: 1, at: "09:00", zone: "America/New_York" } as const;
	// Nine in New York is 14:00 UTC in winter and 13:00 in summer.
	assert.equal(nextRun(daily, utc("2026-01-15T12:00:00Z")), utc("2026-01-15T14:00:00Z"));
	assert.equal(nextRun(daily, utc("2026-01-15T14:00:00Z")), utc("2026-01-16T14:00:00Z"));
	assert.equal(nextRun(daily, utc("2026-07-15T12:00:00Z")), utc("2026-07-15T13:00:00Z"));
	// The night the clocks go forward (8 March 2026), nine is still nine.
	assert.equal(nextRun(daily, utc("2026-03-07T15:00:00Z")), utc("2026-03-08T13:00:00Z"));
	// Friday after nine: a weekday automation waits for Monday.
	const weekdays = { ...daily, every: "weekday", zone: "UTC" } as const;
	assert.equal(nextRun(weekdays, utc("2026-01-16T10:00:00Z")), utc("2026-01-19T09:00:00Z"));
	assert.equal(nextRun({ ...daily, every: "hours", hours: 6 }, 1000), 1000 + 6 * 3_600_000);
	assert.equal(inWords(weekdays), "Weekdays at 09:00");
	assert.equal(inWords({ ...daily, every: "hours", hours: 1 }), "Every hour");

	const one = { enabled: true, nextAt: 500 } as Automation;
	assert.deepEqual(due([one, { ...one, enabled: false }, { ...one, nextAt: 0 }, { ...one, nextAt: 900 }], 600), [one]);
});

it("counts what the factory did", () => {
	const hour = 3_600_000;
	const now = Date.parse("2026-06-10T12:00:00");
	const task = (status: TaskFields["status"], round: number, took: number, repository = "acme/shop") => ({
		status,
		repository,
		round,
		startedAt: now - took,
		endedAt: status === "merged" ? now : 0,
		tokens: 1000,
		micros: 250_000,
	});
	const stats = statsOf(
		[
			task("merged", 1, hour),
			task("merged", 3, 3 * hour),
			task("merged", 1, 2 * hour),
			task("working", 0, hour, "acme/docs"),
		],
		now,
	);
	assert.equal(stats.tasks, 4);
	assert.equal(stats.merged, 3);
	assert.equal(stats.working, 1);
	assert.equal(stats.firstPass, 2 / 3);
	assert.equal(stats.medianMs, 2 * hour);
	assert.equal(stats.tokens, 4000);
	assert.equal(stats.micros, 1_000_000);
	assert.deepEqual(stats.projects[0], { repository: "acme/shop", tasks: 3, merged: 3, tokens: 3000, micros: 750_000 });
	assert.equal(stats.days.length, 14);
	assert.deepEqual(stats.days.at(-1), { day: "2026-06-10", started: 4, merged: 3 });
	assert.equal(statsOf([], now).firstPass, null);
});

const admin = <T>(
	who: PiRoamPrincipal,
	// biome-ignore lint/suspicious/noExplicitAny: the test calls the owner's remote loosely
	fn: (remote: any, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
) => as(who, async (ctx) => fn(await ctx.get(RocketAdmin, {}), ctx));

it("keeps the pictures a hand-over brings, and nothing else", async () => {
	const { task, state } = await start();
	const id = randomUUID();
	assert.match((await keep(state.session, randomUUID(), new Uint8Array([60, 104, 116]))).message, /Only pictures/);
	assert.match((await keep(state.session, "../../escape")).message, /no file's id/);
	const evidence = (file: string, from: number) =>
		onTask(owner, task, ({ read: now }, ctx) =>
			(now.evidence as (args: object, ctx: unknown) => Promise<{ bytes: Uint8Array; size: number }>)(
				{ id: file, from },
				ctx,
			),
		);

	// A refused hand-over keeps nothing; a taken one keeps what it names, for the page to read back whole.
	assert.equal((await keep(state.session, id)).ok, true);
	await done(state.session, PR, [], [{ id, caption: "" }]);
	await assert.rejects(evidence(id, 0), /not kept/);
	assert.equal((await keep(state.session, id)).ok, true);
	const stray = randomUUID();
	await keep(state.session, stray);
	assert.equal((await done(state.session, PR, RAN, [{ id, caption: "After" }])).ok, true);
	const first = await evidence(id, 0);
	const rest = await evidence(id, first.bytes.length);
	assert.equal(first.size, PICTURE.length);
	assert.deepEqual(Buffer.concat([first.bytes, rest.bytes]), Buffer.from(PICTURE));
	await assert.rejects(evidence(stray, 0), /not kept/);
	const [entry] = await onTask("server", task, ({ read: now }) => now.proof.value as Proof["proof"]);
	assert.deepEqual(entry!.seen, [{ id, caption: "After", type: "image/png", size: PICTURE.length }]);
});

it("hears from a real session's model step what it used", async () => {
	const { task } = await start();
	const tokens = () => onTask("server", task, ({ read: now }) => now.tokens.value as number);
	for (let tries = 0; tries < 200 && (await tokens()) === 0; tries++)
		await new Promise((resolve) => setTimeout(resolve, 50));
	assert.ok((await tokens()) > 0);
});

it("counts a session's spending on its task, and keeps the owner's side from agents", async () => {
	const { task, state } = await start();
	const spend = (session: string, tokens: number, micros: number) =>
		as(agent(session), async (ctx) => (await ctx.get(RocketRemote, {})).spent({ tokens, micros }, ctx));
	await spend(state.session, 1200, 30_000);
	await done(state.session);
	const reviewer = (await read(task)).reviewer;
	await spend(reviewer, 800, 20_000);
	await review(reviewer, true);
	// A reviewer that reported still counts on its task; a session of no task counts nowhere.
	await spend(reviewer, 100, 1000);
	await spend(uuidv7(), 999_999, 999_999);
	const used = () =>
		onTask("server", task, ({ read: now }) => [now.tokens.value, now.micros.value, now.endedAt.value]);
	// The task's own sessions really run here, and their steps count too: some tokens, at no cost.
	const [tokens, micros, endedAt] = await used();
	assert.ok(tokens >= 2100 && tokens < 999_999, `${tokens} tokens`);
	assert.deepEqual([micros, endedAt], [51_000, 0]);
	await merge(task);
	assert.ok((await used())[2] > 0);

	await assert.rejects(
		admin(agent(state.session), (remote, ctx) => remote.createKey({ name: "x", scope: "write", workspace: pi }, ctx)),
	);
});

it("runs an automation's task, and serves the loop over HTTP to a key", async () => {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Ok."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const input = {
		workspace: pi,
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
		admin(owner, (remote, ctx) => remote.saveAutomation({ ...input, at: "9am" }, ctx)),
		/HH:MM/,
	);
	const saved: Automation = await admin(owner, (remote, ctx) => remote.saveAutomation(input, ctx));
	assert.ok(saved.nextAt > Date.now());
	assert.equal(saved.owner, owner.person);
	const paused: Automation = await admin(owner, (remote, ctx) =>
		remote.saveAutomation({ ...input, id: saved.id, enabled: false }, ctx),
	);
	assert.deepEqual([paused.id, paused.nextAt], [saved.id, 0]);

	const ran: { task: string } = await admin(owner, (remote, ctx) => remote.runAutomation({ id: saved.id }, ctx));
	const made = await until(ran.task, (state) => state.session !== "" || state.status === "stopped");
	assert.equal(made.goal, "Update the dependencies.");
	assert.equal(made.owner, owner.person);

	const keyOf = (scope: string) =>
		admin(owner, (remote, ctx) => remote.createKey({ name: scope, scope, workspace: pi }, ctx)) as Promise<{
			key: { id: string; hint: string };
			token: string;
		}>;
	// A page names the Pi's own place by its alias: an automation and a key made there work the same.
	const aliased: Automation = await admin(owner, (remote, ctx) =>
		remote.saveAutomation({ ...input, workspace: PI_WORKSPACE, goal: "Tidy the changelog." }, ctx),
	);
	const viaAlias: { task: string } = await admin(owner, (remote, ctx) =>
		remote.runAutomation({ id: aliased.id }, ctx),
	);
	assert.equal((await read(viaAlias.task)).goal, "Tidy the changelog.");
	await onTask(owner, viaAlias.task, ({ edit }, ctx) => edit.stop({}, ctx));
	await admin(owner, (remote, ctx) => remote.removeAutomation({ id: aliased.id }, ctx));
	// A run that can't start is noted on the automation until one does.
	const lost: Automation = await admin(owner, (remote, ctx) =>
		remote.saveAutomation({ ...input, workspace: uuidv7(), goal: "Nowhere." }, ctx),
	);
	await assert.rejects(admin(owner, (remote, ctx) => remote.runAutomation({ id: lost.id }, ctx)));
	const failures = () =>
		admin(owner, async (remote, ctx) => {
			const watched = await remote.failures.watch(ctx);
			const now = watched.value.map((one: { id: string }) => one.id);
			await watched.stop();
			return now;
		});
	assert.deepEqual(await failures(), [lost.id]);
	await admin(owner, (remote, ctx) => remote.removeAutomation({ id: lost.id }, ctx));
	assert.deepEqual(await failures(), []);
	const reader = await keyOf("read");
	const writer = await keyOf("write");
	assert.ok(!reader.key.hint.includes(reader.token.slice(-20)));
	const call = async (path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
		const answered = await fetch(`http://127.0.0.1:${t.port}/x/rocket/v1${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
				"content-type": "application/json",
				...headers,
			},
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
		});
		// biome-ignore lint/suspicious/noExplicitAny: the API's JSON, read loosely
		return { status: answered.status, json: (await answered.json()) as any };
	};

	// No key, a wrong key, a Pi sign-in or another site's page: nothing.
	assert.equal((await call("/tasks")).status, 401);
	assert.equal((await call("/tasks", `${reader.token}x`)).status, 401);
	assert.equal((await call("/tasks", t.token(owner))).status, 401);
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

	// A key that reads changes nothing; one that writes starts, stops and runs.
	const start = { goal: "Add a health check.", repository: "acme/shop" };
	assert.equal((await call("/tasks", reader.token, start)).status, 403);
	assert.equal((await call("/tasks", writer.token, { goal: "" })).status, 400);
	const started = await call("/tasks", writer.token, start);
	assert.equal(started.status, 201);
	assert.equal(started.json.data.goal, "Add a health check.");
	assert.equal((await call(`/tasks/${started.json.data.id}/merge`, writer.token, {})).status, 400);
	const stopped = await call(`/tasks/${started.json.data.id}/stop`, writer.token, {});
	assert.equal(stopped.json.data.status, "stopped");
	assert.equal((await call(`/automations/${saved.id}/run`, writer.token, {})).status, 201);
	assert.equal((await call("/tasks", reader.token)).json.data.length, 4);

	// Quick tasks, replies and projects: what the page does, a key does.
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

	// MCP: the same operations as tools, behind the same keys.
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
	const done = await tool(writer.token, "merge_task", { id: JSON.parse(begun.text).id });
	assert.equal(JSON.parse(done.text).status, "merged");
	assert.equal((await tool(writer.token, "get_task", { id: "nope" })).failed, true);
	assert.equal((await mcp(writer.token, "tools/call", { name: "nope" })).json.error.code, -32602);

	// A removed key stops working at once.
	await admin(owner, (remote, ctx) => remote.removeKey({ id: writer.key.id }, ctx));
	assert.equal((await call("/tasks", writer.token)).status, 401);
	await admin(owner, (remote, ctx) => remote.removeAutomation({ id: saved.id }, ctx));
	assert.deepEqual((await call("/automations", reader.token)).json.data, []);
});

it("calls for its person when a session stops without handing over, and passes the answer on", async () => {
	const { task, state } = await start();
	const idle = (session: string, said: string) =>
		as(agent(session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
	const call = () => onTask("server", task, ({ read: now }) => [now.waiting.value, now.said.value]);
	const tokensOf = () => onTask("server", task, ({ read: now }) => now.tokens.value as number);
	const waitForTurn = async (afterTokens: number) => {
		for (let tries = 0; tries < 200; tries++) {
			if ((await tokensOf()) > afterTokens && (await call())[0] === true) return;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`faux turn never finished (tokens=${await tokensOf()}, after=${afterTokens})`);
	};

	// Let the builder's initial faux turn finish so its `spent` doesn't race with the assertions below.
	await waitForTurn(0);
	await onTask("server", task, ({ ops }, ctx) => ops.attend({ waiting: false, said: "" }, ctx));

	// A session of no task, or one that is not the task's to wait on, calls nobody.
	await idle(uuidv7(), "Hello?");
	assert.deepEqual(await call(), [false, ""]);

	// The builder ends its turn with a question: the task waits for its person, with the question.
	await idle(state.session, "Which payment provider should I use?");
	assert.deepEqual(await call(), [true, "Which payment provider should I use?"]);

	// The answer goes to the builder, and the task moves again. An agent can't answer for the person.
	await assert.rejects(onTask(agent(state.session), task, ({ edit }, ctx) => edit.reply({ text: "Any." }, ctx)));
	const beforeReply = await tokensOf();
	await onTask(owner, task, ({ edit }, ctx) => edit.reply({ text: "Stripe." }, ctx));
	assert.deepEqual(await call(), [false, ""]);
	// Wait for the reply's faux turn to finish before testing empty-said idle.
	await waitForTurn(beforeReply);

	// Waiting again, a model's next response shows the session is back at work.
	await idle(state.session, "");
	assert.deepEqual(await call(), [true, "The builder stopped without handing over a pull request."]);
	await as(agent(state.session), async (ctx) =>
		(await ctx.get(RocketRemote, {})).spent({ tokens: 10, micros: 0 }, ctx),
	);
	assert.equal((await call())[0], false);

	// Handed over: the builder ending its turn is as it should be; a reviewer that stops without a verdict is not.
	await idle(state.session, "Still thinking.");
	const beforeReview = await tokensOf();
	await done(state.session);
	assert.equal((await call())[0], false);
	await idle(state.session, "Done, over to the reviewer.");
	assert.equal((await call())[0], false);
	// Let the reviewer's faux turn finish before calling idle so its `spent` doesn't clear waiting afterwards.
	await waitForTurn(beforeReview);
	const reviewer = (await read(task)).reviewer;
	await idle(reviewer, "I could not check it out.");
	assert.deepEqual(await call(), [true, "The reviewer stopped without a verdict.\n\nI could not check it out."]);
	await review(reviewer, true);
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
			admin(owner, (remote, ctx) =>
				remote.setPushover({ user: "user-key", token, origin: "https://pi.example/" }, ctx),
			);
		const test = () =>
			admin(owner, (remote, ctx) => remote.testPushover({}, ctx)) as Promise<{ ok: boolean; message: string }>;
		assert.match((await test()).message, /not set up/);

		// A wrong token: Pushover's own words come back. The right one sends.
		await set("wrong");
		assert.match((await test()).message, /application token is invalid/);
		await set("app-token");
		assert.deepEqual(await test(), { ok: true, message: "Sent." });
		assert.equal((await arrived(2)).get("user"), "user-key");
		assert.equal(got[1]!.get("url"), "https://pi.example/?app=rocket.app");
		const seen = await admin(owner, async (remote, ctx) => {
			const watched = await remote.pushover.watch(ctx);
			const now = watched.value;
			await watched.stop();
			return now;
		});
		assert.equal(seen, true);

		// A builder's question, then a passed review: one notification each. The same question twice is told once.
		const { task, state } = await start();
		const idle = (said: string) =>
			as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
		await idle("Which provider?");
		await idle("Which provider?");
		let sent = await arrived(3);
		assert.equal(sent.get("title"), "Waiting on you: A retried webhook never charges twice.");
		assert.equal(sent.get("message"), "Which provider?");
		await done(state.session);
		await review((await read(task)).reviewer, true);
		sent = await arrived(4);
		assert.equal(sent.get("title"), "Ready to merge: A retried webhook never charges twice.");

		// Removed: nothing more is sent.
		await admin(owner, (remote, ctx) => remote.removePushover({}, ctx));
		assert.match((await test()).message, /not set up/);
		await assert.rejects(admin(agent(state.session), (remote, ctx) => remote.testPushover({}, ctx)));
	} finally {
		delete process.env.ROCKET_PUSHOVER_URL;
		pushover.close();
	}
});

it("ranks repositories by what is typed", () => {
	const order = (typed: string) =>
		["acme/shop-mobile", "acme/docs", "acme/shop", "other/workshop"]
			.map((name) => ({ name, score: rank(name, typed) }))
			.filter((row) => row.score >= 0)
			.sort((a, b) => a.score - b.score)
			.map((row) => row.name);
	assert.deepEqual(order("docs"), ["acme/docs"]);
	// The start of the repository's name beats the middle of another; letters in order still match.
	assert.deepEqual(order("shop"), ["acme/shop-mobile", "acme/shop", "other/workshop"]);
	assert.deepEqual(order("shp"), ["acme/shop-mobile", "acme/shop", "other/workshop"]);
	assert.deepEqual(order("ACME/D"), ["acme/docs"]);
	assert.deepEqual(order("zzz"), []);
	assert.equal(order("").length, 4);
});

it("says what a session is doing from its model's last response", () => {
	const call = (name: string, args: Record<string, unknown>) => ({ type: "toolCall", name, arguments: args });
	assert.equal(doingOf([{ type: "text", text: "Let me look.\nMore." }]), "Let me look.");
	assert.equal(
		doingOf([{ type: "text", text: "I will run it" }, call("bash", { command: "npm test\necho" })]),
		"Running npm test",
	);
	assert.equal(doingOf([call("read", { path: "src/a.ts" })]), "Reading src/a.ts");
	assert.equal(doingOf([call("edit", { file_path: "src/a.ts" })]), "Editing src/a.ts");
	assert.equal(doingOf([call("grep", { pattern: "charge" })]), "Searching charge");
	assert.equal(doingOf([call("rocket__task__done", { pr: "x" })]), "Handing the pull request over for review");
	assert.equal(doingOf([call("oddity", {})]), "Using oddity");
	assert.equal(doingOf([{ type: "thinking" }]), "");
	assert.equal(doingOf([call("bash", { command: "x".repeat(400) })]).length, "Running ".length + 120);
});

it("lists the next runs across the automations that are on", () => {
	const hour = 3_600_000;
	const base = { at: "09:00", zone: "UTC" } as const;
	const runs = upcomingOf(
		[
			{ ...base, id: "a", every: "hours", hours: 6, enabled: true, nextAt: 10 * hour },
			{ ...base, id: "b", every: "hours", hours: 4, enabled: true, nextAt: 11 * hour },
			{ ...base, id: "off", every: "hours", hours: 1, enabled: false, nextAt: hour },
		],
		4,
	);
	assert.deepEqual(
		runs.map((run) => [run.one.id, run.at / hour]),
		[
			["a", 10],
			["b", 11],
			["b", 15],
			["a", 16],
		],
	);
});

it("keeps what a session is doing on its task, without counting it as spending", async () => {
	const { task, state } = await start();
	const tell = (given: { tokens: number; micros: number; doing?: string }) =>
		as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).spent(given, ctx));
	const seen = () => onTask("server", task, ({ read: now }) => [now.doing.value, now.tokens.value]);
	await tell({ tokens: 100, micros: 5, doing: "Running npm test" });
	assert.deepEqual(await seen(), ["Running npm test", 100]);
	await tell({ tokens: 0, micros: 0, doing: "Editing src/a.ts" });
	assert.deepEqual(await seen(), ["Editing src/a.ts", 100]);
	await tell({ tokens: 10, micros: 0 });
	assert.deepEqual(await seen(), ["Editing src/a.ts", 110]);
});

it("asks about a pull request in one line of waits, however often its page comes back, and not once it ended", async () => {
	const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
	let asked = 0;
	const open = askAgain(
		async () => {
			asked += 1;
			return 1000;
		},
		() => true,
	);
	for (let back = 1; back <= 5; back++) {
		await new Promise((resolve) => setImmediate(resolve));
		open.look();
	}
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(asked, 6);
	await new Promise((resolve) => setTimeout(resolve, 1300));
	assert.equal(asked, 7);
	open.stop();
	let ended = 0;
	const merged = askAgain(
		async () => {
			ended += 1;
			return undefined;
		},
		() => true,
	);
	await settle();
	merged.look();
	await settle();
	assert.equal(ended, 1);
});

it("knows its version, whether another is newer, and how each install gets it", async () => {
	const { version } = JSON.parse(await readFile(new URL("../plugin.json", import.meta.url), "utf8"));
	assert.equal(VERSION, version);
	assert.equal(versionIn('{"version":"2.16.0"}'), "2.16.0");
	for (const odd of ['{"version":"<b>1"}', "{}", "null", "404: Not Found"]) assert.equal(versionIn(odd), undefined);
	assert.equal(isNewer("2.16.0", "2.9.9"), true);
	assert.equal(isNewer("3.0.0", "2.16.4"), true);
	assert.equal(isNewer("2.16.0", "2.16.0"), false);
	assert.equal(isNewer("2.15.9", "2.16.0"), false);
	const row = { source: "key", label: "git:x@v1", plugins: ["rocket"], pinned: false, update: null };
	assert.deepEqual(wayOf({ ...row, running: { kind: "git" } }), { kind: "press", source: "key" });
	const pinned = wayOf({ ...row, pinned: true, running: { kind: "git" } });
	assert.match(pinned.kind === "command" ? pinned.command : "", /plugin remove git:x@v1 && .*plugin install /);
	assert.equal(wayOf({ ...row, running: { kind: "dir" } }).kind, "command");
	assert.equal(wayOf(rocketIn([])).kind, "command");
});

it("does a quick task without a repository, a review or a merge: it comes back, and its person closes it", async () => {
	// No repository is a quick task's to leave out, never a built one's.
	await assert.rejects(start(""));
	const { task, state } = await start("", true);
	assert.equal(state.repository, "");
	const seen = () =>
		onTask("server", task, ({ read: now }) => [now.quick.value, now.status.value, now.waiting.value, now.said.value]);
	assert.deepEqual(await seen(), [true, "working", false, ""]);

	// Its turn over, it is its person's turn, with what it said; with nothing said, it is simply done.
	const idle = (said: string) =>
		as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
	await idle("Renamed the file.");
	assert.deepEqual(await seen(), [true, "working", true, "Renamed the file."]);
	await onTask(owner, task, ({ edit }, ctx) => edit.reply({ text: "And the import?" }, ctx));
	assert.equal((await seen())[2], false);
	await idle("");
	assert.deepEqual(await seen(), [true, "working", true, "Done."]);

	// Nothing to merge: its person closes it, and no agent can.
	await assert.rejects(onTask(agent(state.session), task, ({ edit }, ctx) => edit.merge({}, ctx)));
	await merge(task);
	assert.deepEqual(await seen(), [true, "merged", false, ""]);

	// A built task is not quick.
	const built = await start();
	assert.equal(await onTask("server", built.task, ({ read: now }) => now.quick.value), false);
});

it("gives a project's standing instructions to its tasks, whatever the repository's case, and to the owner alone to set", async () => {
	const brief = (task: string) => onTask("server", task, ({ ops }, ctx) => ops.brief({}, ctx));
	const before = await start("acme/shop");
	assert.equal(await brief(before.task), "");

	await admin(owner, (remote, ctx) =>
		remote.saveProject({ repository: "Acme/Shop", instructions: "  Run npm test before a pull request.  " }, ctx),
	);
	assert.equal(await brief(before.task), "Run npm test before a pull request.");
	// Another project's tasks get none of it; Scratch has its own.
	assert.equal(await brief((await start("acme/docs")).task), "");
	await admin(owner, (remote, ctx) => remote.saveProject({ repository: "", instructions: "Answer in a line." }, ctx));
	assert.equal(await brief((await start("", true)).task), "Answer in a line.");

	// Nobody but the owner sets them, and no agent reads them through a task.
	await assert.rejects(onTask(agent(before.state.session), before.task, ({ ops }, ctx) => ops.brief({}, ctx)));
	// Empty instructions take them away.
	await admin(owner, (remote, ctx) => remote.saveProject({ repository: "acme/shop", instructions: "" }, ctx));
	assert.equal(await brief(before.task), "");
});

it("groups a project's threads by status, derives concise subtitles, and detects active sessions", () => {
	const thread = (id: string, over: Partial<ThreadSummary> = {}): ThreadSummary & { readonly id: string } => ({
		id,
		status: "working",
		waiting: false,
		session: "sess-1",
		reviewer: "",
		doing: "",
		note: "",
		said: "",
		round: 0,
		quick: false,
		proof: [],
		...over,
	});
	const ready = thread("ready", {
		status: "ready",
		proof: [
			{
				by: "reviewer",
				at: 1,
				round: 1,
				pass: true,
				commit: "abc",
				checked: [],
				seen: [],
				untested: "",
				findings: "",
				github: [{ name: "test", state: "SUCCESS", url: "" }],
			},
		],
	});
	const working = thread("working", { status: "working", doing: "Running npm test" });
	const reviewing = thread("reviewing", { status: "reviewing", reviewer: "rev-1", round: 2 });
	const waiting = thread("waiting", { status: "working", waiting: true, said: "**Which** provider?\nMore details." });
	const stopped = thread("stopped", { status: "stopped", session: "", note: "Stopped by person." });
	const merged = thread("merged", { status: "merged", doing: "Old activity", note: "Old note" });

	const groups = projectThreadGroups([merged, stopped, waiting, reviewing, working, ready]);
	assert.deepEqual(
		groups.map((group) => [group.key, group.title, group.tasks.map((task) => task.id)]),
		[
			["ready", "Ready for review", ["ready"]],
			["working", "Working", ["reviewing", "working"]],
			["idle", "Idle", ["stopped", "waiting"]],
			["resolved", "Resolved", ["merged"]],
		],
	);
	// Empty groups are omitted.
	assert.deepEqual(
		projectThreadGroups([working]).map((group) => group.key),
		["working"],
	);

	assert.deepEqual(threadSubtitle(ready), { text: "Checks green · review passed", live: false });
	assert.deepEqual(threadSubtitle(working), { text: "Running npm test", live: true });
	assert.deepEqual(threadSubtitle(reviewing), { text: "In review · round 2", live: false });
	assert.deepEqual(threadSubtitle(waiting), { text: "Which provider?", live: false });
	assert.deepEqual(threadSubtitle(stopped), { text: "Stopped by person.", live: false });
	assert.equal(threadSubtitle(merged), null);

	assert.equal(hasActiveSession(working), true);
	assert.equal(hasActiveSession(reviewing), true);
	assert.equal(hasActiveSession(waiting), true);
	assert.equal(hasActiveSession(ready), false);
	assert.equal(hasActiveSession(stopped), false);
	assert.equal(hasActiveSession(merged), false);
	assert.equal(hasActiveSession(thread("no-session", { status: "working", session: "" })), false);
});

it("reads a task's pull request for whoever may read the task, and a quick task keeps one its agent named", async () => {
	const { task, state } = await start();
	const pull = () => onTask(owner, task, ({ read: now }, ctx) => now.pull({}, ctx));
	assert.deepEqual(await pull(), { kind: "none" });
	await done(state.session);
	await until(task, (now) => now.pr !== "");
	const seen = await pull();
	assert.equal(seen.kind, "read");
	if (seen.kind === "read") {
		assert.equal(seen.number, 7);
		assert.equal(seen.url, PR);
		assert.equal(seen.status, "open");
	}

	const quick = await start("acme/shop", true);
	await as(agent(quick.state.session), async (ctx) =>
		(await ctx.get(RocketRemote, {})).idle(
			{ said: "Opened https://github.com/other/repo/pull/1 and https://github.com/acme/shop/pull/9." },
			ctx,
		),
	);
	assert.equal((await read(quick.task)).pr, "https://github.com/acme/shop/pull/9");
});

const inboxCount = (who: PiRoamPrincipal) =>
	as(who, async (ctx) => {
		const ref = await ctx.get(RequestInbox, {});
		try {
			return await ref.count({}, ctx);
		} finally {
			ref.release();
		}
	});

const inboxActionable = (who: PiRoamPrincipal) =>
	as(who, async (ctx) => {
		const ref = await ctx.get(RequestInbox, {});
		try {
			return (await ref.actionablePage({ limit: 50 }, ctx)).rows;
		} finally {
			ref.release();
		}
	});

const inboxClosed = (who: PiRoamPrincipal) =>
	as(who, async (ctx) => {
		const ref = await ctx.get(RequestInbox, {});
		try {
			return (await ref.page({ closed: true, limit: 50 }, ctx)).rows;
		} finally {
			ref.release();
		}
	});

const answerRequest = (who: PiRoamPrincipal, request: RequestId, answer: unknown) =>
	as(who, async (ctx) => {
		const ref = await ctx.get(Request, { request });
		try {
			const respond = withTicks(ref, "respond");
			if (respond === undefined) throw new Error("not allowed to respond");
			return await respond.answer({ answer: answer as never }, ctx);
		} finally {
			ref.release();
		}
	});

const taskRequestOf = (task: string) => onTask("server", task, ({ read: now }) => now.request.value as string);

async function waitForRequest(task: string, excluding = ""): Promise<RequestId> {
	for (let tries = 0; tries < 200; tries++) {
		const req = await taskRequestOf(task);
		if (req !== "" && req !== excluding) return req as RequestId;
		await new Promise((r) => setTimeout(r, 25));
	}
	throw new Error(`the task never got a request (last=${await taskRequestOf(task)}, excluding=${excluding})`);
}

it("raises Pi Roam requests for questions, ready to merge, and stopped tasks, and settles them from the Inbox", async () => {
	const { task, state } = await start();
	const idle = (said: string) =>
		as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));

	// 1. Builder asks a question -> QuestionRequest raised in Pi Roam's Inbox.
	await idle("Which payment provider should I use?");
	const qReq = await waitForRequest(task);
	assert.notEqual(qReq, "");
	assert.equal(await inboxCount(owner), 1);
	const openRows = await inboxActionable(owner);
	assert.equal(openRows.length, 1);
	assert.equal(openRows[0]!.request, qReq);
	assert.equal(openRows[0]!.type, QuestionRequest.name);

	// Answering via Request.answer replies to the builder and closes qReq.
	await answerRequest(owner, qReq, { action: "reply", text: "Use Stripe." });
	for (let tries = 0; tries < 100 && (await taskRequestOf(task)) === qReq; tries++)
		await new Promise((r) => setTimeout(r, 30));
	assert.notEqual(await taskRequestOf(task), qReq);
	assert.ok((await inboxClosed(owner)).some((r) => r.request === qReq));

	// 2. Ready to merge -> MergeRequest raised with the hand-over report.
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const mReq1 = await waitForRequest(task, qReq);
	assert.notEqual(mReq1, "");
	const mergeRows = (await inboxActionable(owner)).filter((r) => r.request === mReq1);
	assert.equal(mergeRows.length, 1);
	assert.equal(mergeRows[0]!.type, MergeRequest.name);

	// Request changes -> builder resumes working with the person's feedback, request closes.
	await answerRequest(owner, mReq1, { action: "changes", text: "Handle null payloads." });
	await until(task, (s) => s.status === "working" && s.note === "Handle null payloads.");
	assert.ok((await inboxClosed(owner)).some((r) => r.request === mReq1));

	// 3. Ready again -> a new MergeRequest is raised; answering "merge" merges the task.
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const mReq2 = await waitForRequest(task, mReq1);
	assert.notEqual(mReq2, "");
	assert.notEqual(mReq2, mReq1);
	await answerRequest(owner, mReq2, { action: "merge" });
	await until(task, (s) => s.status === "merged");
	assert.equal(await taskRequestOf(task), "");
	assert.ok((await inboxClosed(owner)).some((r) => r.request === mReq2));
	// A racing second answer is refused by Pi Roam.
	await assert.rejects(answerRequest(owner, mReq2, { action: "merge" }));

	// 4. Stopped task -> StoppedRequest raised; replying resumes it.
	const second = await start();
	await onTask(owner, second.task, ({ edit }, ctx) => edit.stop({}, ctx));
	await until(second.task, (s) => s.status === "stopped");
	const sReq = await waitForRequest(second.task);
	assert.notEqual(sReq, "");
	assert.ok((await inboxActionable(owner)).some((r) => r.request === sReq && r.type === StoppedRequest.name));
	await answerRequest(owner, sReq, { action: "reply", text: "Try again." });
	await until(second.task, (s) => s.status === "working");
	assert.ok((await inboxClosed(owner)).some((r) => r.request === sReq));
});

it("refuses viewers from seeing or answering task requests, and lets editors answer", async () => {
	const ada = await person(t, { name: "Ada", in: [pi], role: viewer }, context);
	const ben = await person(t, { name: "Ben", in: [pi], role: editor }, context);
	const { task, state } = await start();
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const req = await waitForRequest(task);
	assert.notEqual(req, "");

	// Viewer never sees the request in their Inbox and cannot read or answer it.
	assert.equal(await inboxCount(ada), 0);
	assert.deepEqual(await inboxActionable(ada), []);
	await assert.rejects(
		as(ada, async (ctx) => {
			const ref = await ctx.get(Request, { request: req });
			try {
				const view = withTicks(ref, "view");
				if (view === undefined) throw new Error("no view tick");
				await view.read({}, ctx);
			} finally {
				ref.release();
			}
		}),
	);
	await assert.rejects(answerRequest(ada, req, { action: "merge" }));

	// Editor sees it and can merge from the Inbox.
	assert.equal(await inboxCount(ben), 1);
	await answerRequest(ben, req, { action: "merge" });
	await until(task, (s) => s.status === "merged");
	assert.equal(await inboxCount(ben), 0);
	assert.equal(await inboxCount(owner), 0);
});

it("clears task.request when dealt with elsewhere and confirms server-raised requests cannot be withdrawn by callers", async () => {
	const { task, state } = await start();
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const req = await waitForRequest(task);
	assert.notEqual(req, "");

	// Pi Roam 1.11.0 does not allow a person to withdraw a plugin-raised request (only the asker may withdraw).
	await assert.rejects(
		as(owner, async (ctx) => {
			const ref = await ctx.get(Request, { request: req });
			try {
				const ask = withTicks(ref, "ask");
				if (ask === undefined) throw new Error("no ask tick");
				await ask.withdraw({}, ctx);
			} finally {
				ref.release();
			}
		}),
	);

	// Merging directly via TaskKind (e.g. HTTP API or MCP) clears task.request immediately.
	await merge(task);
	assert.equal((await read(task)).status, "merged");
	assert.equal(await taskRequestOf(task), "");
});

it("does not duplicate requests across a server restart and still settles after restart", async () => {
	const { task, state } = await start();
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const reqBefore = await waitForRequest(task);
	assert.notEqual(reqBefore, "");
	assert.equal(await inboxCount(owner), 1);

	// Restart the server in place on the same data directory.
	t = await t.restart(context);
	owner = await machineOwner(t, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

	// Wait a beat for startup reconciliation, then verify still exactly one request with the same id.
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(await taskRequestOf(task), reqBefore);
	assert.equal(await inboxCount(owner), 1);

	// Answering it after restart still merges the task cleanly.
	await answerRequest(owner, reqBefore, { action: "merge" });
	await until(task, (s) => s.status === "merged");
	assert.equal(await inboxCount(owner), 0);
});

const readRequest = (who: PiRoamPrincipal, request: RequestId) =>
	as(who, async (ctx) => {
		const ref = await ctx.get(Request, { request });
		try {
			const view = withTicks(ref, "view");
			if (view === undefined) throw new Error("no view tick");
			return await view.read({}, ctx);
		} finally {
			ref.release();
		}
	});

it("raises a new request when question text or merge note changes, and not when unchanged", async () => {
	const { task, state } = await start();
	const idle = (said: string) =>
		as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));

	await idle("First question?");
	const q1 = await waitForRequest(task);
	assert.notEqual(q1, "");
	assert.equal(((await readRequest(owner, q1)).input as { said: string }).said, "First question?");

	// Repeating the exact same question does not raise a second request.
	await idle("First question?");
	assert.equal(await taskRequestOf(task), q1);

	// A different question raises a new request with the new text.
	await idle("Second question?");
	const q2 = await waitForRequest(task, q1);
	assert.notEqual(q2, "");
	assert.notEqual(q2, q1);
	assert.equal(((await readRequest(owner, q2)).input as { said: string }).said, "Second question?");

	// Ready to merge: updating the note while ready raises a new MergeRequest with the new note.
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const m1 = await waitForRequest(task, q2);
	assert.notEqual(m1, "");
	await onTask("server", task, ({ ops }, ctx) => ops.set({ note: "Updated review note." }, ctx));
	const m2 = await waitForRequest(task, m1);
	assert.notEqual(m2, "");
	assert.notEqual(m2, m1);
	assert.equal(((await readRequest(owner, m2)).input as { note: string }).note, "Updated review note.");

	// Unchanged across restart: still the exact same request id.
	t = await t.restart(context);
	owner = await machineOwner(t, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(await taskRequestOf(task), m2);
});

it("re-raises with the error and the person's text when applying a reply or request-changes answer fails", async () => {
	const { task, state } = await start();
	const idle = (said: string) =>
		as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
	// Let the initial scripted turn finish so its `spent` does not clear `waiting` mid-test.
	for (let i = 0; i < 100 && !(await onTask("server", task, ({ read: now }) => now.waiting.value as boolean)); i++)
		await new Promise((r) => setTimeout(r, 30));

	// 1. Failing reply on a waiting task: point session to a nonexistent session id so tell() throws.
	await idle("Which database should I use?");
	const q1 = await waitForRequest(task);
	assert.notEqual(q1, "");
	await onTask("server", task, ({ ops }, ctx) => ops.set({ session: uuidv7() }, ctx));
	await answerRequest(owner, q1, { action: "reply", text: "Use Postgres with pgvector." });

	const q2 = await waitForRequest(task, q1);
	assert.notEqual(q2, "", "a new QuestionRequest should be raised after reply fails");
	const q2View = await readRequest(owner, q2);
	assert.match(String((q2View.input as { said: string }).said), /Could not send your reply/i);
	assert.match(String((q2View.input as { said: string }).said), /Use Postgres with pgvector\./);

	// 2. Failing requestChanges on a ready task: restore session, move to ready, break session, answer "changes".
	await onTask("server", task, ({ ops }, ctx) => ops.set({ session: state.session }, ctx));
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const m1 = await waitForRequest(task, q2);
	assert.notEqual(m1, "");
	await onTask("server", task, ({ ops }, ctx) => ops.set({ session: uuidv7() }, ctx));
	await answerRequest(owner, m1, { action: "changes", text: "Rename foo to bar." });

	const m2 = await waitForRequest(task, m1);
	assert.notEqual(m2, "", "a new MergeRequest should be raised after requestChanges fails");
	const m2View = await readRequest(owner, m2);
	assert.match(String((m2View.input as { note: string }).note), /Could not request changes/i);
	assert.match(String((m2View.input as { note: string }).note), /Rename foo to bar\./);
});

it("leaves out dead Rocket requests from Rocket's Inbox and count while keeping other plugins' requests and paging accurately", async () => {
	const { task, state } = await start();
	const idle = (said: string) =>
		as(agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));

	// Builder asks a question, then moves on without answering it (done -> review pass).
	await idle("Dead question?");
	const deadQ = await waitForRequest(task);
	assert.notEqual(deadQ, "");
	await done(state.session);
	await review((await read(task)).reviewer, true);
	await until(task, (s) => s.status === "ready");
	const liveMerge = await waitForRequest(task, deadQ);
	assert.notEqual(liveMerge, "");

	// Also raise a non-Rocket Pi Roam Question request: Rocket's filter must keep it.
	const otherReq = await asServer(async (ctx) => {
		const raised = await raiseAsServer(
			await ctx.get(Things, {}),
			Question,
			{
				workspace: pi,
				input: { question: "From another plugin?", choices: ["Yes", "No"] },
				why: "Other plugin",
				by: { kind: "person", person: owner.person },
				key: "other-plugin-q",
			},
			ctx,
		);
		return raised.request;
	});

	const fetchPage = (after: RequestId | undefined, limit: number) =>
		as(owner, async (ctx) => {
			const ref = await ctx.get(RequestInbox, {});
			try {
				return await ref.actionablePage({ limit, ...(after === undefined ? {} : { after }) }, ctx);
			} finally {
				ref.release();
			}
		});

	// While task is ready: raw Pi Roam Inbox has 3 (deadQ + liveMerge + otherReq), Rocket's live count is 2.
	assert.equal(await inboxCount(owner), 3);
	const liveReady = new Map<string, string>([[task, liveMerge]]);
	const keepReady = (row: Parameters<typeof isLiveWaitingRow>[0]) => isLiveWaitingRow(row, pi, liveReady);
	assert.equal(await countLiveWaiting(fetchPage, keepReady), 2);
	// Paging with limit=1 skips deadQ cleanly across pages and returns [otherReq], then [liveMerge] with no dangling next.
	const p1 = await collectLivePage(fetchPage, keepReady, 1);
	assert.equal(p1?.rows.length, 1);
	assert.equal(p1?.rows[0]?.request, otherReq);
	assert.notEqual(p1?.next, undefined);
	const p2 = await collectLivePage(fetchPage, keepReady, 1, p1?.next);
	assert.equal(p2?.rows.length, 1);
	assert.equal(p2?.rows[0]?.request, liveMerge);
	assert.equal(p2?.next, undefined);

	// After merge: deadQ is still open in Pi Roam, but Rocket's live count drops to 1 (only otherReq), 0 for Rocket tasks.
	await answerRequest(owner, liveMerge, { action: "merge" });
	await until(task, (s) => s.status === "merged");
	const liveMerged = new Map<string, string>();
	const keepMerged = (row: Parameters<typeof isLiveWaitingRow>[0]) => isLiveWaitingRow(row, pi, liveMerged);
	assert.equal(await countLiveWaiting(fetchPage, keepMerged), 1);
	const afterMerge = await collectLivePage(fetchPage, keepMerged, 10);
	assert.deepEqual(
		afterMerge?.rows.map((r) => r.request),
		[otherReq],
	);
});
