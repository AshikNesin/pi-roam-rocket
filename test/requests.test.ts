// Pi Roam requests and Inbox integration tests: raising, settling, editor/viewer permissions, restart idempotency,
// content-change re-raising, failure preservation, and live Inbox pagination filtering.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	editor,
	Question,
	Request,
	type RequestId,
	RequestInbox,
	uuidv7,
	viewer,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { MergeRequest, QuestionRequest, RocketRemote, StoppedRequest } from "../src/contract.ts";
import { collectLivePage, countLiveWaiting, isLiveWaitingRow } from "../src/domain/inbox-filter.ts";
import { cleanFixtures, type FixtureDirs, prepareFixtures, RocketHarness } from "./harness.ts";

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

it("raises Pi Roam requests for questions, ready to merge, and stopped tasks, and settles them from the Inbox", async () => {
	const { task, state } = await h.start();
	const idle = (said: string) =>
		h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));

	// 1. Builder asks a question -> QuestionRequest raised in Pi Roam's Inbox.
	await idle("Which payment provider should I use?");
	const qReq = await h.waitForRequest(task);
	assert.notEqual(qReq, "");
	assert.equal(await h.inboxCount(h.owner), 1);
	const openRows = await h.inboxActionable(h.owner);
	assert.equal(openRows.length, 1);
	assert.equal(openRows[0]!.request, qReq);
	assert.equal(openRows[0]!.type, QuestionRequest.name);

	await h.answerRequest(h.owner, qReq, { action: "reply", text: "Use Stripe." });
	for (let tries = 0; tries < 100 && (await h.taskRequestOf(task)) === qReq; tries++)
		await new Promise((r) => setTimeout(r, 30));
	assert.notEqual(await h.taskRequestOf(task), qReq);
	assert.ok((await h.inboxClosed(h.owner)).some((r) => r.request === qReq));

	// 2. Ready to merge -> MergeRequest raised with the hand-over report.
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const mReq1 = await h.waitForRequest(task, qReq);
	assert.notEqual(mReq1, "");
	const mergeRows = (await h.inboxActionable(h.owner)).filter((r) => r.request === mReq1);
	assert.equal(mergeRows.length, 1);
	assert.equal(mergeRows[0]!.type, MergeRequest.name);

	// Request changes -> builder resumes working with the person's feedback, request closes.
	await h.answerRequest(h.owner, mReq1, { action: "changes", text: "Handle null payloads." });
	await h.until(task, (s) => s.status === "working" && s.note === "Handle null payloads.");
	assert.ok((await h.inboxClosed(h.owner)).some((r) => r.request === mReq1));

	// 3. Ready again -> a new MergeRequest is raised; answering "merge" merges the task.
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const mReq2 = await h.waitForRequest(task, mReq1);
	assert.notEqual(mReq2, "");
	assert.notEqual(mReq2, mReq1);
	await h.answerRequest(h.owner, mReq2, { action: "merge" });
	await h.until(task, (s) => s.status === "merged");
	assert.equal(await h.taskRequestOf(task), "");
	assert.ok((await h.inboxClosed(h.owner)).some((r) => r.request === mReq2));
	await assert.rejects(h.answerRequest(h.owner, mReq2, { action: "merge" }));

	// 4. Stopped task -> StoppedRequest raised; replying resumes it.
	const second = await h.start();
	await h.onTask(h.owner, second.task, ({ edit }, ctx) => edit.stop({}, ctx));
	await h.until(second.task, (s) => s.status === "stopped");
	const sReq = await h.waitForRequest(second.task);
	assert.notEqual(sReq, "");
	assert.ok((await h.inboxActionable(h.owner)).some((r) => r.request === sReq && r.type === StoppedRequest.name));
	await h.answerRequest(h.owner, sReq, { action: "reply", text: "Try again." });
	await h.until(second.task, (s) => s.status === "working");
	assert.ok((await h.inboxClosed(h.owner)).some((r) => r.request === sReq));
});

it("refuses viewers from seeing or answering task requests, and lets editors answer", async () => {
	const ada = await person(h.server, { name: "Ada", in: [h.pi], role: viewer }, context);
	const ben = await person(h.server, { name: "Ben", in: [h.pi], role: editor }, context);
	const { task, state } = await h.start();
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const req = await h.waitForRequest(task);
	assert.notEqual(req, "");

	assert.equal(await h.inboxCount(ada), 0);
	assert.deepEqual(await h.inboxActionable(ada), []);
	await assert.rejects(
		h.as(ada, async (ctx) => {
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
	await assert.rejects(h.answerRequest(ada, req, { action: "merge" }));

	assert.equal(await h.inboxCount(ben), 1);
	await h.answerRequest(ben, req, { action: "merge" });
	await h.until(task, (s) => s.status === "merged");
	assert.equal(await h.inboxCount(ben), 0);
	assert.equal(await h.inboxCount(h.owner), 0);
});

it("clears task.request when dealt with elsewhere and confirms server-raised requests cannot be withdrawn by callers", async () => {
	const { task, state } = await h.start();
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const req = await h.waitForRequest(task);
	assert.notEqual(req, "");

	await assert.rejects(
		h.as(h.owner, async (ctx) => {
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

	await h.merge(task);
	assert.equal((await h.read(task)).status, "merged");
	assert.equal(await h.taskRequestOf(task), "");
});

it("does not duplicate requests across a server restart and still settles after restart", async () => {
	const { task, state } = await h.start();
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const reqBefore = await h.waitForRequest(task);
	assert.notEqual(reqBefore, "");
	assert.equal(await h.inboxCount(h.owner), 1);

	await h.restart();
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(await h.taskRequestOf(task), reqBefore);
	assert.equal(await h.inboxCount(h.owner), 1);

	await h.answerRequest(h.owner, reqBefore, { action: "merge" });
	await h.until(task, (s) => s.status === "merged");
	assert.equal(await h.inboxCount(h.owner), 0);
});

it("raises a new request when question text or merge note changes, and not when unchanged", async () => {
	const { task, state } = await h.start();
	const idle = (said: string) =>
		h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));

	await idle("First question?");
	const q1 = await h.waitForRequest(task);
	assert.notEqual(q1, "");
	assert.equal(((await h.readRequest(h.owner, q1)).input as { said: string }).said, "First question?");

	await idle("First question?");
	assert.equal(await h.taskRequestOf(task), q1);

	await idle("Second question?");
	const q2 = await h.waitForRequest(task, q1);
	assert.notEqual(q2, "");
	assert.notEqual(q2, q1);
	assert.equal(((await h.readRequest(h.owner, q2)).input as { said: string }).said, "Second question?");

	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const m1 = await h.waitForRequest(task, q2);
	assert.notEqual(m1, "");
	await h.onTask("server", task, ({ ops }, ctx) => ops.set({ note: "Updated review note." }, ctx));
	const m2 = await h.waitForRequest(task, m1);
	assert.notEqual(m2, "");
	assert.notEqual(m2, m1);
	assert.equal(((await h.readRequest(h.owner, m2)).input as { note: string }).note, "Updated review note.");

	await h.restart();
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(await h.taskRequestOf(task), m2);
});

it("re-raises with the error and the person's text when applying a reply or request-changes answer fails", async () => {
	const { task, state } = await h.start();
	const idle = (said: string) =>
		h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));
	for (let i = 0; i < 100 && !(await h.onTask("server", task, ({ read: now }) => now.waiting.value as boolean)); i++)
		await new Promise((r) => setTimeout(r, 30));

	await idle("Which database should I use?");
	const q1 = await h.waitForRequest(task);
	assert.notEqual(q1, "");
	await h.onTask("server", task, ({ ops }, ctx) => ops.set({ session: uuidv7() }, ctx));
	await h.answerRequest(h.owner, q1, { action: "reply", text: "Use Postgres with pgvector." });

	const q2 = await h.waitForRequest(task, q1);
	assert.notEqual(q2, "", "a new QuestionRequest should be raised after reply fails");
	const q2View = await h.readRequest(h.owner, q2);
	assert.match(String((q2View.input as { said: string }).said), /Could not send your reply/i);
	assert.match(String((q2View.input as { said: string }).said), /Use Postgres with pgvector\./);

	await h.onTask("server", task, ({ ops }, ctx) => ops.set({ session: state.session }, ctx));
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const m1 = await h.waitForRequest(task, q2);
	assert.notEqual(m1, "");
	await h.onTask("server", task, ({ ops }, ctx) => ops.set({ session: uuidv7() }, ctx));
	await h.answerRequest(h.owner, m1, { action: "changes", text: "Rename foo to bar." });

	const m2 = await h.waitForRequest(task, m1);
	assert.notEqual(m2, "", "a new MergeRequest should be raised after requestChanges fails");
	const m2View = await h.readRequest(h.owner, m2);
	assert.match(String((m2View.input as { note: string }).note), /Could not request changes/i);
	assert.match(String((m2View.input as { note: string }).note), /Rename foo to bar\./);
});

it("leaves out dead Rocket requests from Rocket's Inbox and count while keeping other plugins' requests and paging accurately", async () => {
	const { task, state } = await h.start();
	const idle = (said: string) =>
		h.as(h.agent(state.session), async (ctx) => (await ctx.get(RocketRemote, {})).idle({ said }, ctx));

	await idle("Dead question?");
	const deadQ = await h.waitForRequest(task);
	assert.notEqual(deadQ, "");
	await h.done(state.session);
	await h.review((await h.read(task)).reviewer, true);
	await h.until(task, (s) => s.status === "ready");
	const liveMerge = await h.waitForRequest(task, deadQ);
	assert.notEqual(liveMerge, "");

	const otherReq = await h.asServer(async (ctx) => {
		const raised = await raiseAsServer(
			await ctx.get(Things, {}),
			Question,
			{
				workspace: h.pi,
				input: { question: "From another plugin?", choices: ["Yes", "No"] },
				why: "Other plugin",
				by: { kind: "person", person: h.owner.person },
				key: "other-plugin-q",
			},
			ctx,
		);
		return raised.request;
	});

	const fetchPage = (after: RequestId | undefined, limit: number) =>
		h.as(h.owner, async (ctx) => {
			const ref = await ctx.get(RequestInbox, {});
			try {
				return await ref.actionablePage({ limit, ...(after === undefined ? {} : { after }) }, ctx);
			} finally {
				ref.release();
			}
		});

	assert.equal(await h.inboxCount(h.owner), 3);
	const liveReady = new Map<string, string>([[task, liveMerge]]);
	const keepReady = (row: Parameters<typeof isLiveWaitingRow>[0]) => isLiveWaitingRow(row, h.pi, liveReady);
	assert.equal(await countLiveWaiting(fetchPage, keepReady), 2);

	const p1 = await collectLivePage(fetchPage, keepReady, 1);
	assert.equal(p1?.rows.length, 1);
	assert.equal(p1?.rows[0]?.request, otherReq);
	assert.notEqual(p1?.next, undefined);
	const p2 = await collectLivePage(fetchPage, keepReady, 1, p1?.next);
	assert.equal(p2?.rows.length, 1);
	assert.equal(p2?.rows[0]?.request, liveMerge);
	assert.equal(p2?.next, undefined);

	await h.answerRequest(h.owner, liveMerge, { action: "merge" });
	await h.until(task, (s) => s.status === "merged");
	const liveMerged = new Map<string, string>();
	const keepMerged = (row: Parameters<typeof isLiveWaitingRow>[0]) => isLiveWaitingRow(row, h.pi, liveMerged);
	assert.equal(await countLiveWaiting(fetchPage, keepMerged), 1);
	const afterMerge = await collectLivePage(fetchPage, keepMerged, 10);
	assert.deepEqual(
		afterMerge?.rows.map((r) => r.request),
		[otherReq],
	);
});
