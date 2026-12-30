// Fast pure unit tests for Rocket's domain modules (zero server startup, zero network, zero disk I/O).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import {
	analyzeChangedFiles,
	FILE_STATUS_LABEL,
	FILE_STATUS_LETTER,
	groupByFolder,
	muteReasonOf,
	neighborFile,
	searchChangedFiles,
} from "../src/domain/changed-files.ts";
import { doingOf } from "../src/domain/doing.ts";
import {
	activityForEvent,
	applyInstallationEvent,
	applyInstallationRepositoriesEvent,
	appName,
	checkGithubOrigin,
	installationIdOf,
	installationsFromApi,
	installUrlOf,
	manifestFor,
	manifestPageOf,
	originOf,
	pushDelivery,
	repositoriesOf,
	urlsOf,
	verifyWebhookSignature,
	webhookSignature,
} from "../src/domain/github.ts";
import { cpuPercentBetween, formatFreeBytes, hostStatusText, memoryUse } from "../src/domain/host.ts";
import {
	hasVisualMedia,
	isUiFile,
	missingVisualProof,
	missingVisualProofMessage,
	uiFilesIn,
} from "../src/domain/pr-visual.ts";
import { rank } from "../src/domain/rank.ts";
import { repositoryOf } from "../src/domain/readable.ts";
import { dueAutomations, inWords, nextRun, upcomingOf } from "../src/domain/schedule.ts";
import { countedOf, statsOf } from "../src/domain/stats.ts";
import { askAgain, countChecks, keptAfter, pauseAfter, pullViewOf, statusOf } from "../src/domain/status.ts";
import {
	clipText,
	defaultTitle,
	isBotSender,
	pushTriggerRun,
	renderTemplate,
	renderTriggerBrief,
	renderTriggerTitle,
	sampleWebhook,
	sourceLine,
	triggerMatches,
	webhookFacts,
} from "../src/domain/triggers.ts";
import {
	autoAttemptOf,
	autoAttemptText,
	isNewer,
	rocketIn,
	shouldAutoUpdate,
	VERSION,
	versionIn,
	wayOf,
} from "../src/domain/update.ts";
import { plain } from "../src/domain/words.ts";
import { checksOf, parsePr, sameCommit } from "../src/server/github.ts";
import { REVIEWER_ROLE, reviewOpening, THREAD_ROLE, threadOpening } from "../src/server/project-prompts.ts";
import { rocketRoute } from "../src/web/route.ts";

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
});

it("finds a schedule's next run in its own time zone, and the ones that are due", () => {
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

	const one = { enabled: true, nextAt: 500, every: "day", hours: 1, at: "09:00", zone: "UTC" } as const;
	assert.deepEqual(
		dueAutomations([one, { ...one, enabled: false }, { ...one, nextAt: 0 }, { ...one, nextAt: 900 }], 600),
		[one],
	);
});

it("counts what Rocket did from its threads", () => {
	const hour = 3_600_000;
	const now = Date.parse("2026-06-10T12:00:00");
	const thread = (status: string, round: number, took: number, repository = "acme/shop") =>
		countedOf({
			status: status as "working" | "done",
			repository,
			round,
			startedAt: now - took,
			updatedAt: now,
			tokens: 1000,
			micros: 250_000,
			merged: status === "merged",
			stage: "",
			proof:
				status === "merged"
					? [{ by: "reviewer", at: now, round, pass: true, commit: "", checked: [], note: "" }]
					: [],
		});
	const stats = statsOf(
		[
			thread("merged", 1, hour),
			thread("merged", 3, 3 * hour),
			thread("merged", 1, 2 * hour),
			thread("working", 0, hour, "acme/docs"),
			thread("needs", 0, hour),
		],
		now,
	);
	assert.equal(stats.threads, 5);
	assert.equal(stats.merged, 3);
	assert.equal(stats.working, 1);
	assert.equal(stats.needs, 1);
	assert.equal(stats.firstPass, 2 / 3);
	assert.equal(stats.medianMs, 2 * hour);
	assert.equal(stats.tokens, 5000);
	assert.equal(stats.micros, 1_250_000);
	assert.deepEqual(stats.repositories[0], {
		repository: "acme/shop",
		threads: 4,
		merged: 3,
		tokens: 4000,
		micros: 1_000_000,
	});
	assert.equal(stats.days.length, 14);
	assert.deepEqual(stats.days.at(-1), { day: "2026-06-10", started: 5, merged: 3 });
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
	assert.equal(doingOf([call("rocket__project__report", { summary: "x" })]), "Reporting to the coordinator");
	assert.equal(doingOf([call("oddity", {})]), "Using oddity");
	assert.equal(doingOf([{ type: "thinking" }]), "");
	assert.equal(doingOf([call("bash", { command: "x".repeat(400) })]).length, "Running ".length + 120);
});

it("lists the next runs across the schedules that are on", () => {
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
	const press = { kind: "press", source: "key" } as const;
	const command = { kind: "command", why: "folder", command: "git pull" } as const;
	const failed = { version: "3.0.0", outcome: "failed" } as const;
	assert.deepEqual(autoAttemptOf(autoAttemptText(failed)), failed);
	assert.equal(autoAttemptOf("not json"), undefined);
	assert.equal(autoAttemptOf('{"version":"3.0.0","outcome":"bogus"}'), undefined);
	assert.equal(
		shouldAutoUpdate({ newer: "3.0.0", way: press, automatic: true, busy: undefined, attempted: undefined }),
		true,
	);
	assert.equal(
		shouldAutoUpdate({ newer: "3.0.0", way: press, automatic: true, busy: undefined, attempted: failed }),
		false,
	);
	assert.equal(
		shouldAutoUpdate({ newer: "3.1.0", way: press, automatic: true, busy: undefined, attempted: failed }),
		true,
	);
	assert.equal(
		shouldAutoUpdate({ newer: "3.0.0", way: command, automatic: true, busy: undefined, attempted: undefined }),
		false,
	);
	assert.equal(
		shouldAutoUpdate({ newer: "3.0.0", way: press, automatic: false, busy: undefined, attempted: undefined }),
		false,
	);
	assert.equal(
		shouldAutoUpdate({ newer: "3.0.0", way: press, automatic: true, busy: "updating", attempted: undefined }),
		false,
	);
});

it("reads host CPU deltas, RAM use and free memory in short units", () => {
	assert.equal(cpuPercentBetween({ idle: 100, total: 400 }, { idle: 130, total: 500 }), 70);
	assert.equal(cpuPercentBetween({ idle: 100, total: 400 }, { idle: 100, total: 400 }), undefined);
	assert.deepEqual(memoryUse(1000, 310), { ramPercent: 69, freeBytes: 310 });
	assert.deepEqual(memoryUse(0, 10), { ramPercent: 0, freeBytes: 0 });
	assert.equal(formatFreeBytes(14 * 1024 ** 3), "14G");
	assert.equal(formatFreeBytes(512 * 1024 ** 2), "512M");
	assert.equal(formatFreeBytes(0), "0B");
	assert.equal(
		hostStatusText({ cpuPercent: 70.4, ramPercent: 31.2, freeBytes: 14 * 1024 ** 3 }),
		"CPU 70% · RAM 31% · 14G free",
	);
	assert.equal(
		hostStatusText({ cpuPercent: null, ramPercent: 31.2, freeBytes: 14 * 1024 ** 3 }),
		"CPU – · RAM 31% · 14G free",
	);
});

it("normalizes repositories", () => {
	assert.equal(repositoryOf("https://github.com/acme/shop.git"), "acme/shop");
	assert.equal(repositoryOf("acme/shop/"), "acme/shop");
	assert.equal(repositoryOf("not-a-repo"), undefined);
});

it("sends old task and /p/<owner>/<name> links to Home, and keeps a project's thread and tab in its address", () => {
	assert.deepEqual(rocketRoute.parse(["p", "acme", "shop"]), { value: { view: "home" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["p", "scratch"]), { value: { view: "home" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["p", "acme", "shop", "t", "task-1"]), { value: { view: "home" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["t", "task-1", "diff"]), { value: { view: "home" }, inner: [] });
	assert.deepEqual(rocketRoute.parse([]), { value: { view: "home" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["inbox"]), { value: { view: "inbox" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["inbox", "needs"]), { value: { view: "inbox", inbox: "needs" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["inbox", "stopped"]), {
		value: { view: "inbox", inbox: "stopped" },
		inner: [],
	});
	assert.deepEqual(rocketRoute.parse(["threads"]), { value: { view: "threads" }, inner: [] });
	// The old Library address and the Inbox's former All tab land on Threads.
	assert.deepEqual(rocketRoute.parse(["library"]), { value: { view: "threads" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["inbox", "all"]), { value: { view: "threads" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["schedules"]), { value: { view: "schedules" }, inner: [] });
	assert.equal(rocketRoute.parse(["board"]), undefined);
	assert.equal(rocketRoute.parse(["repositories"]), undefined);
	assert.deepEqual(rocketRoute.parse(["space", "s1"]), { value: { view: "projects", space: "s1" }, inner: [] });
	assert.deepEqual(rocketRoute.parse(["space", "s1", "t", "thread-2"]), {
		value: { view: "projects", space: "s1", thread: "thread-2" },
		inner: [],
	});
	assert.deepEqual(rocketRoute.parse(["space", "s1", "t", "thread-2", "proof"]), {
		value: { view: "projects", space: "s1", thread: "thread-2", tab: "proof" },
		inner: [],
	});
	assert.equal(rocketRoute.parse(["space", "s1", "t", "thread-2", "nope"]), undefined);
	assert.deepEqual(rocketRoute.format({ view: "home" }), []);
	assert.deepEqual(rocketRoute.format({ view: "inbox" }), ["inbox"]);
	assert.deepEqual(rocketRoute.format({ view: "inbox", inbox: "stopped" }), ["inbox", "stopped"]);
	assert.deepEqual(rocketRoute.format({ view: "threads" }), ["threads"]);
	assert.deepEqual(rocketRoute.format({ view: "projects", space: "s1" }), ["space", "s1"]);
	assert.deepEqual(rocketRoute.format({ view: "projects", space: "s1", thread: "thread-2", tab: "diff" }), [
		"space",
		"s1",
		"t",
		"thread-2",
		"diff",
	]);
});

it("builds a GitHub App manifest for an origin, with unique names and exact URLs", () => {
	assert.equal(appName("a1b2c3d4ff"), "Rocket-a1b2c3d4");
	const origin = "https://pi.example.test";
	const manifest = manifestFor(origin, "Rocket-a1b2c3d4");
	assert.deepEqual(manifest, {
		name: "Rocket-a1b2c3d4",
		url: origin,
		description: "Rocket connects GitHub repositories to this Pi.",
		hook_attributes: { url: "https://pi.example.test/x/rocket/github/webhook", active: true },
		redirect_url: "https://pi.example.test/x/rocket/github/callback",
		setup_url: "https://pi.example.test/x/rocket/github/installed",
		public: false,
		default_permissions: { contents: "read", issues: "write", pull_requests: "write" },
		default_events: ["issues", "issue_comment", "pull_request", "pull_request_review"],
	});
	assert.deepEqual(urlsOf(origin), {
		callback: "https://pi.example.test/x/rocket/github/callback",
		installed: "https://pi.example.test/x/rocket/github/installed",
		webhook: "https://pi.example.test/x/rocket/github/webhook",
	});
	assert.equal(manifestPageOf("https://github.com/", "s 1"), "https://github.com/settings/apps/new?state=s%201");
	assert.equal(
		installUrlOf("https://github.com", "rocket-test", "s 1"),
		"https://github.com/apps/rocket-test/installations/new?state=s%201",
	);
});

it("checks a GitHub public origin: public HTTPS hosts, dev loopback, and the test override", () => {
	assert.equal(originOf("https://pi.example.test"), "https://pi.example.test");
	assert.equal(originOf("not a url"), undefined);
	assert.equal(originOf("ftp://pi.example.test"), undefined);
	assert.equal(originOf("https://pi.example.test/path"), undefined);
	const rules = {
		hosts: new Set(["pi.example.test"]),
		hostedOrigins: ["https://pi.example.test"],
		allowLoopback: false,
	};
	const good = checkGithubOrigin("https://pi.example.test", rules);
	assert.deepEqual(
		[good.usable, good.reason, good.webhookUrl],
		[true, "", "https://pi.example.test/x/rocket/github/webhook"],
	);
	assert.equal(checkGithubOrigin("http://pi.example.test", rules).usable, false);
	assert.equal(checkGithubOrigin("https://other.example.test", rules).usable, false);
	assert.match(checkGithubOrigin("http://127.0.0.1:8799", rules).reason, /pi\.example\.test/);
	assert.equal(checkGithubOrigin("http://127.0.0.1:8799", { ...rules, allowLoopback: true }).usable, true);
	assert.equal(
		checkGithubOrigin("http://127.0.0.1:8799", { ...rules, override: "https://pi.example.test" }).usable,
		false,
	);
	assert.equal(
		checkGithubOrigin("https://pi.example.test/", { ...rules, override: "https://pi.example.test" }).usable,
		true,
	);
});

it("verifies GitHub webhook signatures over the exact bytes", () => {
	const secret = "whsec_test";
	const body = new TextEncoder().encode('{"zen":"Keep it logically awesome."}');
	const header = webhookSignature(secret, body);
	assert.equal(verifyWebhookSignature(secret, body, header), true);
	assert.equal(verifyWebhookSignature(secret, body, header.replace("sha256=", "sha1=")), false);
	assert.equal(verifyWebhookSignature(secret, body, null), false);
	assert.equal(verifyWebhookSignature("wrong", body, header), false);
	assert.equal(verifyWebhookSignature(secret, new TextEncoder().encode("{}"), header), false);
	// Uppercase hex is the same bytes.
	assert.equal(verifyWebhookSignature(secret, body, header.toUpperCase().replace("SHA256=", "sha256=")), true);
});

it("summarises webhook deliveries and applies installation events to the cache", () => {
	const at = 1_700_000_000_000;
	const ping = activityForEvent("ping", "d1", { zen: "hi" }, at);
	assert.deepEqual([ping.event, ping.status, ping.note, ping.at], ["ping", "ok", "Webhook connected.", at]);
	const issue = activityForEvent("issues", "d2", { action: "opened", repository: { full_name: "acme/shop" } }, at);
	assert.deepEqual([issue.status, issue.repo, issue.action], ["ignored", "acme/shop", "opened"]);
	assert.match(issue.note, /Ignored issues/);
	const install = activityForEvent(
		"installation",
		"d3",
		{ action: "created", installation: { id: 7, account: { login: "ashik" } } },
		at,
	);
	assert.deepEqual([install.status, install.note], ["ok", "Installation created for ashik."]);

	let installations = installationsFromApi([
		{ id: 7, account: { login: "ashik", type: "User" }, created_at: "2026-01-01T00:00:00Z" },
	]);
	assert.equal(installations.length, 1);
	assert.deepEqual(
		installations.map((one) => [one.id, one.account, one.accountType]),
		[[7, "ashik", "User"]],
	);
	assert.deepEqual(
		repositoriesOf([
			{ full_name: "acme/shop", private: true, description: "Shop" },
			{ full_name: "acme/shop", private: false },
			{ name: "docs", private: false },
			{ nope: true },
		]),
		[
			{ name: "acme/shop", private: true, about: "Shop" },
			{ name: "docs", private: false, about: "" },
		],
	);
	installations = applyInstallationEvent(installations, {
		action: "created",
		installation: { id: 7, account: { login: "ashik", type: "User" } },
		repositories: [{ full_name: "acme/shop", private: false, description: "Shop" }],
	});
	assert.deepEqual(
		installations[0]?.repositories.map((one) => one.name),
		["acme/shop"],
	);
	installations = applyInstallationRepositoriesEvent(installations, {
		action: "added",
		installation: { id: 7, account: { login: "ashik", type: "User" } },
		repositories_added: [{ full_name: "acme/docs", private: false }],
		repositories_removed: [],
	});
	assert.deepEqual(
		installations[0]?.repositories.map((one) => one.name),
		["acme/shop", "acme/docs"],
	);
	installations = applyInstallationRepositoriesEvent(installations, {
		action: "removed",
		installation: { id: 7 },
		repositories_added: [],
		repositories_removed: [{ full_name: "acme/shop" }],
	});
	assert.deepEqual(
		installations[0]?.repositories.map((one) => one.name),
		["acme/docs"],
	);
	installations = applyInstallationEvent(installations, { action: "deleted", installation: { id: 7 } });
	assert.deepEqual(installations, []);
	assert.equal(installationIdOf("42"), 42);
	assert.equal(installationIdOf("0"), undefined);
});

it("bounds the delivery activity log and dedupes by delivery id", () => {
	const base = {
		event: "ping",
		repo: "",
		action: "",
		status: "ok",
		note: "",
		at: 1,
	};
	let items: ReturnType<typeof pushDelivery>["items"] = [];
	const first = pushDelivery(items, { ...base, delivery: "a" }, 2);
	assert.equal(first.added, true);
	items = first.items;
	const dup = pushDelivery(items, { ...base, delivery: "a" }, 2);
	assert.equal(dup.added, false);
	items = pushDelivery(items, { ...base, delivery: "b" }, 2).items;
	const over = pushDelivery(items, { ...base, delivery: "c" }, 2);
	assert.deepEqual(
		over.items.map((one) => one.delivery),
		["c", "b"],
	);
	assert.equal(over.added, true);
});

const triggerBase = {
	id: "t1",
	name: "Triage",
	enabled: true,
	repository: "",
	event: "issues" as const,
	action: "",
	labels: [] as string[],
	author: "",
	branch: "",
	do: "start-thread" as const,
	type: "work" as const,
	workflow: "" as const,
	title: "",
	brief: "Handle {{issue.title}}",
	ignoreBots: true,
};

const issuePayload = (extra: Record<string, unknown> = {}) => ({
	action: "opened",
	repository: { full_name: "Acme/Shop", html_url: "https://github.com/Acme/Shop" },
	sender: { login: "octocat", type: "User" },
	issue: {
		number: 12,
		title: "Broken login",
		body: "Steps to reproduce",
		html_url: "https://github.com/Acme/Shop/issues/12",
		labels: [{ name: "bug" }, { name: "Urgent" }],
		user: { login: "Alice" },
	},
	...extra,
});

it("matches GitHub triggers on event, installed repository, action, labels, author and PR branch", () => {
	const options = { installedRepositories: ["acme/shop", "acme/docs"], appSlug: "rocket-app" };
	const payload = issuePayload();
	assert.equal(triggerMatches(triggerBase, { ...options, event: "issues", payload, delivery: "d1" }), true);
	// Installed repositories compare case-insensitively; uninstalled repos never match.
	assert.equal(
		triggerMatches({ ...triggerBase, repository: "acme/shop" }, { ...options, event: "issues", payload }),
		true,
	);
	assert.equal(
		triggerMatches({ ...triggerBase, repository: "acme/other" }, { ...options, event: "issues", payload }),
		false,
	);
	assert.equal(
		triggerMatches(triggerBase, {
			...options,
			installedRepositories: ["acme/other"],
			event: "issues",
			payload,
		}),
		false,
	);
	// Event, action, enabled.
	assert.equal(triggerMatches(triggerBase, { ...options, event: "issue_comment", payload }), false);
	assert.equal(triggerMatches({ ...triggerBase, action: "opened" }, { ...options, event: "issues", payload }), true);
	assert.equal(triggerMatches({ ...triggerBase, action: "closed" }, { ...options, event: "issues", payload }), false);
	assert.equal(triggerMatches({ ...triggerBase, enabled: false }, { ...options, event: "issues", payload }), false);
	// Labels: every named label must be present (case-insensitive).
	assert.equal(
		triggerMatches({ ...triggerBase, labels: ["bug", "urgent"] }, { ...options, event: "issues", payload }),
		true,
	);
	assert.equal(
		triggerMatches({ ...triggerBase, labels: ["bug", "missing"] }, { ...options, event: "issues", payload }),
		false,
	);
	// Author is the issue author; comments use the comment author; reviews use the reviewer.
	assert.equal(triggerMatches({ ...triggerBase, author: "alice" }, { ...options, event: "issues", payload }), true);
	assert.equal(triggerMatches({ ...triggerBase, author: "bob" }, { ...options, event: "issues", payload }), false);
	const commentPayload = {
		action: "created",
		repository: { full_name: "acme/shop" },
		sender: { login: "bob", type: "User" },
		issue: payload.issue,
		comment: { body: "Me too", html_url: "https://github.com/acme/shop/issues/12#c1", user: { login: "Bob" } },
	};
	const commentTrigger = { ...triggerBase, event: "issue_comment" as const, author: "bob" };
	assert.equal(triggerMatches(commentTrigger, { ...options, event: "issue_comment", payload: commentPayload }), true);
	assert.equal(
		triggerMatches(
			{ ...commentTrigger, author: "alice" },
			{ ...options, event: "issue_comment", payload: commentPayload },
		),
		false,
	);
	const prPayload = {
		action: "synchronize",
		repository: { full_name: "acme/shop" },
		sender: { login: "octocat", type: "User" },
		pull_request: {
			number: 45,
			title: "Trim names",
			body: "Body",
			html_url: "https://github.com/acme/shop/pull/45",
			draft: false,
			labels: [{ name: "bug" }],
			user: { login: "Alice" },
			head: { ref: "fix/trim" },
			base: { ref: "main" },
		},
	};
	const prTrigger = { ...triggerBase, event: "pull_request" as const, action: "synchronize", branch: "fix/trim" };
	assert.equal(triggerMatches(prTrigger, { ...options, event: "pull_request", payload: prPayload }), true);
	assert.equal(
		triggerMatches({ ...prTrigger, branch: "main" }, { ...options, event: "pull_request", payload: prPayload }),
		false,
	);
	assert.equal(
		triggerMatches({ ...triggerBase, branch: "main" }, { ...options, event: "issues", payload }),
		false,
		"branch filters only match PRs",
	);
});

it("detects bots, including the App's own bot login, unless a trigger allows them", () => {
	const facts = (sender: { login: string; type: string }) => webhookFacts("issues", issuePayload({ sender }), "d1");
	assert.equal(isBotSender(facts({ login: "dependabot[bot]", type: "User" })), true);
	assert.equal(isBotSender(facts({ login: "someone", type: "Bot" })), true);
	assert.equal(isBotSender(facts({ login: "rocket-app[bot]", type: "User" }), "rocket-app"), true);
	assert.equal(isBotSender(facts({ login: "rocket-app", type: "User" }), "rocket-app"), false);
	assert.equal(isBotSender(facts({ login: "octocat", type: "User" }), "rocket-app"), false);
	const options = { installedRepositories: ["acme/shop"], appSlug: "rocket-app" };
	const botPayload = issuePayload({ sender: { login: "rocket-app[bot]", type: "Bot" } });
	assert.equal(triggerMatches(triggerBase, { ...options, event: "issues", payload: botPayload }), false);
	assert.equal(
		triggerMatches({ ...triggerBase, ignoreBots: false }, { ...options, event: "issues", payload: botPayload }),
		true,
	);
	const botLoginPayload = issuePayload({ sender: { login: "dependabot[bot]", type: "User" } });
	assert.equal(triggerMatches(triggerBase, { ...options, event: "issues", payload: botLoginPayload }), false);
});

it("renders only whitelisted placeholders, bounded, and builds default titles", () => {
	const issueFacts = webhookFacts("issues", issuePayload(), "del-1");
	const values = renderTemplate(
		"{{event}}/{{action}} {{repo.full_name}} {{repo.url}} {{sender.login}} {{delivery}} #{{issue.number}} {{issue.title}} {{issue.url}} {{issue.labels}} by {{issue.author}} {{issue.body}}",
		issueFacts,
	);
	assert.equal(
		values,
		"issues/opened Acme/Shop https://github.com/Acme/Shop octocat del-1 #12 Broken login https://github.com/Acme/Shop/issues/12 bug, Urgent by Alice Steps to reproduce",
	);
	assert.equal(
		renderTemplate("{{unknown}} {{__proto__}} {{constructor}} {{process.exit()}} ok", issueFacts),
		"    ok",
	);
	const prFacts = webhookFacts("pull_request", {
		action: "opened",
		repository: { full_name: "acme/shop", html_url: "https://github.com/acme/shop" },
		sender: { login: "octocat", type: "User" },
		pull_request: {
			number: 45,
			title: "Trim names",
			body: "PR body",
			html_url: "https://github.com/acme/shop/pull/45",
			draft: true,
			user: { login: "Alice" },
			head: { ref: "fix/trim" },
			base: { ref: "main" },
		},
	});
	assert.equal(
		renderTemplate(
			"{{pr.number}} {{pr.title}} {{pr.body}} {{pr.url}} {{pr.branch}} {{pr.base}} {{pr.author}} {{pr.draft}}",
			prFacts,
		),
		"45 Trim names PR body https://github.com/acme/shop/pull/45 fix/trim main Alice true",
	);
	const commentFacts = webhookFacts("pull_request_review", {
		action: "submitted",
		repository: { full_name: "acme/shop" },
		sender: { login: "rev", type: "User" },
		pull_request: {
			number: 45,
			title: "Trim names",
			html_url: "https://github.com/acme/shop/pull/45",
			head: { ref: "fix/trim" },
		},
		issue: payloadIssue(),
		comment: { body: "Note", html_url: "https://github.com/acme/shop/pull/45#c", user: { login: "rev" } },
		review: { state: "approved", user: { login: "rev" } },
	});
	assert.equal(
		renderTemplate("{{comment.body}} {{comment.url}} {{comment.author}} {{review.state}}", commentFacts),
		"Note https://github.com/acme/shop/pull/45#c rev approved",
	);
	assert.equal(defaultTitle(issueFacts), "Issue #12: Broken login");
	assert.equal(defaultTitle(prFacts), "PR #45: Trim names");
	assert.equal(
		defaultTitle(webhookFacts("issues", { repository: { full_name: "acme/shop" } })),
		"issues on acme/shop",
	);
	assert.equal(renderTriggerTitle("", issueFacts), "Issue #12: Broken login");
	assert.equal(renderTriggerTitle("  {{ issue.title }}\n now  ", issueFacts), "Broken login now");
	assert.equal(clipText("1234567890", 5), "1234…");
	assert.equal(clipText("short", 10), "short");
	const brief = renderTriggerBrief("Do {{issue.title}}", issueFacts, "start-thread");
	assert.match(
		brief,
		/^Do Broken login\n\nFrom GitHub: issues\.opened · Issue #12 · Acme\/Shop · https:\/\/github\.com\/Acme\/Shop\/issues\/12$/,
	);
	const already = renderTriggerBrief("See {{issue.url}}", issueFacts, "start-thread");
	assert.equal(already, "See https://github.com/Acme/Shop/issues/12");
	assert.equal(renderTriggerBrief("Tell {{issue.title}}", issueFacts, "tell-coordinator"), "Tell Broken login");
	assert.match(sourceLine(prFacts), /PR #45/);
	// Templates bound long rendered output.
	const huge = renderTemplate(
		"{{issue.body}}",
		webhookFacts("issues", issuePayload({ issue: { number: 1, title: "T", body: "x".repeat(500) } })),
		100,
	);
	assert.equal(huge.length, 100);
});

it("keeps trigger runs newest first and bounded, and samples every event", () => {
	const runs = pushTriggerRun([{ n: 1 }, { n: 2 }], { n: 3 }, 2);
	assert.deepEqual(runs, [{ n: 3 }, { n: 1 }]);
	for (const event of ["issues", "issue_comment", "pull_request", "pull_request_review"] as const) {
		const sample = sampleWebhook(event, "acme/shop");
		const facts = webhookFacts(sample.event, sample.payload, sample.delivery);
		assert.equal(facts.event, event);
		assert.equal(facts.repo.fullName, "acme/shop");
		assert.ok(facts.sender.login.length > 0);
		assert.ok(facts.issue !== undefined || facts.pr !== undefined);
	}
});

function payloadIssue() {
	return {
		number: 12,
		title: "Broken login",
		body: "Steps",
		html_url: "https://github.com/Acme/Shop/issues/12",
		labels: [{ name: "bug" }],
		user: { login: "Alice" },
	};
}

type DiffFile = import("../src/contract.ts").FileDiff;

function changed(name: string, extra: Partial<DiffFile> = {}): DiffFile {
	return {
		name,
		html: "",
		status: "modified",
		additions: 1,
		deletions: 0,
		binary: false,
		...extra,
	};
}

it("groups changed files by folder and counts each folder's changes", () => {
	const triage = analyzeChangedFiles([
		changed("src/a.ts", { additions: 3, deletions: 1 }),
		changed("src/b.ts", { additions: 2, deletions: 4 }),
		changed("src/nested/c.ts", { additions: 5, deletions: 0 }),
		changed("README.md", { additions: 1, deletions: 0 }),
		changed("package.json", { additions: 1, deletions: 1 }),
		changed("package-lock.json", { additions: 9, deletions: 9 }),
	]);
	assert.deepEqual(
		triage.groups.map((group) => ({
			folder: group.folder,
			count: group.count,
			additions: group.additions,
			deletions: group.deletions,
			changed: group.changed,
			files: group.files.map((entry) => entry.file.name),
		})),
		[
			{
				folder: "src",
				count: 2,
				additions: 5,
				deletions: 5,
				changed: 10,
				files: ["src/b.ts", "src/a.ts"],
			},
			{
				folder: "src/nested",
				count: 1,
				additions: 5,
				deletions: 0,
				changed: 5,
				files: ["src/nested/c.ts"],
			},
			{
				folder: "",
				count: 2,
				additions: 2,
				deletions: 1,
				changed: 3,
				files: ["package.json", "README.md"],
			},
		],
	);
	const entries = triage.entries;
	assert.equal(entries.length, 6);
	assert.equal(triage.importantCount, 5);
	assert.equal(triage.skippedCount, 1);
	assert.equal(triage.additions, 21);
	assert.equal(triage.deletions, 15);
	assert.deepEqual(
		triage.skipped.map((entry) => entry.file.name),
		["package-lock.json"],
	);
	assert.deepEqual(
		groupByFolder(entries).map((group) => group.folder),
		["src", "src/nested", ""],
	);
});

it("ranks source first, then tests, config and docs, breaking ties by changed lines and path", () => {
	const triage = analyzeChangedFiles([
		changed("docs/guide.md", { additions: 20, deletions: 10 }),
		changed("README.md", { additions: 1, deletions: 0 }),
		changed("config/tsconfig.json", { additions: 15, deletions: 5 }),
		changed("tests/app.test.ts", { additions: 8, deletions: 2 }),
		changed("src/z.ts", { additions: 1, deletions: 1 }),
		changed("src/a.ts", { additions: 2, deletions: 0 }),
		changed("src/big.ts", { additions: 4, deletions: 1 }),
	]);
	assert.deepEqual(
		triage.entries.map((entry) => entry.file.name),
		["src/big.ts", "src/a.ts", "src/z.ts", "tests/app.test.ts", "config/tsconfig.json", "docs/guide.md", "README.md"],
	);
	assert.deepEqual(
		triage.entries.map((entry) => [entry.file.name, entry.kind, entry.rank]),
		[
			["src/big.ts", "source", 0],
			["src/a.ts", "source", 0],
			["src/z.ts", "source", 0],
			["tests/app.test.ts", "tests", 1],
			["config/tsconfig.json", "config", 2],
			["docs/guide.md", "docs", 3],
			["README.md", "docs", 3],
		],
	);
	assert.deepEqual(
		triage.groups.map((group) => [group.folder, group.count]),
		[
			["src", 3],
			["tests", 1],
			["config", 1],
			["docs", 1],
			["", 1],
		],
	);
	assert.equal(triage.skippedCount, 0);
});

it("mutes lockfiles, generated and vendored files, minified files, maps, snapshots and binary assets last", () => {
	const mutedNames: readonly [string, string][] = [
		["package-lock.json", "lockfile"],
		["pnpm-lock.yaml", "lockfile"],
		["yarn.lock", "lockfile"],
		["bun.lockb", "lockfile"],
		["Cargo.lock", "lockfile"],
		["go.sum", "lockfile"],
		["composer.lock", "lockfile"],
		["dist/app.js", "generated"],
		["vendor/lib.ts", "vendored"],
		["node_modules/pkg/index.js", "vendored"],
		["src/app.min.js", "minified"],
		["src/app.bundle.js", "minified"],
		["src/app.js.map", "source map"],
		["src/__snapshots__/app.test.ts.snap", "snapshot"],
		["src/thing.snap", "snapshot"],
		["assets/logo.png", "binary asset"],
		["src/schema.pb.go", "generated"],
		["src/thing.generated.ts", "generated"],
	];
	for (const [name, reason] of mutedNames) {
		assert.equal(muteReasonOf(changed(name)), reason, name);
	}
	assert.equal(muteReasonOf(changed("src/data.ts", { binary: true })), "binary");
	for (const name of ["src/app.ts", "src/app.test.ts", "package.json", "go.mod", "docs/guide.md", "Makefile"]) {
		assert.equal(muteReasonOf(changed(name)), undefined, name);
	}
	const files = [
		...mutedNames.map(([name], index) => changed(name, { additions: index + 1 })),
		changed("src/app.ts", { additions: 2 }),
		changed("src/app.test.ts", { additions: 1 }),
		changed("package.json", { additions: 1 }),
	];
	const triage = analyzeChangedFiles(files);
	assert.equal(triage.entries.length, files.length);
	assert.equal(triage.importantCount, 3);
	assert.equal(triage.skippedCount, mutedNames.length);
	assert.deepEqual(
		triage.entries.slice(0, 3).map((entry) => entry.file.name),
		["src/app.ts", "src/app.test.ts", "package.json"],
	);
	assert.ok(triage.entries.slice(3).every((entry) => entry.muted));
	assert.equal(triage.skipped.length, mutedNames.length);
	assert.ok(triage.groups.every((group) => group.files.every((entry) => !entry.muted)));
	// Muted files are still there, sorted by changed lines then path.
	const skipped = triage.skipped.map((entry) => [entry.file.name, entry.changed]);
	assert.ok(skipped.every(([, changedLines]) => typeof changedLines === "number"));
	assert.deepEqual(
		triage.skipped.map((entry) => entry.changed),
		[...triage.skipped.map((entry) => entry.changed)].sort((a, b) => b - a),
	);
});

it("moves between files skipping muted ones unless asked, and finds files by path", () => {
	const triage = analyzeChangedFiles([
		changed("src/a.ts", { additions: 3 }),
		changed("src/b.ts", { additions: 2 }),
		changed("package-lock.json", { additions: 5 }),
		changed("src/c.ts", { additions: 1 }),
	]);
	const names = triage.entries.map((entry) => entry.file.name);
	assert.deepEqual(names, ["src/a.ts", "src/b.ts", "src/c.ts", "package-lock.json"]);
	assert.equal(neighborFile(triage.entries, "src/a.ts", 1, false)?.file.name, "src/b.ts");
	assert.equal(neighborFile(triage.entries, "src/c.ts", 1, false), undefined);
	assert.equal(neighborFile(triage.entries, "src/c.ts", 1, true)?.file.name, "package-lock.json");
	assert.equal(neighborFile(triage.entries, "package-lock.json", -1, false)?.file.name, "src/c.ts");
	assert.equal(neighborFile(triage.entries, "package-lock.json", -1, true)?.file.name, "src/c.ts");
	assert.equal(neighborFile(triage.entries, "package-lock.json", 1, true), undefined);
	assert.equal(neighborFile(triage.entries, "src/a.ts", -1, false), undefined);
	assert.equal(neighborFile(triage.entries, "missing.ts", 1, true), undefined);

	assert.equal(searchChangedFiles(triage.entries, "").length, 4);
	assert.deepEqual(
		searchChangedFiles(triage.entries, "lock").map((entry) => entry.file.name),
		["package-lock.json"],
	);
	assert.deepEqual(
		searchChangedFiles(triage.entries, "src/b").map((entry) => entry.file.name),
		["src/b.ts"],
	);
	assert.deepEqual(searchChangedFiles(triage.entries, "nothing-like-this"), []);
});

it("labels every file status", () => {
	for (const status of ["added", "modified", "deleted", "renamed", "copied"] as const) {
		assert.ok(FILE_STATUS_LABEL[status].length > 0);
		assert.equal(FILE_STATUS_LETTER[status].length, 1);
	}
});

it("tells every thread to make its pull request visual and concise", () => {
	const workflow = { pullRequest: true, review: false, proof: false, merge: "ask" } as const;
	const opening = threadOpening({ type: "work", repository: "acme/shop", brief: "Do it.", workflow });
	for (const prompt of [THREAD_ROLE, opening]) {
		assert.match(prompt, /description (?:must say|says) what changed and how you checked it/);
		assert.match(prompt, /screenshots/);
		assert.match(prompt, /before\/after/);
		assert.match(prompt, /short (?:screen recording\/)?video/);
		assert.match(prompt, /interaction.*motion.*makes sense/);
		assert.match(prompt, /only media that makes sense/);
		assert.match(prompt, /show-me[- ]style/);
		assert.match(prompt, /gh pr create\/edit --attach <file>/);
		assert.match(prompt, /uploads\.sh <file>/);
	}
	assert.match(THREAD_ROLE, /browser\/Playwright screenshots|short recording/);
	assert.match(THREAD_ROLE, /Mermaid for flows/);
	assert.match(THREAD_ROLE, /diff, component, call-tree or file-tree sketch/);
	assert.match(THREAD_ROLE, /refused at hand-over/);
	assert.match(opening, /always shows UI\/visible changes/);
	const direct = threadOpening({
		type: "work",
		repository: "acme/shop",
		brief: "Do it.",
		workflow: { ...workflow, pullRequest: false },
	});
	assert.doesNotMatch(direct, /screenshots|short video|show-me-style/);
	const research = threadOpening({ type: "research", repository: "acme/shop", brief: "Find out.", workflow });
	assert.doesNotMatch(research, /screenshots|short video|show-me-style/);
	const reviewer = reviewOpening({ pr: PR, brief: "Do it.", repository: "acme/shop" });
	assert.match(
		REVIEWER_ROLE,
		/Fail a UI or visible change whose pull request description has no embedded screenshots or video/,
	);
	assert.match(REVIEWER_ROLE, /does not say what changed and how it was checked/);
	assert.match(REVIEWER_ROLE, /Keep findings to must-fix problems/);
	assert.match(reviewer, /description says what changed and how it was checked/);
	assert.match(reviewer, /missing visual proof is a finding/);
});

it("decides which changed files are UI or visible and need visual proof", () => {
	const ui = [
		"src/web/App.tsx",
		"src/web/components/Button.jsx",
		"app/pages/index.vue",
		"src/Widget.svelte",
		"public/index.html",
		"styles/app.css",
		"src/theme.scss",
		"src/theme.less",
		"src/web/components/panel.ts",
		"frontend/app.js",
		"srcwebApp.tsx",
	];
	for (const file of ui) assert.equal(isUiFile(file), true, file);
	const notUi = [
		"src/server/github.ts",
		"src/domain/project.ts",
		"src/web/App.test.tsx",
		"test/App.tsx",
		"src/web/Button.stories.tsx",
		"src/web/__snapshots__/App.tsx.snap",
		"src/web/types.d.ts",
		"node_modules/pkg/styles.css",
		"dist/app.css",
		"build/index.html",
		"vendor/widget.js",
		"docs/example.html",
		"README.md",
		"package.json",
		"scripts/build.ts",
	];
	for (const file of notUi) assert.equal(isUiFile(file), false, file);
	assert.deepEqual(uiFilesIn(["src/web/App.tsx", "src/server/github.ts", "./src/web/App.tsx", "styles/app.css"]), [
		"src/web/App.tsx",
		"styles/app.css",
	]);
});

it("finds embedded visual media in pull request descriptions", () => {
	const media = [
		"![before](./before.png)",
		"![](https://github.com/user-attachments/assets/abc)",
		'<img src="https://example.com/shot.png" alt="after">',
		'<video src="https://example.com/clip.mp4" controls></video>',
		'<picture><source srcset="https://example.com/a.webp"></picture>',
		"See https://github.com/user-attachments/assets/abc",
		"https://user-images.githubusercontent.com/1/2.png",
		"https://private-user-images.githubusercontent.com/1/2.png",
		"https://github.com/acme/shop/assets/123",
		"[clip](https://example.com/demo.webm)",
	];
	for (const body of media) assert.equal(hasVisualMedia(body), true, body);
	const none = [
		"",
		"Adds a button and fixes the copy.",
		"I will add screenshots later.",
		"![]()",
		"[diff](https://example.com/page)",
		"https://github.com/acme/shop/pull/7",
		'<a href="https://example.com/page">docs</a>',
	];
	for (const body of none) assert.equal(hasVisualMedia(body), false, body);
});

it("reports missing visual proof only for UI changes without media, with an actionable message", () => {
	assert.deepEqual(missingVisualProof(["src/web/App.tsx"], "Adds a button."), ["src/web/App.tsx"]);
	assert.deepEqual(
		missingVisualProof(["src/web/App.tsx"], "![before](https://github.com/user-attachments/assets/abc)"),
		[],
	);
	assert.deepEqual(missingVisualProof(["src/web/App.tsx"], "<video src='clip.mp4'></video>"), []);
	assert.deepEqual(missingVisualProof(["src/server/github.ts"], "No media here."), []);
	const message = missingVisualProofMessage(
		["src/web/App.tsx", "src/web/app.css"],
		"https://github.com/acme/shop/pull/7",
	);
	assert.match(message, /UI files \(src\/web\/App\.tsx, src\/web\/app\.css\)/);
	assert.match(message, /before\/after screenshots/);
	assert.match(message, /short screen recording/);
	assert.match(message, /gh pr edit https:\/\/github\.com\/acme\/shop\/pull\/7 --attach <file>/);
	assert.match(message, /uploads\.sh <file>/);
	assert.match(message, /then report again/);
});
