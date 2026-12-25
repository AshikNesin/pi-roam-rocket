// The only code that talks to GitHub, through the `gh` CLI signed in on the Pi's host. `ROCKET_OFFLINE=1` (tests, or a
// host without gh) skips every call: checks read as passed, the diff as empty, and a merge is recorded only.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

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

/** Whether the pull request is open, and what its checks say. Throws gh's own words when it can't be read. */
export async function prChecks(
	repository: string,
	number: number,
): Promise<{ open: boolean; checks: "passed" | "failed" | "pending" }> {
	if (offline()) return { open: true, checks: "passed" };
	const out = await gh(["pr", "view", String(number), "--repo", repository, "--json", "state,statusCheckRollup"]);
	const data = JSON.parse(out) as {
		state?: string;
		statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[];
	};
	const rows = data.statusCheckRollup ?? [];
	return {
		open: data.state === "OPEN",
		checks: checksOf(rows.map((row) => String(row.conclusion || row.state || row.status || ""))),
	};
}

/** The pull request's diff as a patch. */
export async function prDiff(repository: string, number: number): Promise<string> {
	if (offline()) return "";
	return gh(["pr", "diff", String(number), "--repo", repository]);
}

/** Squash-merges the pull request and deletes its branch. */
export async function mergePr(repository: string, number: number): Promise<void> {
	if (offline()) return;
	await gh(["pr", "merge", String(number), "--repo", repository, "--squash", "--delete-branch"]);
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
