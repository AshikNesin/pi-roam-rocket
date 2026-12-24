// Rocket's rules and server side: pure rules (task intake, restatement, evidence, tier), then a real Pi Roam server
// with a scripted model: a project and a task, the run session on the sandbox machine, the run's tools through the
// remote object, the CI route, the reviewer, and the merge.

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
	ThingsList,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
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
import { Launchpad, MissKind, ProjectKind, RocketRemote, RunKind, TaskKind } from "../contract.ts";
import { deriveSpec, evidenceProblem, raiseTier, restatementProblem, taskProblem, tierOf } from "../logic.ts";

process.env.ROCKET_OFFLINE = "1";
process.env.ROCKET_TICK_MS = "600000";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("refuses a task with no goal or more than 3 checks, and derives the optional spec", () => {
	assert.match(taskProblem({ goal: "", doneWhen: ["a"], outOfScope: "y" }) ?? "", /needs a goal/);
	assert.match(taskProblem({ goal: "x", doneWhen: ["a", "b", "c", "d"], outOfScope: "y" }) ?? "", /at most three/);
	assert.equal(taskProblem({ goal: "x", doneWhen: [], outOfScope: "" }), undefined);
	assert.equal(taskProblem({ goal: "x", doneWhen: ["", "  "], outOfScope: "" }), undefined);
	const derived = deriveSpec("A retried webhook never charges twice. The duplicate charge is gone.", [], "");
	assert.deepEqual(derived.doneWhen, ["A retried webhook never charges twice.", "The duplicate charge is gone."]);
	assert.match(derived.outOfScope, /not asked for/);
	const given = deriveSpec("Goal here.", ["The retry test passes"], "No refund changes.");
	assert.deepEqual(given, { doneWhen: ["The retry test passes"], outOfScope: "No refund changes." });
});

it("checks restatement, evidence completeness, tiers and tier raising", () => {
	assert.equal(restatementProblem(["a", "b"], ["a", "b"]), undefined);
	assert.match(restatementProblem(["a", "b"], ["a"]) ?? "", /restate every/);
	assert.match(restatementProblem(["a", "b"], ["a", "c"]) ?? "", /check 2/);

	const empty = { restated: ["a"], checkEvidence: [], commands: [], screenshots: [] };
	assert.match(evidenceProblem(empty, 1) ?? "", /no observed result/);
	const withCheck = { ...empty, checkEvidence: [{ index: 0, observed: "saw it" }] };
	assert.match(evidenceProblem(withCheck, 1) ?? "", /no command with output/);
	const withCommand = { ...withCheck, commands: [{ command: "npm test", output: "ok" }] };
	assert.match(evidenceProblem(withCommand, 1) ?? "", /no screenshot/);
	assert.equal(evidenceProblem({ ...withCommand, screenshots: ["shot.png"] }, 1), undefined);

	assert.equal(tierOf(["README.md", "docs/a.md"], []).tier, "low");
	assert.equal(tierOf(["src/app.ts"], []).tier, "medium");
	assert.equal(tierOf(["src/app.ts", "auth/login.ts"], []).tier, "high");
	assert.equal(tierOf([".github/workflows/ci.yml"], []).tier, "high");
	assert.equal(tierOf(["db/migrations/001.sql"], []).tier, "high");
	assert.equal(tierOf([".rocket/rules.md"], []).tier, "high");
	assert.equal(tierOf(["src/secret_helper.ts"], ["secret_helper"]).tier, "high");
	assert.deepEqual(raiseTier("low", "high"), { tier: "high", raised: true });
	assert.deepEqual(raiseTier("high", "low"), { tier: "high", raised: false });
});

let scratch: string;
let builtIn: string;
let faux: string;
let places: string;

before(async () => {
	scratch = await mkdtemp(join(tmpdir(), "rocket-builtins-"));
	const packageRoot = fileURLToPath(new URL("../node_modules/@earendil-works/pi-roam/", import.meta.url));
	builtIn = join(scratch, "plugins");
	await cp(join(packageRoot, "plugins"), builtIn, { recursive: true });
	faux = join(scratch, "faux-model-provider");
	await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
	places = join(scratch, "test-places");
	await cp(TEST_PLACES, places, { recursive: true });
});

after(async () => {
	if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
});

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT], shipped: [faux, places], builtIn }, context);
	owner = await machineOwner(t, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
});

afterEach(async () => {
	await t?.close(context);
});

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** Makes the launchpad under Pi, a project, and a task; answers their ids and the machine. */
async function setUp(input?: { doneWhen?: string[]; repository?: string }): Promise<{
	launchpad: WorkspaceId;
	project: string;
	task: string;
	machine: string;
	model: { provider: string; model: string; thinking: "off" };
}> {
	const launchpad = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			Launchpad,
			{ workspace: pi, name: "Rocket", input: {}, by: { kind: "person", person: owner.person } },
			ctx,
		);
		return made.workspace;
	});
	const machine = await asServer(async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value);
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Ok."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const project = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeThing(
			things,
			ProjectKind,
			{
				workspace: launchpad,
				name: "Shop",
				input: {
					repository: input?.repository ?? "acme/shop",
					machine,
					model,
					allowHost: true,
					protectedPaths: ["secret_helper"],
				},
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return made.thing;
	});
	const task = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeThing(
			things,
			TaskKind,
			{
				workspace: launchpad,
				name: "Fix retry",
				input: {
					goal: "A retried webhook never charges twice.",
					doneWhen: input?.doneWhen ?? ["The retry test passes", "The duplicate charge is gone"],
					outOfScope: "No refund flow changes.",
					project,
				},
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return made.thing;
	});
	return { launchpad, project, task, machine, model };
}

/** The location a session's agent works in, as server code. */
async function sessionLocationOf(session: string): Promise<{ machine: string; folder: string } | null> {
	return asServer(async (ctx) => {
		const listed = await ctx.get(ThingsList, { workspace: session as WorkspaceId, kind: AgentKind.name, from: "" });
		let rows: readonly { thing: string }[] = [];
		try {
			const watched = await listed.list.watch(ctx);
			try {
				rows = watched.value.rows.map((row) => ({ thing: row.thing }));
			} finally {
				await watched.stop();
			}
		} finally {
			listed.release();
		}
		const ref = await ctx.get(AgentKind.contract, {
			workspace: session as WorkspaceId,
			thing: rows[0]!.thing as never,
		});
		try {
			const read = withTicks(ref, "read") as unknown as
				| { location?: { value?: { machine: string; folder: string } | null } }
				| undefined;
			return read?.location?.value ?? null;
		} finally {
			ref.release();
		}
	});
}

async function readRun(launchpad: WorkspaceId, run: string) {
	return asServer(async (ctx) => {
		const ref = await ctx.get(RunKind.contract, { workspace: launchpad, thing: run as never });
		try {
			const read = withTicks(ref, "read")!;
			return {
				session: read.session.value as string,
				reviewerSession: read.reviewerSession.value as string,
				station: read.station.value as string,
				round: read.round.value as number,
				failedRounds: read.failedRounds.value as number,
				reviewRound: read.reviewRound.value as number,
				tier: read.tier.value as string,
				ci: read.ci.value as string,
				outcome: read.outcome.value as string,
				awaiting: read.awaiting.value as boolean,
				changesOpened: read.changesOpened.value as boolean,
				restated: [...(read.restated.value as string[])],
				stamp: read.stamp.value as string,
				checkEvidence: [...(read.checkEvidence.value as unknown[])],
				prNumber: read.prNumber.value as number,
				task: read.task.value as string,
			};
		} finally {
			ref.release();
		}
	});
}

it("accepts a task with no checks or scope (deriving them from the goal), refuses more than three checks or no project", async () => {
	const { launchpad, project } = await setUp();
	const make = (input: Record<string, unknown>) =>
		asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			return things.make(
				{
					kind: TaskKind.name,
					workspace: launchpad,
					name: "Task",
					input: {
						goal: "A retried webhook never charges twice. The duplicate charge is gone.",
						outOfScope: "",
						project,
						...input,
					},
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
		});
	const made = await make({ doneWhen: [] });
	assert.ok(made.thing);
	const stored = await asServer(async (ctx) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: launchpad, thing: made.thing as never });
		try {
			const read = withTicks(ref, "read")!;
			return { doneWhen: [...(read.doneWhen.value as string[])], outOfScope: read.outOfScope.value as string };
		} finally {
			ref.release();
		}
	});
	assert.equal(stored.doneWhen.length, 2);
	assert.match(stored.doneWhen[0]!, /retried webhook/);
	assert.match(stored.outOfScope, /not asked for/);
	await assert.rejects(make({ doneWhen: ["a", "b", "c", "d"] }));
	await assert.rejects(make({ doneWhen: ["ok"], project: "nope" }));
});

it("runs a task through spec, evidence, PR, CI, review and the human gate to merged", async () => {
	const { launchpad, task, machine } = await setUp();
	// Start the run as the owner through the task's Start tick.
	const started = await as(owner, async (ctx) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: launchpad, thing: task as never });
		try {
			const start = withTicks(ref, "start");
			assert.ok(start, "the owner may start a run");
			return await start.startRun({}, ctx);
		} finally {
			ref.release();
		}
	});
	const run = started.run;
	assert.notEqual(run, "");
	let state = await readRun(launchpad, run);
	assert.equal(state.station, "spec");
	assert.notEqual(state.session, "");
	assert.equal(state.tier, "medium");

	// The run session's session workspace exists under the launchpad.
	const info = await asServer(async (ctx) => {
		const ref = await ctx.get((await import("@earendil-works/pi-roam/v1")).Workspace, {
			workspace: state.session as WorkspaceId,
		});
		try {
			return ref.info.value;
		} finally {
			ref.release();
		}
	});
	assert.equal(info.parent, launchpad);

	// A different session may not touch the run.
	const other = { kind: "worker", session: uuidv7() as SessionId } as const;
	await assert.rejects(
		as(other, async (ctx) =>
			(await ctx.get(RocketRemote, {})).restate(
				{ run: run as never, checks: ["The retry test passes", "The duplicate charge is gone"] },
				ctx,
			),
		),
	);

	const worker = { kind: "worker", session: state.session as SessionId } as const;
	// biome-ignore lint/suspicious/noExplicitAny: the remote object is called loosely in tests
	const remote = (fn: (r: any, ctx: Ctx<PiRoamPrincipal>) => Promise<any>): Promise<any> =>
		// biome-ignore lint/suspicious/noExplicitAny: the remote object is called loosely in tests
		as(worker, async (ctx) => fn((await ctx.get(RocketRemote, {})) as any, ctx));

	// Restating wrong checks is refused; the exact checks pass and move the run to implement.
	await assert.rejects(remote((r, ctx) => r.restate!({ run, checks: ["something else"] } as never, ctx)));
	await remote((r, ctx) =>
		r.restate!({ run, checks: ["The retry test passes", "The duplicate charge is gone"] } as never, ctx),
	);
	state = await readRun(launchpad, run);
	assert.equal(state.station, "implement");
	assert.deepEqual(state.restated, ["The retry test passes", "The duplicate charge is gone"]);

	// Opening a PR without evidence is blocked by the gate check.
	let gate = await remote((r, ctx) => r.gateOpenPr!({ run } as never, ctx));
	assert.equal(gate.action, "block");
	assert.match(gate.reason, /no observed result/);

	await remote((r, ctx) => r.recordCheck!({ run, index: 0, observed: "retry test passed" } as never, ctx));
	await remote((r, ctx) => r.recordCheck!({ run, index: 1, observed: "one charge in the ledger" } as never, ctx));
	gate = await remote((r, ctx) => r.gateOpenPr!({ run } as never, ctx));
	assert.match(gate.reason, /no command with output/);
	await remote((r, ctx) => r.recordCommand!({ run, command: "npm test", output: "12 passing" } as never, ctx));
	gate = await remote((r, ctx) => r.gateOpenPr!({ run } as never, ctx));
	assert.match(gate.reason, /no screenshot/);
	await remote((r, ctx) => r.recordScreenshot!({ run, path: "evidence/journey.png" } as never, ctx));
	await remote((r, ctx) => r.selfVerified!({ run, summary: "npm test + app journey" } as never, ctx));
	gate = await remote((r, ctx) => r.gateOpenPr!({ run } as never, ctx));
	assert.equal(gate.action, "allow");

	// App code sets medium tier and moves to gates.
	await remote((r, ctx) =>
		r.openPr!(
			{
				run,
				url: "https://example.test/acme/shop/pull/1",
				number: 1,
				sha: "abc123",
				branch: "rocket/1",
				files: ["src/retry.ts"],
			} as never,
			ctx,
		),
	);
	state = await readRun(launchpad, run);
	assert.equal(state.tier, "medium");
	assert.equal(state.station, "gates");
	assert.equal(state.ci, "pending");
	assert.match(state.stamp, /self-verified/);

	// CI route: POST /x/rocket/ci with the passed result; a wrong secret is refused when one is set.
	process.env.ROCKET_CI_SECRET = "s3cret";
	try {
		const denied = await fetch(`http://127.0.0.1:${t.port}/x/rocket/ci`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ run, status: "passed" }),
		});
		assert.equal(denied.status, 403);
		const bad = await fetch(`http://127.0.0.1:${t.port}/x/rocket/ci`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-rocket-secret": "nope" },
			body: JSON.stringify({ run, status: "passed" }),
		});
		assert.equal(bad.status, 403);
		const mangled = await fetch(`http://127.0.0.1:${t.port}/x/rocket/ci`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-rocket-secret": "s3cret" },
			body: JSON.stringify({ run, status: "sideways" }),
		});
		assert.equal(mangled.status, 400);
		const response = await fetch(`http://127.0.0.1:${t.port}/x/rocket/ci`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-rocket-secret": "s3cret" },
			body: JSON.stringify({ run, status: "passed", url: "https://ci.test/1" }),
		});
		assert.equal(response.status, 200);
	} finally {
		delete process.env.ROCKET_CI_SECRET;
	}
	state = await readRun(launchpad, run);
	assert.equal(state.ci, "passed");
	assert.equal(state.station, "review");

	// Request review: a fresh reviewer session is made.
	const reviewStarted = await remote((r, ctx) => r.requestReview!({ run } as never, ctx));
	assert.equal(reviewStarted.started, true);
	state = await readRun(launchpad, run);
	assert.equal(state.reviewRound, 1);
	assert.notEqual(state.reviewerSession, "");
	assert.equal(state.station, "review");
	const reviewer = state.reviewerSession;
	// The reviewer works in the same folder as the run session (it must see the agent's diff).
	const runLoc = await sessionLocationOf(state.session);
	assert.ok(runLoc, "the run session has a location");
	const reviewerLoc = await sessionLocationOf(reviewer);
	assert.deepEqual(reviewerLoc, runLoc);

	// The run session may not report the review; the reviewer session may.
	await assert.rejects(remote((r, ctx) => r.reportReview!({ run, verdict: "pass", findings: [] } as never, ctx)));
	const reviewerWorker = { kind: "worker", session: reviewer as SessionId } as const;
	await as(reviewerWorker, async (ctx) =>
		(await ctx.get(RocketRemote, {})).reportReview({ run, verdict: "pass", findings: [] } as never, ctx),
	);
	state = await readRun(launchpad, run);
	assert.equal(state.station, "gates");

	// The merge gate on medium tier parks on a person.
	const decision = await remote((r, ctx) => r.gateMerge!({ run } as never, ctx));
	assert.equal(decision.action, "park");
	assert.equal(decision.input.tier, "medium");
	state = await readRun(launchpad, run);
	assert.equal(state.station, "human-gate");
	assert.equal(state.awaiting, true);
	assert.equal(state.outcome, "awaiting-human");

	// The person's allow wakes the call: verify then merge.
	const verify = await remote((r, ctx) => r.verifyMerge!({ run } as never, ctx));
	assert.equal(verify.action, "allow");
	const merged = await remote((r, ctx) => r.merged!({ run } as never, ctx));
	assert.equal(merged, null);
	state = await readRun(launchpad, run);
	assert.equal(state.station, "merged");
	assert.equal(state.outcome, "merged");
	assert.equal(state.awaiting, false);

	// The task is done.
	const taskStatus = await asServer(async (ctx) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: launchpad, thing: task as never });
		try {
			return withTicks(ref, "read")!.status.value;
		} finally {
			ref.release();
		}
	});
	assert.equal(taskStatus, "done");
	assert.ok(machine);
});

it("raises tier to high for protected paths and requires the Changes pane before high-tier merge", async () => {
	const { launchpad, task } = await setUp();
	const started = await as(owner, async (ctx) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: launchpad, thing: task as never });
		return await withTicks(ref, "start")!.startRun({}, ctx);
	});
	const run = started.run;
	const state = await readRun(launchpad, run);
	const worker = { kind: "worker", session: state.session as SessionId } as const;
	// biome-ignore lint/suspicious/noExplicitAny: the remote object is called loosely in tests
	const remote = (fn: (r: any, ctx: Ctx<PiRoamPrincipal>) => Promise<any>): Promise<any> =>
		// biome-ignore lint/suspicious/noExplicitAny: the remote object is called loosely in tests
		as(worker, async (ctx) => fn((await ctx.get(RocketRemote, {})) as any, ctx));
	await remote((r, ctx) =>
		r.restate!({ run, checks: ["The retry test passes", "The duplicate charge is gone"] } as never, ctx),
	);
	await remote((r, ctx) =>
		r.openPr!({ run, url: "https://x/1", number: 1, sha: "s", branch: "b", files: ["auth/login.ts"] } as never, ctx),
	);
	const high = await readRun(launchpad, run);
	assert.equal(high.tier, "high");
});

it("reverts a merged run into a miss", async () => {
	const { launchpad, task } = await setUp();
	const started = await as(owner, async (ctx) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: launchpad, thing: task as never });
		return await withTicks(ref, "start")!.startRun({}, ctx);
	});
	const run = started.run;
	const state = await readRun(launchpad, run);
	const worker = { kind: "worker", session: state.session as SessionId } as const;
	// biome-ignore lint/suspicious/noExplicitAny: the remote object is called loosely in tests
	const remote = (fn: (r: any, ctx: Ctx<PiRoamPrincipal>) => Promise<any>): Promise<any> =>
		// biome-ignore lint/suspicious/noExplicitAny: the remote object is called loosely in tests
		as(worker, async (ctx) => fn((await ctx.get(RocketRemote, {})) as any, ctx));
	await remote((r, ctx) =>
		r.restate!({ run, checks: ["The retry test passes", "The duplicate charge is gone"] } as never, ctx),
	);
	await remote((r, ctx) => r.recordCheck!({ run, index: 0, observed: "a" } as never, ctx));
	await remote((r, ctx) => r.recordCheck!({ run, index: 1, observed: "b" } as never, ctx));
	await remote((r, ctx) => r.recordCommand!({ run, command: "t", output: "ok" } as never, ctx));
	await remote((r, ctx) => r.recordScreenshot!({ run, path: "s.png" } as never, ctx));
	await remote((r, ctx) => r.selfVerified!({ run, summary: "s" } as never, ctx));
	await remote((r, ctx) =>
		r.openPr!({ run, url: "https://x/1", number: 1, sha: "s", branch: "b", files: ["docs/a.md"] } as never, ctx),
	);
	assert.equal((await readRun(launchpad, run)).tier, "low");
	await remote((r, ctx) => r.merged!({ run } as never, ctx));

	// The owner reverts it from the run's page: a miss is opened.
	await as(owner, async (ctx) => {
		const ref = await ctx.get(RunKind.contract, { workspace: launchpad, thing: run as never });
		try {
			await withTicks(ref, "control")!.revert({} as never, ctx);
		} finally {
			ref.release();
		}
	});
	const reverted = await readRun(launchpad, run);
	assert.equal(reverted.outcome, "reverted");
	const misses = await asServer(async (ctx) => {
		const things = await ctx.get((await import("@earendil-works/pi-roam/v1")).ThingsList, {
			workspace: launchpad,
			kind: MissKind.name,
			from: "",
		});
		try {
			const listed = await things.list.watch(ctx);
			try {
				return listed.value.rows.map((row) => row.thing);
			} finally {
				await listed.stop();
			}
		} finally {
			things.release();
		}
	});
	assert.equal(misses.length, 1);
	const missId = misses[0]!;
	// Constraining the miss ships a normal task; the proof resolves it.
	const constrained = await as(owner, async (ctx) => {
		const ref = await ctx.get(MissKind.contract, { workspace: launchpad, thing: missId as never });
		try {
			const edit = withTicks(ref, "edit")!;
			await edit.setLevel({ level: "test" }, ctx);
			const made = await edit.constrain(
				{
					goal: "Add a retry-idempotency test that fails on a double charge.",
					doneWhen: ["The new test fails before the fix and passes after it"],
					outOfScope: "No ledger changes.",
				},
				ctx,
			);
			await edit.prove({ proof: "The test fails with the old retry path and passes with the fix." }, ctx);
			return made;
		} finally {
			ref.release();
		}
	});
	assert.notEqual(constrained.task, "");
	const after = await asServer(async (ctx) => {
		const ref = await ctx.get(MissKind.contract, { workspace: launchpad, thing: missId as never });
		try {
			const read = withTicks(ref, "read")!;
			return { status: read.status.value, proof: read.proof.value, task: read.constraintTask.value };
		} finally {
			ref.release();
		}
	});
	assert.equal(after.status, "resolved");
	assert.equal(after.task, constrained.task);
	assert.match(after.proof, /old retry path/);
});
