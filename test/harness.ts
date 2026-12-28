// Shared test harness helpers for Rocket's server suites: a real Pi Roam test server with Rocket and its scripted
// model provider, the owner, and the Pi's workspace.

import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, type AgentThingId, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { RocketAdmin } from "../src/contract.ts";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** A pull request of the repository the tests name, as the scripted `gh` knows it. */
export const PR = "https://github.com/acme/shop/pull/7";
/** What an agent says it checked, in the shape every hand-over takes. */
export const RAN = [{ what: "The tests pass.", how: "npm test", saw: "48 passed" }];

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

/**
 * Built-in plugins the server suites do not use: pages and optional apps. Leaving them out skips building their facets
 * for every test server (all of them are built from source otherwise); the plugins Rocket requires, and their needs,
 * are kept.
 */
export const SERVER_LEAVE_OUT = [
	"agent-to-agent",
	"backup",
	"canvas",
	"chrome",
	"context",
	"debug",
	"docs",
	"git",
	"home",
	"host-bridge",
	"html-widgets",
	"markdown-documents",
	"mcp",
	"model-tools",
	"onboarding",
	"ports",
	"public-address",
	"radius",
	"search",
	"shell-env",
	"ssh",
	"subagents",
	"terminals",
	"things",
	"tools",
	"translations",
	"vcs",
	"control",
];

/**
 * How long a session's worker stays warm in Rocket's suites: a turn's next message usually arrives within a few
 * seconds, and with the test server's 300 ms default every message restarted the worker (seconds of startup each).
 * Short enough that a file sharing one server does not pile up workers.
 */
export const TEST_WORKER_IDLE_MS = 20_000;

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
			{
				plugins: [ROOT],
				shipped: [fixtures.faux, fixtures.places],
				builtIn: fixtures.builtIn,
				leaveOut: SERVER_LEAVE_OUT,
				idleMs: TEST_WORKER_IDLE_MS,
			},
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

	/** The scratch/folder location `session` works in, as its agent thing has it (null: nowhere). */
	async sessionLocation(session: string): Promise<Location | null> {
		return this.asServer(async (ctx) => {
			const workspace = session as unknown as WorkspaceId;
			const list = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
			try {
				const listed = await list.list.watch(ctx);
				try {
					const agent = listed.value.rows[0]?.thing as AgentThingId | undefined;
					if (agent === undefined) return null;
					const ref = await ctx.get(AgentKind.contract, { workspace, thing: agent });
					try {
						return (ref.location.value as Location | null) ?? null;
					} finally {
						ref.release();
					}
				} finally {
					await listed.stop();
				}
			} finally {
				list.release();
			}
		});
	}

	/** Moves `session` to a user-chosen folder on the machine it works on (a folder-location fixture). */
	async moveSession(session: string, folder: string): Promise<void> {
		const current = await this.sessionLocation(session);
		if (current === null) throw new Error(`test: session ${session} works nowhere`);
		await this.asServer(async (ctx) => {
			const workspace = session as unknown as WorkspaceId;
			const list = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
			try {
				const listed = await list.list.watch(ctx);
				try {
					const agent = listed.value.rows[0]?.thing as AgentThingId | undefined;
					if (agent === undefined) throw new Error(`test: session ${session} has no agent thing`);
					const ref = await ctx.get(AgentKind.contract, { workspace, thing: agent });
					try {
						const configure = withTicks(ref, "configure");
						if (configure === undefined) throw new Error(`test: session ${session} cannot be configured`);
						await configure.moveLocation({ location: { machine: current.machine, folder } }, ctx);
					} finally {
						ref.release();
					}
				} finally {
					await listed.stop();
				}
			} finally {
				list.release();
			}
		});
	}

	/** Makes a standalone session as the owner: a scratch folder on This device, or the folder given. */
	async sessionAt(location: { machine: Location["machine"]; folder: string } | null = null): Promise<SessionId> {
		return this.asServer(async (ctx) => {
			const { workspace } = await makeWorkspace(
				await ctx.get(Things, {}),
				SessionWorkspace,
				{
					workspace: this.pi,
					name: "Fixture session",
					input: { model: null, location: location === null ? null : { kind: "folder", location } },
					by: { kind: "person", person: this.owner.person },
				},
				ctx,
			);
			return sessionOf(workspace);
		});
	}

	admin<T>(
		who: PiRoamPrincipal,
		// biome-ignore lint/suspicious/noExplicitAny: test helper calls RocketAdmin methods loosely
		fn: (remote: any, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T> {
		return this.as(who, async (ctx) => fn(await ctx.get(RocketAdmin, {}), ctx));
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
