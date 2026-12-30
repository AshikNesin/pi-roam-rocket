// The only code that talks to GitHub, via the `gh` CLI signed in on the Pi's host. `ROCKET_OFFLINE=1` (used in unit
// tests or hosts without `gh`) short-circuits all calls cleanly.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitHubCheck } from "../contract.ts";
import { type PullView, pullViewOf, VIEW_FIELDS } from "../domain/status.ts";

const exec = promisify(execFile);

async function gh(args: readonly string[]): Promise<string> {
	const { stdout } = await exec("gh", [...args], {
		timeout: 60_000,
		maxBuffer: 20 * 1024 * 1024,
		windowsHide: true,
		env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
	});
	return stdout;
}

/** Whether GitHub calls are skipped (`ROCKET_OFFLINE=1`). */
export function offline(): boolean {
	return process.env.ROCKET_OFFLINE === "1";
}

/** Parses a GitHub pull request URL into `{ repository, number }`; returns `undefined` otherwise. */
export function parsePr(url: string): { repository: string; number: number } | undefined {
	const found = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url);
	return found === null ? undefined : { repository: found[1]!, number: Number(found[2]) };
}

/** Aggregate verdict for check states from GitHub's statusCheckRollup. Empty checks count as passed. */
export function checksOf(states: readonly string[]): "passed" | "failed" | "pending" {
	const all = states.map((one) => one.toUpperCase());
	const bad = ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"];
	if (all.some((one) => bad.includes(one))) return "failed";
	if (all.every((one) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(one))) return "passed";
	return "pending";
}

/** Pull request state checked at builder/reviewer hand-over. */
export type PullRequest = {
	readonly open: boolean;
	readonly checks: "passed" | "failed" | "pending";
	/** Head commit SHA; `""` when offline. */
	readonly commit: string;
	readonly github: readonly GitHubCheck[];
};

/** Reads whether a PR is open, its head commit SHA, and its checks. Throws `gh`'s error when unreadable. */
export async function prChecks(repository: string, number: number): Promise<PullRequest> {
	if (offline()) return { open: true, checks: "passed", commit: "", github: [] };
	const out = await gh([
		"pr",
		"view",
		String(number),
		"--repo",
		repository,
		"--json",
		"state,headRefOid,statusCheckRollup",
	]);
	const data = JSON.parse(out) as {
		state?: string;
		headRefOid?: string;
		statusCheckRollup?: {
			name?: string;
			context?: string;
			conclusion?: string;
			status?: string;
			state?: string;
			detailsUrl?: string;
			targetUrl?: string;
		}[];
	};
	const github = (data.statusCheckRollup ?? []).map((row) => ({
		name: String(row.name || row.context || "check"),
		state: String(row.conclusion || row.state || row.status || ""),
		url: String(row.detailsUrl || row.targetUrl || ""),
	}));
	return {
		open: data.state === "OPEN",
		checks: checksOf(github.map((row) => row.state)),
		commit: data.headRefOid ?? "",
		github,
	};
}

/** In-flight deduplication for concurrent `prView` reads on the same pull request. */
const reading = new Map<string, Promise<PullView>>();

/** Reads live pull request status (title, checks, reviews, draft, mergeability). Throws on `gh` failure. */
export async function prView(repository: string, number: number): Promise<PullView> {
	const key = `${repository.toLowerCase()}#${number}`;
	const had = reading.get(key);
	if (had !== undefined) return had;
	const read = (async () => {
		if (offline())
			return {
				number,
				title: "",
				url: `https://github.com/${repository}/pull/${number}`,
				status: "open" as const,
				checks: { failing: 0, running: 0, passed: 0 },
			};
		const out = await gh(["pr", "view", String(number), "--repo", repository, "--json", VIEW_FIELDS]);
		const view = pullViewOf(out);
		if (view === undefined) throw new Error("gh answered no pull request");
		return view;
	})().finally(() => reading.delete(key));
	reading.set(key, read);
	return read;
}

/** A pull request's description and changed file paths, for the visual-proof hand-over check. */
export type PrDetails = {
	readonly body: string;
	readonly files: readonly string[];
	readonly url: string;
};

/** In-flight deduplication for concurrent `prDetails` reads on the same pull request. */
const detailing = new Map<string, Promise<PrDetails | undefined>>();

/**
 * Reads a pull request's body, changed file paths and URL. Returns `undefined` when offline; throws when `gh` cannot
 * read the pull request. Never cached across calls, so a thread that edits the body and reports again is seen fresh.
 */
export async function prDetails(repository: string, number: number): Promise<PrDetails | undefined> {
	const key = `${repository.toLowerCase()}#${number}`;
	const had = detailing.get(key);
	if (had !== undefined) return had;
	const read = (async () => {
		if (offline()) return undefined;
		const out = await gh(["pr", "view", String(number), "--repo", repository, "--json", "body,files,url"]);
		const data = JSON.parse(out) as { body?: unknown; files?: unknown; url?: unknown };
		const files = Array.isArray(data.files)
			? data.files
					.map((one) =>
						typeof one === "object" && one !== null && typeof (one as { path?: unknown }).path === "string"
							? (one as { path: string }).path
							: "",
					)
					.filter((path) => path !== "")
			: [];
		return {
			body: typeof data.body === "string" ? data.body : "",
			files,
			url:
				typeof data.url === "string" && data.url !== ""
					? data.url
					: `https://github.com/${repository}/pull/${number}`,
		};
	})().finally(() => detailing.delete(key));
	detailing.set(key, read);
	return read;
}

/** Whether `given` (full SHA or >=7 char prefix) matches `commit`. */
export function sameCommit(given: string, commit: string): boolean {
	const short = given.trim().toLowerCase();
	return short.length >= 7 && commit.toLowerCase().startsWith(short);
}

/** Reads a pull request's unified diff patch. */
export async function prDiff(repository: string, number: number): Promise<string> {
	if (offline()) return "";
	return gh(["pr", "diff", String(number), "--repo", repository]);
}

/** Squash-merges a PR and deletes its branch, optionally guarding on `--match-head-commit`. */
export async function mergePr(repository: string, number: number, commit: string): Promise<void> {
	if (offline()) return;
	await gh([
		"pr",
		"merge",
		String(number),
		"--repo",
		repository,
		"--squash",
		"--delete-branch",
		...(commit !== "" ? ["--match-head-commit", commit] : []),
	]);
}

/** A repository reachable by the Pi's `gh` sign-in. */
export type Repository = { readonly name: string; readonly private: boolean; readonly about: string };

let listed: { readonly at: number; readonly repositories: readonly Repository[] } | undefined;

/**
 * Lists up to 300 non-archived repositories reachable by `gh`, most recently pushed first, cached for 5 minutes unless
 * `fresh` is true.
 */
export async function repositories(fresh = false): Promise<readonly Repository[]> {
	if (offline()) return [];
	if (!fresh && listed !== undefined && Date.now() - listed.at < 5 * 60_000) return listed.repositories;
	const all: Repository[] = [];
	for (let page = 1; page <= 3; page++) {
		const rows = JSON.parse(await gh(["api", `user/repos?per_page=100&sort=pushed&page=${page}`])) as {
			full_name?: string;
			private?: boolean;
			description?: string | null;
			archived?: boolean;
		}[];
		for (const row of rows)
			if (typeof row.full_name === "string" && row.archived !== true)
				all.push({
					name: row.full_name,
					private: row.private === true,
					about: (row.description ?? "").slice(0, 200),
				});
		if (rows.length < 100) break;
	}
	listed = { at: Date.now(), repositories: all };
	return all;
}
