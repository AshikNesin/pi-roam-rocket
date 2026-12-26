// Shared test harness helpers for Rocket's server and requests integration suites.

import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	RequestInbox,
	type SessionId,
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
import { PIECE_BYTES, RocketAdmin, RocketRemote, type TaskFields, type TaskId, TaskKind } from "../src/contract.ts";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const PR = "https://github.com/acme/shop/pull/7";
export const RAN = [{ what: "The tests pass.", how: "npm test", saw: "48 passed" }];

/** Synthetic multi-chunk PNG bytes used by evidence tests. */
export const PICTURE = new Uint8Array(PIECE_BYTES + 10).fill(7);
PICTURE.set([0x89, 0x50, 0x4e, 0x47]);

export type FixtureDirs = {
	readonly scratch: string;
	readonly builtIn: string;
	readonly faux: string;
	readonly places: string;
};

export async function prepareFixtures(): Promise<FixtureDirs> {
	const scratch = await mkdtemp(join(tmpdir(), "rocket-"));
	const packageRoot = fileURLToPath(new URL("../node_modules/@earendil-works/pi-roam/", import.meta.url));
	const builtIn = join(scratch, "plugins");
	await cp(join(packageRoot, "plugins"), builtIn, { recursive: true });
	const faux = join(scratch, "faux-model-provider");
	await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
	const places = join(scratch, "test-places");
	await cp(TEST_PLACES, places, { recursive: true });
	return { scratch, builtIn, faux, places };
}

export function cleanFixtures(fixtures: FixtureDirs | undefined): Promise<void> {
	if (fixtures === undefined) return Promise.resolve();
	return rm(fixtures.scratch, { recursive: true, force: true });
}

export class RocketHarness {
	server: TestServer;
	owner: PagePerson;
	pi: WorkspaceId;

	private constructor(server: TestServer, owner: PagePerson, pi: WorkspaceId) {
		this.server = server;
		this.owner = owner;
		this.pi = pi;
	}

	static async open(fixtures: FixtureDirs): Promise<RocketHarness> {
		const server = await testServer(
			{ plugins: [ROOT], shipped: [fixtures.faux, fixtures.places], builtIn: fixtures.builtIn },
			context,
		);
		const owner = await machineOwner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		return new RocketHarness(server, owner, pi);
	}

	async restart(): Promise<void> {
		this.server = await this.server.restart(context);
		this.owner = await machineOwner(this.server, context);
		this.pi = await this.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	}

	close(): Promise<void> {
		return this.server.close(context);
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	async as<T>(who: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return (await this.server.client(who, context)).root(fn, context);
	}

	agent = (session: string) => ({ kind: "worker", session: session as SessionId }) as const;

	keep(session: string, id: string, bytes = PICTURE) {
		return this.as(this.agent(session), async (ctx) => {
			const remote = await ctx.get(RocketRemote, {});
			for (let at = 0; ; at += PIECE_BYTES) {
				const last = at + PIECE_BYTES >= bytes.length;
				const answer = await remote.keep({ id, at, bytes: bytes.slice(at, at + PIECE_BYTES), last }, ctx);
				if (last || !answer.ok) return answer;
			}
		});
	}

	done(session: string, pr = PR, checked = RAN, seen: { id: string; caption: string }[] = []) {
		return this.as(this.agent(session), async (ctx) =>
			(await ctx.get(RocketRemote, {})).done({ pr, checked, seen, untested: "Real webhooks." }, ctx),
		);
	}

	review(session: string, pass: boolean, findings = "", checked = RAN) {
		return this.as(this.agent(session), async (ctx) =>
			(await ctx.get(RocketRemote, {})).review({ pass, findings, checked, seen: [], commit: "0123456789" }, ctx),
		);
	}

	admin<T>(
		who: PiRoamPrincipal,
		// biome-ignore lint/suspicious/noExplicitAny: test helper calls RocketAdmin methods loosely
		fn: (remote: any, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T> {
		return this.as(who, async (ctx) => fn(await ctx.get(RocketAdmin, {}), ctx));
	}

	async onTask<T>(
		who: PiRoamPrincipal | "server",
		task: string,
		// biome-ignore lint/suspicious/noExplicitAny: test helper inspects whichever ticks the caller holds
		fn: (ticks: { read: any; edit: any; ops: any }, ctx: Ctx<PiRoamPrincipal>) => Promise<T> | T,
	): Promise<T> {
		const run = async (ctx: Ctx<PiRoamPrincipal>) => {
			const ref = await ctx.get(TaskKind.contract, { workspace: this.pi, thing: task as TaskId });
			try {
				return await fn(
					{ read: withTicks(ref, "read"), edit: withTicks(ref, "edit"), ops: withTicks(ref, "ops") },
					ctx,
				);
			} finally {
				ref.release();
			}
		};
		return who === "server" ? this.asServer(run) : this.as(who, run);
	}

	read(task: string): Promise<TaskFields> {
		const fields = [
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
		return this.onTask(
			"server",
			task,
			({ read: state }) => Object.fromEntries(fields.map((key) => [key, state[key].value])) as TaskFields,
		);
	}

	async until(task: string, ok: (state: TaskFields) => boolean): Promise<TaskFields> {
		for (let tries = 0; tries < 200; tries++) {
			const state = await this.read(task);
			if (ok(state)) return state;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		throw new Error(`the task never got there: ${JSON.stringify(await this.read(task))}`);
	}

	async start(repository = "acme/shop", quick = false): Promise<{ task: string; state: TaskFields }> {
		const provider = await testModelProvider(
			this.server,
			{ workspace: this.pi, by: this.owner, script: ["Ok."] },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const task = await this.asServer(async (ctx) => {
			const made = await makeThing(
				await ctx.get(Things, {}),
				TaskKind,
				{
					workspace: this.pi,
					name: "Fix retry",
					input: {
						goal: "A retried webhook never charges twice.",
						repository,
						model,
						...(quick ? { quick } : {}),
					},
					by: { kind: "person", person: this.owner.person },
				},
				ctx,
			);
			return made.thing;
		});
		return { task, state: await this.until(task, (state) => state.session !== "" || state.status === "stopped") };
	}

	merge(task: string) {
		return this.onTask(this.owner, task, ({ edit }, ctx) => edit.merge({}, ctx));
	}

	inboxCount(who: PiRoamPrincipal) {
		return this.as(who, async (ctx) => {
			const ref = await ctx.get(RequestInbox, {});
			try {
				return await ref.count({}, ctx);
			} finally {
				ref.release();
			}
		});
	}

	inboxActionable(who: PiRoamPrincipal) {
		return this.as(who, async (ctx) => {
			const ref = await ctx.get(RequestInbox, {});
			try {
				return (await ref.actionablePage({ limit: 50 }, ctx)).rows;
			} finally {
				ref.release();
			}
		});
	}

	inboxClosed(who: PiRoamPrincipal) {
		return this.as(who, async (ctx) => {
			const ref = await ctx.get(RequestInbox, {});
			try {
				return (await ref.page({ closed: true, limit: 50 }, ctx)).rows;
			} finally {
				ref.release();
			}
		});
	}

	answerRequest(who: PiRoamPrincipal, request: RequestId, answer: unknown) {
		return this.as(who, async (ctx) => {
			const ref = await ctx.get(Request, { request });
			try {
				const respond = withTicks(ref, "respond");
				if (respond === undefined) throw new Error("not allowed to respond");
				return await respond.answer({ answer: answer as never }, ctx);
			} finally {
				ref.release();
			}
		});
	}

	readRequest(who: PiRoamPrincipal, request: RequestId) {
		return this.as(who, async (ctx) => {
			const ref = await ctx.get(Request, { request });
			try {
				const view = withTicks(ref, "view");
				if (view === undefined) throw new Error("no view tick");
				return await view.read({}, ctx);
			} finally {
				ref.release();
			}
		});
	}

	taskRequestOf(task: string): Promise<string> {
		return this.onTask("server", task, ({ read: now }) => now.request.value as string);
	}

	async waitForRequest(task: string, excluding = ""): Promise<RequestId> {
		for (let tries = 0; tries < 200; tries++) {
			const req = await this.taskRequestOf(task);
			if (req !== "" && req !== excluding) return req as RequestId;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error(`the task never got a request (last=${await this.taskRequestOf(task)}, excluding=${excluding})`);
	}
}

/**
 * Waits until the first element `selector` matches has stood still for a moment. A press takes a mouse down and up: on
 * a page still laying itself out (just resized, or a line loading in above) the two can land on different things.
 */
export async function still(
	browser: { evaluate<T>(expression: string): Promise<T> },
	selector: string,
	ms = 300,
): Promise<void> {
	const place = () =>
		browser.evaluate<string>(
			`(() => { const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return box === undefined ? "" : [box.x, box.y, box.width, box.height].join(); })()`,
		);
	let last = "";
	let since = Date.now();
	for (const end = Date.now() + 15_000; Date.now() < end; ) {
		const now = await place();
		if (now === "" || now !== last) {
			last = now;
			since = Date.now();
		} else if (Date.now() - since >= ms) return;
		await new Promise((resolve) => setTimeout(resolve, 30));
	}
	throw new Error(`never stood still: ${selector}`);
}
