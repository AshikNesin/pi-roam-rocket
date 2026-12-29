// What the release before this one stored still opens and goes on working: that release is taken from git
// (`ROCKET_UPGRADE_FROM`, `origin/main` unless given), run, and replaced by this checkout. A stored shape changed
// without its version raised fails here, and nowhere else.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, owner, type TestServer, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { RocketAdmin } from "../src/contract.ts";
import * as now from "../src/project-contract.ts";
import { cleanFixtures, prepareFixtures, ROOT, SERVER_LEAVE_OUT, TEST_WORKER_IDLE_MS } from "./harness.ts";

const FROM = process.env.ROCKET_UPGRADE_FROM ?? "origin/main";
const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, stdio: "pipe", maxBuffer: 1 << 28 });
const there = (() => {
	try {
		// A release without projects has nothing of theirs to open.
		git("cat-file", "-e", `${FROM}:src/project-contract.ts`);
		return true;
	} catch {
		return false;
	}
})();

it("opens what the last release stored, and its threads go on", { skip: !there && `no ${FROM} here` }, async () => {
	process.env.ROCKET_OFFLINE = "1";
	const work = await mkdtemp(join(tmpdir(), "rocket-upgrade-"));
	const fixtures = await prepareFixtures();
	const plugin = join(work, "plugin");
	await mkdir(plugin);
	await symlink(join(ROOT, "node_modules"), join(work, "node_modules"));
	const parts = ["src", "scripts", "plugin.json", "package.json"];
	execFileSync("tar", ["x", "-C", plugin], { input: git("archive", FROM, ...parts) });

	// The last release answers to its own contracts alone; this checkout's count once it is in place.
	const was: typeof now = await import(join(plugin, "src/project-contract.ts"));

	let server: TestServer = await testServer(
		{
			plugins: [plugin],
			shipped: [fixtures.faux, fixtures.places],
			builtIn: fixtures.builtIn,
			leaveOut: SERVER_LEAVE_OUT,
			idleMs: TEST_WORKER_IDLE_MS,
		},
		context,
	);
	try {
		const who = await owner(server, context);
		const by = { kind: "person", person: who.person } as const;
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: who, script: ["Answered."] }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "medium" } as const;
		const space = await server.host.root(async (ctx) => {
			const input = {
				instructions: "KEEP ME",
				repositories: ["acme/shop"],
				coordinatorModel: model,
				threadModel: model,
			};
			return (
				await makeWorkspace(
					await ctx.get(Things, {}),
					was.ProjectSpace,
					{ workspace: pi, name: "Old", input, by },
					ctx,
				)
			).workspace;
		}, context);
		const start = (title: string) =>
			server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const input = { title, brief: "Do it." };
				return (await makeThing(things, was.ThreadKind, { workspace: space, name: title, input, by }, ctx)).thing;
			}, context);
		const first = await start("Before");
		await until(server, was, space, first, (said) => said === "done:Answered.");
		// Still at work, and owing its report, when the update lands.
		const second = await start("During");
		// The old owner remote's stored state (its instructions) is still there for the new contract.
		const wasAdmin = await import(join(plugin, "src/contract.ts"));
		const ownerClient = await server.client(who, context);
		await ownerClient.root(async (ctx) => {
			const admin = (await ctx.get(wasAdmin.RocketAdmin, {})) as unknown as {
				setGlobalInstructions(args: { text: string }, ctx: Ctx<PiRoamPrincipal>): Promise<null>;
			};
			await admin.setGlobalInstructions({ text: "KEEP THE OWNER WORDS" }, ctx);
		}, context);

		for (const part of parts) {
			await rm(join(plugin, part), { recursive: true, force: true });
			await cp(join(ROOT, part), join(plugin, part), { recursive: true });
		}
		// The second server sweeps for a lost turn quickly: the old turn's end went with the old worker.
		process.env.ROCKET_SWEEP_MS = "100";
		process.env.ROCKET_GRACE_MS = "5000";
		server = await server.restart(context);

		const nowOwner = await server.client(await owner(server, context), context);
		const adminRead = await nowOwner.root(async (ctx) => {
			const admin = await ctx.get(RocketAdmin, {});
			const watched = await admin.globalInstructions.watch(ctx);
			const text = watched.value;
			await watched.stop();
			const status = await admin.hostStatus({}, ctx);
			return { text, status };
		}, context);
		assert.equal(adminRead.text, "KEEP THE OWNER WORDS");
		assert.ok(
			adminRead.status.cpuPercent === null ||
				(adminRead.status.cpuPercent >= 0 && adminRead.status.cpuPercent <= 100),
		);
		assert.ok(adminRead.status.ramPercent >= 0 && adminRead.status.ramPercent <= 100);
		assert.ok(adminRead.status.freeBytes >= 0);
		assert.ok(adminRead.status.at > 0, `sampled at ${adminRead.status.at}`);

		await server.host.root(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: space, kind: now.ProjectKind.name, from: "" });
			const listed = await list.list.watch(ctx);
			const ref = await ctx.get(now.ProjectKind.contract, {
				workspace: space,
				thing: listed.value.rows[0]!.thing as never,
			});
			const read = withTicks(ref, "read")!;
			assert.deepEqual([read.instructions.value, read.repositories.value], ["KEEP ME", ["acme/shop"]]);
			assert.equal(read.workflow.value.pullRequest, false, "a project from before workflows is direct");
			assert.deepEqual(read.triggers.value, [], "a project from before triggers starts with none");
			assert.deepEqual(read.triggerRuns.value, []);
			const saved = await withTicks(ref, "ops")!.putTrigger(
				{ name: "After upgrade", event: "issues", do: "start-thread", brief: "Handle {{issue.title}}" },
				ctx,
			);
			assert.ok(saved.id.length > 0);
			ref.release();
			await listed.stop();
			list.release();
		}, context);
		await server.host.root(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: space, kind: now.ProjectKind.name, from: "" });
			const listed = await list.list.watch(ctx);
			const ref = await ctx.get(now.ProjectKind.contract, {
				workspace: space,
				thing: listed.value.rows[0]!.thing as never,
			});
			try {
				const read = withTicks(ref, "read")!;
				assert.equal(read.triggers.value.length, 1);
				assert.equal(read.triggers.value[0]?.name, "After upgrade");
			} finally {
				ref.release();
				await listed.stop();
				list.release();
			}
		}, context);
		await until(server, now, space, second, (said) => /^(done|needs):./.test(said));
		await server.host.root(async (ctx) => {
			const ref = await ctx.get(now.ThreadKind.contract, { workspace: space, thing: first });
			await withTicks(ref, "ops")!.set({ report: "" }, ctx);
			await withTicks(ref, "edit")!.reply({ text: "Again." }, ctx);
			ref.release();
		}, context);
		await until(server, now, space, first, (said) => said === "done:Answered.");
	} finally {
		delete process.env.ROCKET_SWEEP_MS;
		delete process.env.ROCKET_GRACE_MS;
		await server.close(context);
		await cleanFixtures(fixtures);
		await rm(work, { recursive: true, force: true });
	}
});

/** Waits for thread `id` to stand as `ok` wants it: `<status>:<report>`. */
async function until(
	server: TestServer,
	{ ThreadKind }: typeof now,
	space: WorkspaceId,
	id: string,
	ok: (said: string) => boolean,
) {
	let said = "";
	for (const end = Date.now() + 40_000; Date.now() < end; ) {
		said = await server.host.root(async (ctx) => {
			const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing: id as never });
			const read = withTicks(ref, "read")!;
			const found = `${read.status.value}:${read.report.value}`;
			ref.release();
			return found;
		}, context);
		if (ok(said)) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`the thread never got there: ${said}`);
}
