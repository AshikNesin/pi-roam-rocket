// GitHub first-class support: repository suggestions through the host's gh CLI (read-only, fixed GETs), and helpers
// shared with the git adapter. Only the Pi owner may list repositories; the list is cached for ten minutes.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const TTL = 10 * 60_000;

/** The cached lifetime of a repository snapshot. */
export const GITHUB_TTL = TTL;

export interface GithubRepository {
	readonly name: string;
	readonly visibility: string;
	readonly description: string;
}

export interface GithubDiscovery {
	readonly repos: GithubRepository[];
	readonly notice: string;
}

/** A friendly line for a gh failure (auth vs other). */
function noticeOf(error: unknown): string {
	const text = String((error as { stderr?: string })?.stderr ?? (error as Error)?.message ?? error);
	if (/auth login|not logged into|no oauth token|HTTP 401/i.test(text))
		return "GitHub CLI is not signed in on this Pi — run `gh auth login` in a terminal, then refresh.";
	return `GitHub could not list repositories: ${text.split("\n")[0]!.slice(0, 180)}`;
}

/**
 * Lists the GitHub repositories of the signed-in gh account (up to 300, newest first). Fixed GETs only: nothing a
 * page sends reaches gh.
 */
export async function listGithubRepos(): Promise<GithubDiscovery> {
	const seen = new Map<string, GithubRepository>();
	try {
		for (let page = 1; page <= 3; page++) {
			const { stdout } = await run(
				"gh",
				[
					"api",
					"--hostname",
					"github.com",
					"--method",
					"GET",
					`user/repos?visibility=all&affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page=${page}`,
					"--jq",
					"map({id,full_name,visibility,description})",
				],
				{
					timeout: 15_000,
					maxBuffer: 1024 * 1024,
					windowsHide: true,
					env: {
						...process.env,
						GH_PROMPT_DISABLED: "1",
						GH_NO_UPDATE_NOTIFIER: "1",
						GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
					},
				},
			);
			const data: unknown = JSON.parse(stdout);
			if (!Array.isArray(data))
				return { repos: [...seen.values()], notice: "GitHub returned an unexpected answer." };
			for (const row of data) {
				const name = typeof row?.full_name === "string" ? row.full_name : "";
				if (!/^[-a-z0-9]{1,39}\/[a-z0-9._-]{1,100}$/i.test(name)) continue;
				const visibility = ["private", "public", "internal"].includes(row?.visibility) ? row.visibility : "private";
				const description =
					typeof row?.description === "string"
						? row.description
								.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
								.trim()
								.slice(0, 200)
						: "";
				seen.set(name.toLowerCase(), { name, visibility, description });
			}
			if (data.length < 100) break;
		}
		return { repos: [...seen.values()], notice: "" };
	} catch (error) {
		return { repos: [], notice: noticeOf(error) };
	}
}
