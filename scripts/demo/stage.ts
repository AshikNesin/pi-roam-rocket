// Stages the demo film's shots: a real Pi Roam server with Rocket, real sessions and tools, a model that answers from
// the script below, and a `gh` and `npm` that answer for one small made-up repository. Each shot is a still of the
// running app at twice its size, written to SHOTS with where the pointer must go. Nothing leaves this machine.

import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	owner as machineOwner,
	openPage,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { TaskKind } from "../../src/contract.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = process.env.SHOTS ?? join(tmpdir(), "rocket-film");
const PR = "https://github.com/acme/shop/pull/7";
const GOAL = "A retried webhook never charges twice.";
/** What a project tells every task in it. */
const INSTRUCTIONS = "Run npm test before a pull request. Never touch the migrations folder.";
const ASK = "Run 8 workers by default, not 4.";
const DOCS = "Fix the broken links in the guide.";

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
/** A tool that Pi Roam offers through its scripts, as a model calls it. */
const script = (tool: string, args: object) =>
	callAnswer("codemode", { code: `return await tools.${tool}(${JSON.stringify(args)});` });
/** The pull requests' last commit, as the stand-in for gh gives it, and what the agents say they checked. */
const HEAD = "9f2c41d07be1a4c2d8e35f60718293a4b5c6d7e8";
const evidence = (name: string) => join(import.meta.dirname, "evidence", name);
const BUILT = {
	files: [
		{ path: evidence("before.png"), caption: "Before: the same event, sent again, charges twice." },
		{ path: evidence("after.png"), caption: "After: it is recognised and charges nothing." },
		{ path: evidence("retry.webm"), caption: "Sending the event again three times." },
	],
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
};
const PASS = {
	files: [],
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
};
/** The other tasks on the board, each held where it should be seen. */
const OTHERS = [
	{ goal: "Search feels instant on the phone.", repository: "acme/shop-mobile", pr: 12, builds: false, passes: false },
	{ goal: "Stock counts update live.", repository: "acme/inventory", pr: 31, builds: true, passes: false },
	{ goal: "Order emails show the right total.", repository: "acme/shop", pr: 8, builds: true, passes: true },
];
const held = "npm test -- --all";
/** What the model answers, in turn, by the first message that names the job. */
const SCRIPTS: readonly (readonly [readonly string[], readonly string[]])[] = [
	...OTHERS.flatMap(({ goal, repository, pr, builds, passes }) => [
		[
			["You are reviewing", goal],
			[...(passes ? [] : [bash(held)]), script("rocket__task__review", PASS), "Approved."],
		] as const,
		[
			[goal],
			[
				...(builds ? [] : [bash(held)]),
				script("rocket__task__done", { pr: `https://github.com/${repository}/pull/${pr}`, ...BUILT }),
				"Up for review.",
			],
		] as const,
	]),
	[
		["You are reviewing"],
		[
			bash(`gh pr diff ${PR}`),
			bash("npm test"),
			script("rocket__task__review", PASS),
			"Approved. A repeated event returns before the ledger is touched, and the new test fails without the change.",
		],
	],
	[
		[DOCS],
		[
			bash("gh repo clone acme/docs repo && cd repo && npm run links"),
			"Three links point at docs.acme.io and two at docs.acme.dev. Which one is current?",
			"Thanks. Fixing them all to docs.acme.dev.",
		],
	],
	[
		[ASK],
		[
			bash(
				"gh repo clone acme/shop repo && cd repo && sed -i 's/?? 4/?? 8/' src/worker/config.ts && git commit -qam 'Run 8 workers by default' && npm test && gh pr create --fill --label quick",
			),
			"The worker now runs 8 at a time by default.\n\n- Changed one line in `src/worker/config.ts`\n- `npm test` passes\n- Opened [pull request 9](https://github.com/acme/shop/pull/9), ready to merge",
		],
	],
	[
		[GOAL],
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
			script("rocket__task__done", { pr: PR, ...BUILT }),
			"The webhook now charges once per event. All 48 tests pass, and pull request #7 is up for review.",
		],
	],
];

const scratch = await mkdtemp(join(tmpdir(), "rocket-film-"));
const bin = join(scratch, "bin");
const gates = join(scratch, "gates");
for (const dir of [OUT, bin, gates, join(scratch, "origin/src/webhooks"), join(scratch, "origin/src/worker")])
	await mkdir(dir, { recursive: true });
await mkdir(join(scratch, "origin/test"), { recursive: true });
await writeFile(join(scratch, "origin/src/webhooks/charge.ts"), BEFORE);
await writeFile(
	join(scratch, "origin/src/worker/config.ts"),
	"export const url = process.env.DATABASE_URL;\nexport const payments = process.env.PAYMENTS_KEY;\nexport const workers = process.env.WORKER_CONCURRENCY ?? 4;\n",
);
/** A line that waits until the film opens the gate. */
const gate = (name: string) => `while [ ! -e "${gates}/${name}" ]; do sleep 0.05; done`;
const open = (name: string) => writeFile(join(gates, name), "");
const executable = async (name: string, body: string) => {
	await writeFile(join(bin, name), `#!/bin/sh\n${body}`);
	await chmod(join(bin, name), 0o755);
};
await executable(
	"npm",
	`if [ "$2" = "links" ]; then echo "5 broken links in guide/"; exit 0; fi
if [ "$3" = "--all" ]; then ${gate("over")}; exit 0; fi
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
"repo clone") sleep 0.5; rm -rf "$4"; cp -r "${scratch}/origin" "$4" && cd "$4" && git init -q && git config user.name film && git config user.email film@example.com && git add -A && git commit -qm start && echo "Cloning into '$4'..." ;;
"pr create") if [ "$5" = quick ]; then echo "https://github.com/acme/shop/pull/9"; else git diff HEAD~1 > "${scratch}/patch"; echo "${PR}"; fi ;;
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
			const script = all.find(([keys]) => keys.every((key) => asked.includes(key)))?.[1] ?? ["ok"];`,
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
const shows = (what: string) => browser.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
/** A still named `name`, with the boxes of what the film points at. */
const shoot = async (name: string, targets: Record<string, string> = {}, settle = 350) => {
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
const FIELD = "[data-rocket-composer] [contenteditable], [data-rocket-composer] textarea";
/** Types `text` a few letters at a time, a still after each. */
const typed = async (name: string, field: string, text: string, letters: number) => {
	const step = process.env.FAST === "1" ? text.length : letters;
	await browser.evaluate(`document.querySelector(${JSON.stringify(field)}).spellcheck = false`);
	let at = 0;
	for (let end = step; at < text.length; end += step, at += step) {
		await browser.type(field, text.slice(at, end));
		await shoot(`${name}-${String(Math.min(end, text.length)).padStart(2, "0")}`, {}, 60);
	}
};
/** Picks the model for the next task, as a person does. */
const model = async () => {
	await browser.click("[data-providers-model-trigger]");
	await browser.click(`[data-providers-model="faux-1"]`);
	await browser.wait(`document.querySelector("[data-providers-model-trigger]").textContent.includes("Your model")`);
};
/** Takes the browser's own pointer off the page, so nothing shows as hovered. */
const away = () => browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1519, y: 3 });
const pick = async (repository: string) => {
	await browser.click("[data-rocket-repo]");
	await browser.click(`[data-rocket-option="${repository}"]`);
	await browser.wait(`document.querySelector("[data-rocket-repo]").value === "${repository}"`);
};

// A step that never comes ends the run with a picture of where it stopped.
const stuck = setTimeout(
	async () => {
		await browser.screenshot(join(OUT, "stopped.png"));
		for (const name of ["tested", "reviewed", "over"]) await open(name);
		console.error("stopped: the last still was", Object.keys(marks).at(-1));
		process.exit(1);
	},
	Number(process.env.LIMIT ?? 90) * 1000,
);

try {
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(server, { workspace: pi, by: page.as, name: "Provider" }, context);
	await page.open("/?app=rocket.app");
	await browser.call("Emulation.setDeviceMetricsOverride", {
		width: 1520,
		height: 855,
		deviceScaleFactor: 2,
		mobile: false,
	});
	await browser.settled(FIELD);
	await pick("acme/shop");
	await model();
	await browser.click(FIELD);
	await away();
	await shoot("a-home", { field: "[data-rocket-composer]", repo: "[data-rocket-repo]" });
	if (process.env.SPIKE === "1") throw new Error("spike: stopped after the first still");
	await typed("a-type", FIELD, GOAL, 2);

	// Built: the session's own steps, held at the test run.
	await browser.enter();
	await shows(`[data-rocket-open="working"]:not([data-rocket-session=""])`);
	await browser.wait(`document.body.innerText.includes("How to work")`);
	await away();
	await burst("b-live", `document.querySelector("[data-rocket-doing]")?.textContent.includes("npm test")`);
	await browser.wait(`document.querySelector("[data-rocket-doing]")?.textContent.includes("npm test")`);
	await shoot("b-testing", { doing: "[data-rocket-doing]" }, 900);
	await open("tested");

	// Reviewed by a second session, held at its own test run.
	await shows(`[data-rocket-open="reviewing"]:not([data-rocket-reviewer=""])`);
	await shoot("c-review", { status: "[data-rocket-status]" }, 1500);
	await open("reviewed");
	await shows(`[data-rocket-open="ready"]`);
	await shoot("c-ready", { diff: "[data-rocket-diff-tab]", status: "[data-rocket-status]" }, 1200);

	// Read and merged by a person.
	await browser.click("[data-rocket-diff-tab]");
	await browser.wait(
		`document.querySelector("[data-rocket-diff] > div")?.shadowRoot?.textContent.includes("idempotencyKey")`,
	);
	await shoot("d-diff", { merge: "[data-rocket-merge]", proof: "[data-rocket-proof-tab]" }, 600);
	await browser.click("[data-rocket-proof-tab]");
	await shows(`[data-rocket-review="pass"]`);
	await browser.wait(
		`[...document.querySelectorAll("[data-rocket-shown] img")].filter((one) => one.naturalWidth > 0).length === 2`,
	);
	await shoot("p-proof", {}, 600);
	const scrolled = (to: number) =>
		browser.evaluate(`(() => {
			let one = document.querySelector("[data-rocket-proof]");
			while (one.scrollHeight <= one.clientHeight || getComputedStyle(one).overflowY === "visible") one = one.parentElement;
			one.scrollTop = ${to};
		})()`);
	const SCROLLS = 14;
	for (let n = 1; n <= SCROLLS; n++) {
		await scrolled(205 * (1 - (1 - n / SCROLLS) ** 3));
		await shoot(`p-scroll-${String(n).padStart(2, "0")}`, { play: "[data-rocket-play]" }, 40);
	}
	// The recording, stepped so its stills are evenly spaced.
	await browser.click("[data-rocket-play]");
	await browser.wait(`(document.querySelector("[data-rocket-shown] video")?.currentTime ?? 0) > 0`);
	await browser.evaluate(
		`(() => { const one = document.querySelector("[data-rocket-shown] video"); one.pause(); one.controls = false; })()`,
	);
	const PLAYED = process.env.FAST === "1" ? 6 : 36;
	for (let n = 0; n < PLAYED; n++) {
		await browser.evaluate(
			`document.querySelector("[data-rocket-shown] video").currentTime = ${0.9 + (3.5 * n) / PLAYED}`,
		);
		await browser.wait(`!document.querySelector("[data-rocket-shown] video").seeking`);
		await shoot(`p-play-${String(n).padStart(2, "0")}`, {}, 60);
	}
	await scrolled(0);
	await shoot("r-proof", {}, 300);
	await scrolled(205);
	await browser.click("[data-rocket-merge]");
	await shows(`[data-rocket-open="merged"]`);
	await shoot("d-merged", { status: "[data-rocket-status]" }, 600);

	// A quick one.
	await browser.click(`[data-rocket-nav="home"]`);
	await browser.settled(FIELD);
	await model();
	await shoot("e-home", { quick: "[data-rocket-quick-mode]" });
	await browser.click("[data-rocket-quick-mode]");
	await shoot("e-quick", { quick: "[data-rocket-quick-mode]" });
	await typed("e-type", FIELD, ASK, 2);
	await browser.enter();
	await browser.wait(`document.body.innerText.includes("Do this, directly")`);
	await away();
	await burst("e-live", `document.querySelector("[data-rocket-status]")?.textContent.includes("Your turn")`);
	await shoot("e-answer", { done: "[data-rocket-done]" }, 1200);
	await browser.click("[data-rocket-done]");
	await shows(`[data-rocket-open="merged"]`);
	await shoot("e-done", {}, 500);

	// One that has to ask.
	await browser.click(`[data-rocket-nav="home"]`);
	await browser.settled(FIELD);
	await browser.click("[data-rocket-quick-mode]");
	await pick("acme/docs");
	await model();
	await browser.type(FIELD, DOCS);
	await browser.enter();
	await browser.wait(`document.querySelector("[data-rocket-waiting]")?.textContent.includes("Which one")`);
	await browser.click(`[data-rocket-nav="feed"]`);
	await shows(`[data-rocket-inbox-type="rocket.question"]`);
	await browser.click(`[data-rocket-inbox-type="rocket.question"]`);
	await shows(`[data-rocket-request-form="question"] [data-rocket-reply]`);
	await shoot("f-ask", { card: `[data-rocket-request-form="question"]`, reply: "[data-rocket-reply]" }, 600);
	await typed("f-type", "[data-rocket-reply]", "docs.acme.dev", 1);

	await server.host.root(async (ctx) => {
		for (const { goal, repository } of OTHERS)
			await makeThing(
				await ctx.get(Things, {}),
				TaskKind,
				{
					workspace: pi,
					name: goal,
					input: { goal, repository, model: { provider, model: "faux-1" as ModelId, thinking: "off" } },
					by: { kind: "person", person: page.as.person },
				},
				ctx,
			);
	}, context);
	// The board, light and dark, and between them the project's own page.
	const board = async () => {
		await browser.click(`[data-rocket-nav="board"]`);
		await shows(`[data-rocket-column="working"] [data-rocket-ticket]`);
		await shows(`[data-rocket-column="reviewing"] [data-rocket-ticket]`);
		await shows(`[data-rocket-column="ready"] [data-rocket-ticket]`);
	};
	await browser.click(`[data-rocket-tab="projects"]`);
	await board();
	await shoot("h-board", {}, 600);
	await browser.click(`[data-rocket-open-project="acme/shop"]`);
	await shows(`[data-rocket-project-page="acme/shop"] [data-rocket-composer]`);
	await model();
	await away();
	await shoot("g-project", { instructions: `[data-rocket-project-tab="about"]` }, 600);
	const RULES = `[data-rocket-instructions="acme/shop"]`;
	await browser.click(`[data-rocket-project-tab="about"]`);
	await browser.settled(`${RULES} textarea`);
	await shoot("g-rules", {}, 400);
	await typed("g-type", `${RULES} textarea`, INSTRUCTIONS, 3);
	await shoot("g-typed", { save: `${RULES} [data-rocket-instructions-save]` });
	await browser.click(`${RULES} [data-rocket-instructions-save]`);
	await browser.wait(`document.querySelector(${JSON.stringify(RULES)}).textContent.includes("Saved")`);
	await shoot("g-saved", {}, 400);
	await browser.colorScheme("dark");
	await board();
	await shoot("h-board-dark", {}, 600);

	// The README's other pictures: a busy Home, a task's question, the pages under Settings, the palette.
	await browser.colorScheme("light");
	await browser.click(`[role="tab"]:first-child`);
	await browser.click(`[data-rocket-nav="home"]`);
	await shows("[data-rocket-composer]");
	await away();
	await shoot("r-home", {}, 600);
	await browser.evaluate(
		`[...document.querySelectorAll("[data-rocket-task]")].find((one) => one.innerText.includes(${JSON.stringify(DOCS)}.slice(0, 20))).click()`,
	);
	await browser.wait(`document.querySelector("[data-rocket-waiting]")?.textContent.includes("Which one")`);
	await away();
	await shoot("r-waiting", {}, 900);
	const settings = async (page: string) => {
		if (await browser.evaluate(`document.querySelector('[data-rocket-nav="settings"]') !== null`))
			await browser.click(`[data-rocket-nav="settings"]`);
		await browser.click(`[data-rocket-nav="${page}"]`);
	};
	await settings("automations");
	await browser.settled("[data-rocket-automation-goal]");
	await browser.type("[data-rocket-automation-goal]", "Update the dependencies and fix what breaks.");
	await browser.click("[data-rocket-automation-add]");
	await shows(`[data-rocket-automation="on"]`);
	await away();
	await shoot("r-automations", {}, 600);
	await settings("stats");
	await shows("[data-rocket-stats]");
	await away();
	await shoot("r-stats", {}, 600);
	await settings("projects");
	await browser.settled(`[data-rocket-instructions="acme/shop"] textarea`);
	await away();
	await shoot("r-instructions", {}, 600);
	await browser.click(`[data-rocket-settings-back]`);
	await browser.click(`[data-rocket-nav="home"]`);
	await shows("[data-rocket-composer]");
	for (const type of ["keyDown", "keyUp"])
		await browser.call("Input.dispatchKeyEvent", {
			type,
			key: "k",
			code: "KeyK",
			windowsVirtualKeyCode: 75,
			modifiers: 2,
		});
	await shows("[data-rocket-palette]");
	await shoot("r-palette", {}, 600);
} catch (error) {
	console.error(String(error));
	await browser.screenshot(join(OUT, "stopped.png"));
	process.exitCode = 1;
} finally {
	clearTimeout(stuck);
	for (const name of ["tested", "reviewed", "over"]) await open(name);
	await pause(200);
	await writeFile(join(OUT, "marks.json"), JSON.stringify({ marks, times }, null, "\t"));
	await page.close(context);
	await rm(scratch, { recursive: true, force: true });
}
process.exit();
