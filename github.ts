// The only code that talks to GitHub, through the `gh` CLI signed in on the Pi's host. `ROCKET_OFFLINE=1` (tests, or a
// host without gh) skips every call: checks read as passed, the diff as empty, and a merge is recorded only.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitHubCheck } from "./contract.ts";
import { type PullView, pullViewOf, VIEW_FIELDS } from "./status.ts";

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

/** Whether GitHub is left alone. */
export function offline(): boolean {
	return process.env.ROCKET_OFFLINE === "1";
}

/** A pull request as its URL names it; `undefined` when `url` is no pull request's. */
export function parsePr(url: string): { repository: string; number: number } | undefined {
	const found = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url);
	return found === null ? undefined : { repository: found[1]!, number: Number(found[2]) };
}

/** What a pull request's checks say, from GitHub's own states. A repository with no checks passes. */
export function checksOf(states: readonly string[]): "passed" | "failed" | "pending" {
	const all = states.map((one) => one.toUpperCase());
	const bad = ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"];
	if (all.some((one) => bad.includes(one))) return "failed";
	if (all.every((one) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(one))) return "passed";
	return "pending";
}

/** A pull request as it is now. */
export type PullRequest = {
	readonly open: boolean;
	readonly checks: "passed" | "failed" | "pending";
	/** Its last commit; "" when GitHub is left alone. */
	readonly commit: string;
	readonly github: readonly GitHubCheck[];
};

/** Whether the pull request is open, its last commit, and what its checks say. Throws gh's own words when it can't be read. */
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

/** Reads of the same pull request that are still out, so many pages asking at once share one `gh` call. */
const reading = new Map<string, Promise<PullView>>();

/**
 * A pull request's status as GitHub has it now: title, checks, reviews, draft and mergeability. Throws gh's own words
 * when it can't be read.
 */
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

/** Whether `given` (a commit's id, or its first seven letters or more) names `commit`. */
export function sameCommit(given: string, commit: string): boolean {
	const short = given.trim().toLowerCase();
	return short.length >= 7 && commit.toLowerCase().startsWith(short);
}

/** The pull request's diff as a patch. */
export async function prDiff(repository: string, number: number): Promise<string> {
	if (offline()) return "";
	return gh(["pr", "diff", String(number), "--repo", repository]);
}

/** Squash-merges the pull request and deletes its branch; refused by GitHub when `commit` ("" for any) is no longer its last. */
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

/** A repository the Pi's GitHub sign-in can reach. */
export type Repository = { readonly name: string; readonly private: boolean; readonly about: string };

let listed: { readonly at: number; readonly repositories: readonly Repository[] } | undefined;

/**
 * The repositories the Pi's `gh` sign-in can reach (its own, its organizations', those shared with it), the ones
 * pushed to last first; at most 300, remembered for five minutes. Throws gh's own words when it can't list them.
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
