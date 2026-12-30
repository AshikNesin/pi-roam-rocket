// A browser on Rocket with projects seeded as server code: scripted models for a coordinator and its threads, a real
// repository on disk for a thread to have changed, and projects made with whatever input a test gives.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, type ThingId, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	DESKTOP,
	ids,
	owner as machineOwner,
	openPage,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type ProjectInput,
	ProjectSpace,
	type ThreadFields,
	type ThreadInput,
	ThreadKind,
} from "../src/project-contract.ts";
import { cleanFixtures, prepareFixtures, ROOT } from "./harness.ts";

/** A model's answer that starts a thread, for a coordinator's script. */
export const startsThread = (args: ThreadInput) =>
	callAnswer("codemode", { code: `return await tools.rocket__project__start_thread(${JSON.stringify(args)});` });

/** A model's answer that reports, for a thread's script; `folder` names the copy it changed. */
export const reports = (args: { summary: string; needsAnswer?: boolean; pr?: string; folder?: string }) =>
	callAnswer("codemode", {
		code: `return await tools.rocket__project__report(${JSON.stringify({ needsAnswer: false, pr: "", ...args })});`,
	});

/** Opens Rocket in a browser; `close` ends it all. `viewport`: `DESKTOP` unless given. */
export async function openRocket(viewport = DESKTOP) {
	process.env.ROCKET_OFFLINE = "1";
	const scratch = await mkdtemp(join(tmpdir(), "rocket-projects-ui-"));
	const fixtures = await prepareFixtures();
	const { faux, places, builtIn } = fixtures;
	const page = await openPage(
		{ plugins: [ROOT], shipped: [faux, places], builtIn, as: machineOwner, viewport },
		context,
	);
	const { server, browser, as: who } = page;
	const by = { kind: "person", person: who.person } as const;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

	return {
		page,
		browser,
		server,
		who,
		pi,
		/** Opens Rocket at `piece` of its address, such as `space/<id>`. */
		async open(piece = "", theme: "dark" | "light" = "dark") {
			await page.open(`${piece === "" ? "/" : `/-/${piece}`}?app=rocket.app`);
			await browser.evaluate(`document.documentElement.dataset.colorScheme = ${JSON.stringify(theme)}`);
			await browser.wait(`document.querySelector("[data-rocket-app]") !== null`);
		},
		async model(name: string, script: readonly string[]): Promise<ModelChoice> {
			const provider = await testModelProvider(server, { workspace: pi, by: who, name, script }, context);
			return { provider, model: ids.model("faux-1"), thinking: "medium" };
		},
		async project(name: string, input: ProjectInput = {}): Promise<WorkspaceId> {
			return server.host.root(
				async (ctx) =>
					(await makeWorkspace(await ctx.get(Things, {}), ProjectSpace, { workspace: pi, name, input, by }, ctx))
						.workspace,
				context,
			);
		},
		/** A thread made as its person would; `then` overwrites its fields, to seed a state without running it there. */
		async thread(
			space: WorkspaceId,
			input: ThreadInput,
			then: Partial<Pick<ThreadFields, "status" | "report" | "changes" | "pr" | "doing">> = {},
		): Promise<ThingId> {
			return server.host.root(async (ctx) => {
				const { thing } = await makeThing(
					await ctx.get(Things, {}),
					ThreadKind,
					{ workspace: space, name: input.title, input, by },
					ctx,
				);
				if (Object.keys(then).length > 0) {
					const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing });
					// Its own first turn ends by itself: what is seeded comes after it.
					for (let tries = 0; tries < 200; tries++) {
						if (withTicks(ref, "read")?.status.value !== "working") break;
						await new Promise((resolve) => setTimeout(resolve, 50));
					}
					await withTicks(ref, "ops")?.set(then, ctx);
					ref.release();
				}
				return thing;
			}, context);
		},
		/** A git repository with one commit, an edit and a new file since: what a thread's report names as its folder. */
		async changedRepository(): Promise<string> {
			const folder = join(scratch, `repo-${Date.now()}`);
			await mkdir(join(folder, "src"), { recursive: true });
			const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
			git("init", "-q");
			await writeFile(join(folder, "src/login.ts"), "export function login(name: string) {\n\treturn name;\n}\n");
			git("add", "-A");
			git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
			await writeFile(
				join(folder, "src/login.ts"),
				"export function login(name: string) {\n\treturn name.trim();\n}\n",
			);
			await writeFile(join(folder, "src/login.test.ts"), 'it("trims", () => login(" a ") === "a");\n');
			return folder;
		},
		/** A git repository with source, tests, config, docs and noisy files changed since its first commit. */
		async reviewRepository(): Promise<string> {
			const folder = join(scratch, `review-${Date.now()}`);
			const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
			await mkdir(join(folder, "src"), { recursive: true });
			await mkdir(join(folder, "test"), { recursive: true });
			await mkdir(join(folder, "docs"), { recursive: true });
			await mkdir(join(folder, "assets"), { recursive: true });
			git("init", "-q");
			await writeFile(join(folder, "src/app.ts"), "a\nb\nc\nd\ne\n");
			await writeFile(join(folder, "src/old.ts"), "one\ntwo\nthree\nfour\nfive\n");
			await writeFile(join(folder, "test/app.test.ts"), "it('works', () => 1);\n");
			await writeFile(join(folder, "tsconfig.json"), '{"strict":false}\n');
			await writeFile(join(folder, "README.md"), "# Shop\n\nOld words.\n");
			await writeFile(join(folder, "docs/guide.md"), "# Guide\n\nOld guide.\n");
			await writeFile(join(folder, "package-lock.json"), '{"lockfileVersion":3}\n');
			await writeFile(join(folder, "assets/logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2]));
			git("add", "-A");
			git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
			await writeFile(join(folder, "src/app.ts"), "a\nB\nC\nd\ne\nf\ng\n");
			git("mv", "src/old.ts", "src/moved.ts");
			await writeFile(join(folder, "src/moved.ts"), "one\nTWO\nthree\nfour\nfive\n");
			await writeFile(join(folder, "src/feature.ts"), "export const feature = true;\n");
			await writeFile(join(folder, "test/app.test.ts"), "it('works', () => 2);\nit('adds', () => 2);\n");
			await writeFile(join(folder, "tsconfig.json"), '{"strict":true}\n');
			await writeFile(join(folder, "README.md"), "# Shop\n\nNew words.\n");
			await writeFile(join(folder, "docs/guide.md"), "# Guide\n\nNew guide.\nMore.\n");
			await writeFile(join(folder, "package-lock.json"), '{"lockfileVersion":3,"packages":{"a":1,"b":2}}\n');
			await writeFile(join(folder, "assets/logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 9, 8]));
			await mkdir(join(folder, "src/__snapshots__"), { recursive: true });
			await writeFile(join(folder, "src/__snapshots__/app.test.ts.snap"), "snapshot\n");
			await mkdir(join(folder, "dist"), { recursive: true });
			await writeFile(join(folder, "dist/bundle.js"), "bundle();\nmore();\n");
			await writeFile(join(folder, "src/app.min.js"), "console.log(1);\n");
			await writeFile(join(folder, "src/app.js.map"), '{"version":3}\n');
			return folder;
		},
		async close() {
			await page.close(context);
			await cleanFixtures(fixtures);
			await rm(scratch, { recursive: true, force: true });
		},
	};
}
