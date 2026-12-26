// Fast pure unit tests for Rocket's domain modules (zero server startup, zero network, zero disk I/O).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { Automation, TaskFields } from "../src/contract.ts";
import { doingOf } from "../src/domain/doing.ts";
import { preferredModel, storedModel } from "../src/domain/model-choice.ts";
import { rank } from "../src/domain/rank.ts";
import { dueAutomations, inWords, nextRun, upcomingOf } from "../src/domain/schedule.ts";
import { statsOf } from "../src/domain/stats.ts";
import { askAgain, countChecks, keptAfter, pauseAfter, pullIn, pullViewOf, statusOf } from "../src/domain/status.ts";
import {
	hasActiveSession,
	labelOf,
	projectThreadGroups,
	repositoryOf,
	standOf,
	type ThreadSummary,
	threadSubtitle,
} from "../src/domain/task-view.ts";
import { isNewer, rocketIn, VERSION, versionIn, wayOf } from "../src/domain/update.ts";
import { plain } from "../src/domain/words.ts";
import { checksOf, parsePr, sameCommit } from "../src/server/github.ts";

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

/** One provider's rows as a picker lists them, for the model choice's tests. */
function rows(provider: string, models: readonly string[]): ProviderRows {
	return {
		provider: provider as ProviderId,
		name: "Faux",
		providerName: "Faux",
		models: models.map((id) => ({
			model: id as ProviderRows["models"][number]["model"],
			name: id,
			reasoning: false,
			contextWindow: 128_000,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		})),
	};
}

it("shows the default model in the picker, else the one picked last time", () => {
	const provider = "prov" as ProviderId;
	const listed = [rows(provider, ["faux-1", "faux-thinking"])];
	const model = (id: string, thinking: ModelChoice["thinking"] = "low"): ModelChoice => ({
		provider,
		model: id as ModelChoice["model"],
		thinking,
	});
	// While the models load nothing is chosen yet.
	assert.equal(preferredModel(undefined, model("faux-thinking"), model("faux-1")), null);
	// Pi Roam's session defaults' model wins while it is offered, with its thinking level.
	assert.deepEqual(preferredModel(listed, model("faux-thinking"), model("faux-1")), model("faux-thinking"));
	// No default, or one no longer offered: the model picked here last time.
	assert.deepEqual(preferredModel(listed, null, model("faux-1")), model("faux-1"));
	assert.deepEqual(preferredModel(listed, model("gone"), model("faux-1")), model("faux-1"));
	// Neither offered (nor picked): no preference, and the caller falls back to the first offered (`firstOffered`).
	assert.equal(preferredModel(listed, null, null), null);
	assert.equal(preferredModel(listed, model("gone"), model("gone")), null);
	assert.equal(preferredModel([rows(provider, [])], null, null), null);
});

it("reads the model remembered on this device, and ignores what it cannot", () => {
	assert.equal(storedModel(null), null);
	assert.equal(storedModel("not json"), null);
	assert.equal(storedModel("null"), null);
	assert.equal(storedModel(JSON.stringify({ provider: "p" })), null);
	assert.equal(storedModel(JSON.stringify({ provider: "", model: "m", thinking: "low" })), null);
	assert.equal(storedModel(JSON.stringify({ provider: "p", model: "m", thinking: "wrong" })), null);
	assert.deepEqual(storedModel(JSON.stringify({ provider: "p", model: "m", thinking: "low" })), {
		provider: "p",
		model: "m",
		thinking: "low",
	});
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

it("finds an automation's next run in its own time zone, and the ones that are due", () => {
	const utc = (text: string) => Date.parse(text);
	const daily = { every: "day", hours: 1, at: "09:00", zone: "America/New_York" } as const;
	assert.equal(nextRun(daily, utc("2026-01-15T12:00:00Z")), utc("2026-01-15T14:00:00Z"));
	assert.equal(nextRun(daily, utc("2026-01-15T14:00:00Z")), utc("2026-01-16T14:00:00Z"));
	assert.equal(nextRun(daily, utc("2026-07-15T12:00:00Z")), utc("2026-07-15T13:00:00Z"));
	assert.equal(nextRun(daily, utc("2026-03-07T15:00:00Z")), utc("2026-03-08T13:00:00Z"));
	const weekdays = { ...daily, every: "weekday", zone: "UTC" } as const;
	assert.equal(nextRun(weekdays, utc("2026-01-16T10:00:00Z")), utc("2026-01-19T09:00:00Z"));
	assert.equal(nextRun({ ...daily, every: "hours", hours: 6 }, 1000), 1000 + 6 * 3_600_000);
	assert.equal(inWords(weekdays), "Weekdays at 09:00");
	assert.equal(inWords({ ...daily, every: "hours", hours: 1 }), "Every hour");

	const one = { enabled: true, nextAt: 500 } as Automation;
	assert.deepEqual(
		dueAutomations([one, { ...one, enabled: false }, { ...one, nextAt: 0 }, { ...one, nextAt: 900 }], 600),
		[one],
	);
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

it("ranks repositories by what is typed", () => {
	const order = (typed: string) =>
		["acme/shop-mobile", "acme/docs", "acme/shop", "other/workshop"]
			.map((name) => ({ name, score: rank(name, typed) }))
			.filter((row) => row.score >= 0)
			.sort((a, b) => a.score - b.score)
			.map((row) => row.name);
	assert.deepEqual(order("docs"), ["acme/docs"]);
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

it("knows its version from plugin.json, whether another is newer, and how each install gets it", async () => {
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

it("normalizes repositories, classifies stands consistently, and groups project threads", () => {
	assert.equal(repositoryOf("https://github.com/acme/shop.git"), "acme/shop");
	assert.equal(repositoryOf("acme/shop/"), "acme/shop");
	assert.equal(repositoryOf("not-a-repo"), undefined);

	// Stale waiting=true never overrides terminal or stopped states; quick tasks use quick wording.
	assert.equal(standOf({ status: "stopped", waiting: true }), "stopped");
	assert.equal(standOf({ status: "merged", waiting: true }), "merged");
	assert.equal(standOf({ status: "ready", waiting: true }), "ready");
	assert.equal(labelOf({ status: "working", waiting: true, quick: true }), "Your turn");
	assert.equal(labelOf({ status: "merged", waiting: false, quick: true }), "Done");
	assert.equal(labelOf({ status: "working", waiting: true, quick: false }), "Waiting on you");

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
