// Stages the demo film's shots and the README's pictures: a real Pi Roam server with Rocket, real sessions and tools, a
// model that answers from the script below, and a `gh` and `npm` that answer for a few small made-up repositories. The
// film's stills are the running app at twice its size, written to SHOTS with where the pointer must go; the README's
// pictures go to SHOTS/readme. Nothing leaves this machine.

import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	owner as machineOwner,
	openPage,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { WORKFLOWS } from "../../src/domain/project.ts";
import {
	type Preset,
	type ProjectId,
	type ProjectInput,
	ProjectKind,
	type ProjectScheduleInput,
	ProjectSpace,
	type ThreadInput,
	ThreadKind,
} from "../../src/project-contract.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = process.env.SHOTS ?? join(tmpdir(), "rocket-film");
const PR = "https://github.com/acme/shop/pull/7";
/** What the person asks the coordinator, and the two threads it starts for it. */
const ASK = "Retried webhooks charge twice. Fix that, and the broken links in our docs.";
const HOOK = {
	title: "Charge once per webhook",
	brief: "A payment webhook that arrives twice charges the customer twice. Make src/webhooks/charge.ts charge once per event id, and cover it with a test that delivers the same event twice.",
};
const LINKS = {
	title: "Fix the broken links in the guide",
	brief: "Some links in guide/ lead nowhere. Find them with npm run links and point each at the current docs.",
	repository: "acme/docs",
};
/** What the person writes in the project's Context. */
const INSTRUCTIONS = "Run npm test before a pull request. Never touch the migrations folder.";

const BEFORE = `import { ledger } from "../ledger";
import { ok, type WebhookEvent } from "./types";

export async function charge(event: WebhookEvent) {
	await ledger.charge(event.amount);
	return ok();
}
`;
const NEW_BODY = `	// A webhook can arrive more than once: the event's id makes a repeat a no-op.
	if (await ledger.seen(event.id)) return ok({ duplicate: true });

	await ledger.charge(event.amount, { idempotencyKey: event.id });
	await ledger.remember(event.id);
	return ok();`;
const TEST = `import { expect, it } from "vitest";
import { ledger } from "../src/ledger";
import { charge } from "../src/webhooks/charge";

it("charges once when the same event is delivered twice", async () => {
	const event = { id: "evt_1", amount: 4200 };

	await charge(event);
	await charge(event);

	expect(await ledger.total()).toBe(4200);
});
`;

const bash = (command: string) => callAnswer("bash", { command });
/** One of Rocket's project tools, which Pi Roam offers through its scripts, as a model calls it. */
const script = (tool: string, args: object) =>
	callAnswer("codemode", { code: `return await tools.rocket__project__${tool}(${JSON.stringify(args)});` });
const report = (args: object) => script("report", { needsAnswer: false, pr: "", ...args });
/** The pull requests' last commit, as the stand-in for gh gives it. */
const HEAD = "9f2c41d07be1a4c2d8e35f60718293a4b5c6d7e8";
/** A command that runs until the film is over: its thread stays at work. */
const held = (command: string) => bash(`${command} -- --all`);

/** The other projects' threads, by their briefs: made before the film starts, each left where it should be seen. */
const OTHERS = {
	search: {
		title: "Make search feel instant",
		brief: "Search waits for the server on every key. Answer from the cache.",
	},
	photos: { title: "Keep product photos offline", brief: "Product photos vanish without a connection. Keep them." },
	start: {
		title: "Open the app in under a second",
		brief: "The app takes three seconds to open. Find out why, fix it.",
	},
	scanner: { title: "Scan barcodes with the camera", brief: "Let staff scan a product's barcode with the camera." },
	icons: { title: "Redraw the tab icons", brief: "The tab icons are blurry on new phones. Redraw them as vectors." },
	stock: { title: "Update stock counts live", brief: "Stock counts are stale until a reload. Push them." },
	export: { title: "Export stock as a spreadsheet", brief: "Add an export of the stock list as a spreadsheet." },
	digest: {
		title: "Compare email providers",
		brief: "Which provider should send the weekly digest?",
		type: "research",
	},
} as const satisfies Record<string, ThreadInput>;

/** What the model answers, in turn, by the first script whose words are all in what the conversation was told. */
const SCRIPTS: readonly (readonly [readonly string[], readonly string[]])[] = [
	[
		[ASK],
		[
			script("start_thread", HOOK),
			script("start_thread", LINKS),
			"Two threads are on it: one makes the webhook charge once per event, the other goes through the docs. I'll tell you when they report.",
			"The webhook now charges once per event, and a new test delivers the same event twice. Its review passed: [pull request 7](https://github.com/acme/shop/pull/7) is ready to merge.",
			"Merged. The docs thread is still at work.",
			"The docs thread needs to know which address is current: `docs.acme.io` or `docs.acme.dev`.",
		],
	],
	[
		["Review this pull request"],
		[
			bash(`gh pr diff ${PR}`),
			callAnswer("bash", { command: "npm test" }),
			script("review", {
				pass: true,
				commit: HEAD,
				checked: [
					{ what: "The tests pass on a fresh checkout.", how: "npm test", saw: "Tests  48 passed (48)" },
					{
						what: "A repeated event returns before the ledger is touched.",
						how: "Read src/webhooks/charge.ts:4-10",
						saw: "",
					},
				],
				findings: "",
			}),
			"Approved.",
		],
	],
	[
		[HOOK.brief],
		[
			bash("gh repo clone acme/shop repo && cd repo && git switch -c webhook-once"),
			callAnswer("read", { path: "repo/src/webhooks/charge.ts" }),
			callAnswer("edit", {
				path: "repo/src/webhooks/charge.ts",
				edits: [{ oldText: "	await ledger.charge(event.amount);\n	return ok();", newText: NEW_BODY }],
			}),
			callAnswer("write", { path: "repo/test/charge.test.ts", content: TEST }),
			bash("cd repo && npm test"),
			bash("cd repo && git add -A && git commit -qm 'Charge once per webhook event' && gh pr create --fill"),
			script("remember", {
				title: "The payment provider resends a webhook for up to three days",
				body: "Every handler must take the same event twice: ledger.seen(event.id) says whether it already did.",
			}),
			report({
				summary:
					"The webhook charges **once per event** now: a repeat is recognised by its id and changes nothing.\n\nAll 48 tests pass, with a new one that delivers the same event twice.",
				pr: PR,
				folder: "repo",
				checked: [
					{
						what: "The same event delivered twice charges once.",
						how: "npm test",
						saw: "Tests  48 passed (48)",
					},
					{
						what: "The new test fails without the change.",
						how: "git stash -- src && npm test -- charge",
						saw: "expected 4200, received 8400",
					},
				],
				untested: "A webhook from the live payment provider. The tests use the ledger in memory.",
			}),
			"Reported.",
		],
	],
	[
		[LINKS.brief],
		[
			bash("gh repo clone acme/docs repo && cd repo && npm run links"),
			report({
				summary:
					"Five links are broken. Three point at `docs.acme.io` and two at `docs.acme.dev`. **Which one is current?**",
				needsAnswer: true,
			}),
			"Asked.",
			held("cd repo && sed -i 's/acme.io/acme.dev/' guide/*.md && npm run links"),
		],
	],
	// The other projects: their threads, then their coordinators, who hear of what is done in the order it was made.
	[[OTHERS.search.brief, "Repository:"], [held("npm test")]],
	[[OTHERS.photos.brief, "Repository:"], [held("npm run lint")]],
	[[OTHERS.stock.brief, "Repository:"], [held("npm run build")]],
	[
		[OTHERS.icons.brief, "Repository:"],
		[report({ summary: "All five tab icons are vectors now, sharp at every size." }), "Reported."],
	],
	[
		[OTHERS.start.brief, "Repository:"],
		[
			report({
				summary: "The app opens in 0.8 s, down from 3.1 s: it no longer waits for the catalogue.",
				pr: "https://github.com/acme/shop-mobile/pull/12",
			}),
			"Reported.",
		],
	],
	[
		[OTHERS.scanner.brief, "Repository:"],
		[report({ summary: "Should scanning also work in the dark, with the torch on?", needsAnswer: true }), "Asked."],
	],
	[
		[OTHERS.export.brief, "Repository:"],
		[
			report({
				summary: "The stock list has an Export button that saves a spreadsheet.",
				pr: "https://github.com/acme/inventory/pull/31",
			}),
			"Reported.",
		],
	],
	[
		[OTHERS.digest.brief, "This is research"],
		[
			report({
				summary:
					"Stay with the provider you have: it sends the digest at no extra cost.\n\nThe other two charge by subscriber.",
			}),
			"Reported.",
		],
	],
	[
		[OTHERS.start.title],
		[
			"The app opens in 0.8 s now. [Pull request 12](https://github.com/acme/shop-mobile/pull/12) is ready to merge.",
			"The scanner thread asks: should scanning also work in the dark, with the torch on?",
		],
	],
];

const scratch = await mkdtemp(join(tmpdir(), "rocket-film-"));
const bin = join(scratch, "bin");
const gates = join(scratch, "gates");
const GATES = ["started", "tested", "reviewed", "linked", "over"];
for (const dir of [OUT, bin, gates, ...["src/webhooks", "test", "guide"].map((one) => join(scratch, "origin", one))])
	await mkdir(dir, { recursive: true });
await writeFile(join(scratch, "origin/src/webhooks/charge.ts"), BEFORE);
await writeFile(join(scratch, "origin/guide/setup.md"), "See [Setup](https://docs.acme.io/setup).\n");
/** A line that waits until the film opens the gate. */
const gate = (name: string) => `while [ ! -e "${gates}/${name}" ]; do sleep 0.05; done`;
const open = (name: string) => writeFile(join(gates, name), "");
const executable = async (name: string, body: string) => {
	await writeFile(join(bin, name), `#!/bin/sh\n${body}`);
	await chmod(join(bin, name), 0o755);
};
await executable(
	"npm",
	`case "$*" in
*--all*) ${gate("over")}; exit 0 ;;
"run links") ${gate("linked")}; echo "5 broken links in guide/"; exit 0 ;;
esac
if [ -e "${gates}/tested" ]; then ${gate("reviewed")}; fi
${gate("tested")}
echo " Test Files  12 passed (12)"; echo "      Tests  48 passed (48)"`,
);
const repos = [
	["acme/shop", true, "The storefront"],
	["acme/docs", false, "Guides and reference"],
	["acme/shop-mobile", true, "The phone app"],
	["acme/inventory", false, "Stock across stores"],
].map(([full_name, isPrivate, description]) => ({ full_name, private: isPrivate, description }));
await writeFile(join(scratch, "repos.json"), JSON.stringify(repos));
await executable(
	"gh",
	`case "$1 $2" in
"repo clone") if [ "$3" = acme/shop ]; then ${gate("started")}; fi
  sleep 0.5; rm -rf "$4"; cp -r "${scratch}/origin" "$4" && cd "$4" && git init -q && git config user.name film && git config user.email film@example.com && git add -A && git commit -qm start && git update-ref refs/remotes/origin/HEAD HEAD && echo "Cloning into '$4'..." ;;
"pr create") git diff HEAD~1 > "${scratch}/patch"; echo "${PR}" ;;
"pr view") state=OPEN; [ -e "${scratch}/merged-$3" ] && state=MERGED
  echo '{"number":'"$3"',"title":"","url":"https://github.com/'"$5/pull/$3"'","mergeable":"MERGEABLE","state":"'"$state"'","headRefOid":"${HEAD}","statusCheckRollup":[{"name":"test","status":"COMPLETED","conclusion":"SUCCESS"},{"name":"lint","status":"COMPLETED","conclusion":"SUCCESS"},{"name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]}' ;;
"pr diff") cat "${scratch}/patch" ;;
"pr merge") touch "${scratch}/merged-$3"; echo merged ;;
api*) cat "${scratch}/repos.json" ;;
esac`,
);
process.env.PATH = `${bin}:${process.env.PATH}`;
delete process.env.ROCKET_OFFLINE;
process.env.ROCKET_RELEASE_URL = "http://127.0.0.1:9/";

const packageRoot = join(ROOT, "node_modules/@earendil-works/pi-roam/");
const builtIn = join(scratch, "plugins");
await cp(join(packageRoot, "plugins"), builtIn, { recursive: true });
const places = join(scratch, "test-places");
await cp(TEST_PLACES, places, { recursive: true });
// Pi Roam's test model, answering by which job the conversation is for, a moment after it is asked.
const faux = join(scratch, "faux-model-provider");
await cp(TEST_MODEL_PROVIDER, faux, { recursive: true });
const replaced = async (file: string, from: string, to: string) => {
	const text = await readFile(join(faux, file), "utf8");
	if (!text.includes(from)) throw new Error(`${file}: the test model changed: ${from}`);
	await writeFile(join(faux, file), text.replace(from, to));
};
await replaced(
	"worker.ts",
	`const script = JSON.parse(options?.env?.[SCRIPT_ENV] ?? '["ok"]') as string[];`,
	`const all = ${JSON.stringify(SCRIPTS)} as [string[], string[]][]; void SCRIPT_ENV;
			const asked = JSON.stringify(context.messages.filter(({ role }) => role === "user"));
			const script = all.find(([keys]) => keys.every((key) => asked.includes(key)))?.[1] ?? ["Noted."];`,
);
await replaced("worker.ts", "provider: FAUX_PROVIDER });", "provider: FAUX_PROVIDER, tokensPerSecond: 90 });");
await replaced("contract.ts", "name: id,", `name: id === "faux-1" ? "Your model" : "Your thinking model",`);

const page = await openPage(
	{
		plugins: [ROOT],
		shipped: [faux, places],
		builtIn,
		as: machineOwner,
		viewport: { width: 1520, height: 855, phone: false },
	},
	context,
);
const { browser, server } = page;
const marks: Record<string, Record<string, { x: number; y: number; width: number; height: number }>> = {};
const times: Record<string, number> = {};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const seen = (what: string) => `document.querySelector(${JSON.stringify(what)})?.getClientRects().length > 0`;
const shows = (what: string) => browser.wait(seen(what));
const says = (what: string, text: string) =>
	browser.wait(`document.querySelector(${JSON.stringify(what)})?.innerText.includes(${JSON.stringify(text)})`);
/** Takes the browser's own pointer off the page, so nothing shows as hovered. */
const away = () => browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1519, y: 3 });
/** A still named `name`, with the boxes of what the film points at. */
const shoot = async (name: string, targets: Record<string, string> = {}, settle = 350) => {
	stuck.refresh();
	await away();
	await pause(settle);
	marks[name] = {};
	for (const [key, selector] of Object.entries(targets)) marks[name][key] = await browser.box(selector);
	await browser.screenshot(join(OUT, `${name}.png`));
};
/** Stills one after another until `until` holds on the page, each with the milliseconds since the first. */
const burst = async (name: string, until: string) => {
	const from = Date.now();
	for (let n = 0; n < 60; n++) {
		const file = `${name}-${String(n).padStart(2, "0")}`;
		marks[file] = {};
		times[file] = Date.now() - from;
		await browser.screenshot(join(OUT, `${file}.png`));
		if (await browser.evaluate<boolean>(`Boolean(${until})`)) return;
	}
};
/** Types `text` a few letters at a time, a still after each. */
const typed = async (name: string, field: string, text: string, letters: number) => {
	const step = process.env.FAST === "1" ? text.length : letters;
	await browser.evaluate(`document.querySelector(${JSON.stringify(field)}).spellcheck = false`);
	// One press: another, in the middle of what is written, would move the caret there.
	await browser.click(field);
	let at = 0;
	for (let end = step; at < text.length; end += step, at += step) {
		await browser.call("Input.insertText", { text: text.slice(at, end) });
		await shoot(`${name}-${String(Math.min(end, text.length)).padStart(2, "0")}`, {}, 60);
	}
};
/** The page at twice its size, `width` by `height`. */
const sized = (width: number, height: number) =>
	browser.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
/** One of the README's pictures. */
const picture = async (name: string, settle = 700) => {
	stuck.refresh();
	await away();
	await pause(settle);
	await browser.screenshot(join(OUT, "readme", `${name}.png`));
};

// A step that never comes ends the run with a picture of where it stopped.
const LIMIT = Number(process.env.LIMIT ?? 40) * 1000;
const stuck = setTimeout(async () => {
	await browser.screenshot(join(OUT, "stopped.png"));
	for (const name of GATES) await open(name);
	console.error("stopped: the last still was", Object.keys(marks).at(-1));
	process.exit(1);
}, LIMIT);

type ServerCtx = Ctx<PiRoamPrincipal>;
/** What a project's person may do to its settings. */
const editOf = (ref: Awaited<ReturnType<typeof projectAt>>) => withTicks(ref, "edit")!;
const projectAt = (ctx: ServerCtx, workspace: WorkspaceId, thing: ProjectId) =>
	ctx.get(ProjectKind.contract, { workspace, thing });
type Edit = ReturnType<typeof editOf>;

const CHAT = "[data-rocket-coordinator]";
const FIELD = `${CHAT} [contenteditable]`;
const PANE = "[data-rocket-project-pane]";
const tab = (name: string) => `[data-rocket-thread-tab="${name}"]`;
const side = (name: string) => `[data-rocket-side-name="${name}"]`;
const row = (title: string) =>
	browser.evaluate(
		`(() => {
			for (const one of document.querySelectorAll("[data-row]")) one.removeAttribute("data-row");
			[...document.querySelectorAll("[data-rocket-thread], [data-rocket-inbox-row] button, button[data-rocket-inbox-row]")]
				.find((one) => one.innerText.includes(${JSON.stringify(title)}))?.setAttribute("data-row", "");
		})()`,
	);

try {
	// The machine's owner is named after whoever runs this.
	await (await thingsStore(server.host, context)).renamePerson({ person: page.as.person, name: "Sam" }, context);
	const by = { kind: "person", person: page.as.person } as const;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(server, { workspace: pi, by: page.as, name: "Provider" }, context);
	const model = { provider, model: "faux-1" as ModelId, thinking: "off" } as const;

	/** Changes the project at `space`, as its person. */
	const settings = <T>(space: WorkspaceId, fn: (edit: Edit, ctx: ServerCtx) => Promise<T>): Promise<T> =>
		server.host.root(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: space, kind: ProjectKind.name, from: "" });
			const listed = await list.list.watch(ctx);
			const thing = listed.value.rows[0]!.thing as ProjectId;
			await listed.stop();
			list.release();
			const ref = await projectAt(ctx, space, thing);
			try {
				return await fn(editOf(ref), ctx);
			} finally {
				ref.release();
			}
		}, context);
	const project = async (name: string, input: ProjectInput, workflow: Preset = "direct"): Promise<WorkspaceId> => {
		const space = await server.host.root(
			async (ctx) =>
				(
					await makeWorkspace(
						await ctx.get(Things, {}),
						ProjectSpace,
						{ workspace: pi, name, input: { ...input, coordinatorModel: model, threadModel: model }, by },
						ctx,
					)
				).workspace,
			context,
		);
		await settings(space, (edit, ctx) => edit.tune({ workflow: WORKFLOWS[workflow] }, ctx));
		return space;
	};
	/** Makes a thread as its person would, and waits until it stands at `status`. */
	const thread = async (space: WorkspaceId, input: ThreadInput, status: string, putAway = false) =>
		server.host.root(async (ctx) => {
			const { thing } = await makeThing(
				await ctx.get(Things, {}),
				ThreadKind,
				{ workspace: space, name: input.title, input, by },
				ctx,
			);
			const ref = await ctx.get(ThreadKind.contract, { workspace: space, thing });
			while (withTicks(ref, "read")?.status.value !== status) await pause(50);
			if (putAway) await withTicks(ref, "edit")!.resolve({}, ctx);
			ref.release();
		}, context);
	const schedule = (space: WorkspaceId, input: ProjectScheduleInput) =>
		settings(space, (edit, ctx) => edit.putSchedule(input, ctx));

	// The other projects, each with its threads where they should be seen.
	const mobile = await project("Mobile app", { icon: "bolt", color: "purple", repositories: ["acme/shop-mobile"] });
	const inventory = await project("Inventory", { icon: "box", color: "teal", repositories: ["acme/inventory"] });
	const marketing = await project("Newsletter", { icon: "pen", color: "pink", repositories: [] });
	const shop = await project(
		"Shop",
		{ icon: "rocket", color: "orange", repositories: ["acme/shop", "acme/docs"] },
		"reviewed",
	);
	await Promise.all([
		(async () => {
			// One after another: the coordinator's script answers them in this order.
			for (const [one, status] of [
				[OTHERS.icons, "done"],
				[OTHERS.start, "done"],
				[OTHERS.scanner, "needs"],
			] as const) {
				await thread(mobile, one, status, one === OTHERS.icons);
				await pause(2500);
			}
			await thread(mobile, OTHERS.search, "working");
			await thread(mobile, OTHERS.photos, "working");
		})(),
		(async () => {
			await thread(inventory, OTHERS.export, "done");
			await thread(inventory, OTHERS.stock, "working");
		})(),
		thread(marketing, OTHERS.digest, "done"),
	]);
	await schedule(shop, {
		title: "Update the dependencies",
		brief: "Update the dependencies and fix what breaks.",
		every: "weekday",
		at: "07:30",
		zone: "UTC",
	});
	await schedule(inventory, {
		title: "Look for flaky tests",
		brief: "Run the tests ten times and fix one that does not always pass.",
		every: "hours",
		hours: 168,
	});

	// 1. The project, and what its person asks.
	await page.open(`/-/space/${shop}?app=rocket.app`);
	await sized(1520, 855);
	await browser.colorScheme("dark");
	await browser.click("[data-rocket-project-pin]");
	await shows(`[data-rocket-project-pin][aria-pressed="true"]`);
	await shows("[data-rocket-greeting]");
	await browser.settled(FIELD);
	await browser.click(FIELD);
	await shoot("a-home", { field: FIELD }, 900);
	await typed("a-type", FIELD, ASK, 2);

	// 2. Its coordinator starts a thread for each.
	await browser.enter();
	await away();
	await burst("b-live", `document.querySelector(${JSON.stringify(CHAT)}).innerText.includes("when they report")`);
	await shows(`${CHAT} [data-rocket-chip-open]`);
	await shoot("b-started", { chip: `${CHAT} [data-rocket-chip-open]` }, 900);

	// 3. One of them at work beside the chat, held at its test run.
	await browser.click(`${CHAT} [data-rocket-chip-open]`);
	await shows(`${PANE} [data-rocket-thread-open="working"]`);
	await browser.settled(`${PANE} [contenteditable]`);
	await open("started");
	await away();
	await burst("c-live", `document.querySelector(${JSON.stringify(PANE)}).innerText.includes("cd repo && npm test")`);
	await shoot("c-testing", {}, 1200);
	await open("tested");

	// 4. Its pull request read by a second agent, held at a test run of its own.
	await shows(`${PANE} [data-rocket-thread-stand="reviewing"]`);
	await shows(tab("reviewer"));
	await shoot("d-handed", { reviewer: tab("reviewer") }, 900);
	await browser.click(tab("reviewer"));
	await says("[data-rocket-thread-reviewer-chat]", "npm test");
	await shoot("d-review", {}, 1200);
	await open("reviewed");
	await shows(`${PANE} [data-rocket-thread-open="done"]`);
	await says(CHAT, "is ready to merge");
	await shows("[data-rocket-suggestion]");
	await shoot("d-ready", { diff: tab("diff") }, 1500);

	// 5. Read, checked and merged by a person.
	await browser.click(tab("diff"));
	await browser.wait(
		`document.querySelector("[data-rocket-diff] > div")?.shadowRoot?.textContent.includes("idempotencyKey")`,
	);
	await shoot("e-diff", { proof: tab("proof") }, 700);
	await sized(1280, 900);
	await picture("project-diff");
	await sized(1520, 855);
	await browser.click(tab("proof"));
	await shows(`[data-rocket-proof="reviewer"][data-rocket-proof-pass="true"]`);
	await shoot("e-proof", { merge: "[data-rocket-thread-merge]" }, 700);
	await sized(1280, 900);
	await picture("project-verification");
	await browser.click("[data-rocket-thread-back]");
	await shows("[data-rocket-thread-row]");
	await picture("project-chat");
	await row(HOOK.title);
	await browser.click("[data-row]");
	await sized(1520, 855);
	await browser.click(tab("proof"));
	await browser.click("[data-rocket-thread-merge]");
	await shows(`${PANE} [data-rocket-thread-stand="merged"]`);
	await shoot("e-merged", {}, 500);
	await says(CHAT, "The docs thread is still at work.");

	// 6. The other one has to ask.
	await open("linked");
	await says(CHAT, "The docs thread needs to know");
	await shoot("f-asked", { inbox: `[data-rocket-nav="inbox"]` }, 900);
	await browser.click(`[data-rocket-nav="inbox"]`);
	await shows("[data-rocket-inbox-row]");
	await row(LINKS.title);
	await shoot("f-inbox", { row: "[data-row]" }, 700);
	await sized(1280, 900);
	await picture("inbox");
	await sized(1520, 855);
	await browser.click("[data-row]");
	await shows(`${PANE} [data-rocket-thread-open="needs"]`);
	await browser.settled(`${PANE} [contenteditable]`);
	await browser.click(`${PANE} [contenteditable]`);
	await shoot("f-thread", { field: `${PANE} [contenteditable]` }, 1200);
	await typed("f-type", `${PANE} [contenteditable]`, "docs.acme.dev", 1);
	await browser.enter();
	await shows(`${PANE} [data-rocket-thread-open="working"]`);
	await says(PANE, "Running cd repo && sed");
	await shoot("f-answered", {}, 900);

	// 7. What every thread of the project is told, and what it learned.
	await browser.click(`[data-rocket-pane-tab="context"]`);
	await shows("[data-rocket-instructions-edit]");
	await shoot("g-context", { edit: "[data-rocket-instructions-edit]" }, 700);
	await browser.click("[data-rocket-instructions-edit]");
	await browser.settled("[data-rocket-instructions-text]");
	await shoot("g-rules", {}, 400);
	await typed("g-type", "[data-rocket-instructions-text]", INSTRUCTIONS, 3);
	await shoot("g-typed", { save: "[data-rocket-instructions-save]" });
	await browser.click("[data-rocket-instructions-save]");
	await says("[data-rocket-instructions]", "migrations folder");
	await shoot("g-saved", { note: "[data-rocket-note-open]" }, 500);
	await browser.click("[data-rocket-note-open]");
	await shows("[data-rocket-note-text]");
	await shoot("g-note", { settings: `[data-rocket-pane-tab="settings"]` }, 500);
	await sized(1280, 900);
	await picture("project-memory");
	await sized(1520, 855);

	// 8. How far its threads go by themselves.
	const YOLO = `[data-rocket-choice="yolo"]`;
	const scrolledTo = (what: string) =>
		browser.evaluate(`document.querySelector(${JSON.stringify(what)}).scrollIntoView({ block: "center" })`);
	await browser.click(`[data-rocket-pane-tab="settings"]`);
	await shows(YOLO);
	await sized(1280, 900);
	await picture("project-settings");
	await sized(1520, 855);
	await scrolledTo(YOLO);
	await shoot("h-flow", { yolo: YOLO }, 700);
	await browser.click(YOLO);
	await browser.wait(`document.querySelector('${YOLO} input')?.checked === true`);
	await shoot("h-yolo", {}, 900);

	// 9. Every thread of every project.
	await browser.click("[data-rocket-side-threads-all]");
	await shows("[data-rocket-threads-page]");
	await shoot("i-threads", {}, 900);

	// The README's other pictures.
	await sized(1280, 900);
	await picture("threads");
	await browser.click(`[data-rocket-nav="projects"]`);
	await shows("[data-rocket-project-card]");
	await picture("projects");
	await browser.click(`[data-rocket-nav="home"]`);
	await shows("[data-rocket-home-composer]");
	await picture("home");
	await browser.click("[data-rocket-search]");
	await shows("[data-rocket-palette]");
	await picture("palette");
	await browser.escape();
	await browser.click(side("Mobile app"));
	await shows(`[data-rocket-threads-mode="board"]`);
	await browser.click(`[data-rocket-threads-mode="board"]`);
	await shows("[data-rocket-threads-board]");
	await picture("board", 1500);
	await browser.click(`[data-rocket-nav="settings"]`);
	for (const [name, ready] of [
		["schedules", "[data-rocket-schedule-card]"],
		["stats", "[data-rocket-stats]"],
		["api", "[data-rocket-api-url]"],
	] as const) {
		await browser.click(`[data-rocket-nav="${name}"]`);
		await shows(ready);
		await picture(name);
	}
} catch (error) {
	console.error(String(error));
	await browser.screenshot(join(OUT, "stopped.png"));
	process.exitCode = 1;
} finally {
	clearTimeout(stuck);
	for (const name of GATES) await open(name);
	await pause(200);
	await writeFile(join(OUT, "marks.json"), JSON.stringify({ marks, times }, null, "\t"));
	await page.close(context);
	await rm(scratch, { recursive: true, force: true });
}
process.exit();
