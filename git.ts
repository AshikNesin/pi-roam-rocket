// The git host adapter: the only code that talks to GitHub. Everything else in Rocket reads and writes its own
// things. `ROCKET_OFFLINE=1` (tests, or a Pi without gh) skips the host call and records the step locally.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Whether the host call is skipped (tests, or a Pi without gh signed in). */
export function offline(): boolean {
	return process.env.ROCKET_OFFLINE === "1";
}

/** Merges PR `number` of `repository` on the git host. No-op offline. */
export async function mergePr(repository: string, number: number): Promise<void> {
	if (offline()) return;
	if (number <= 0) throw new Error("rocket: no PR number to merge");
	await run("gh", ["pr", "merge", String(number), "--repo", repository, "--merge"], {
		timeout: 60_000,
		windowsHide: true,
		env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
	});
}

/** Polls the git host for PR `number`'s checks: passed, failed, pending, or undefined when it can't be read. */
export async function pollCi(repository: string, number: number): Promise<"passed" | "failed" | "pending" | undefined> {
	if (offline() || number <= 0) return undefined;
	try {
		const { stdout } = await run(
			"gh",
			["pr", "view", String(number), "--repo", repository, "--json", "statusCheckRollup"],
			{
				timeout: 20_000,
				maxBuffer: 1024 * 1024,
				windowsHide: true,
				env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
			},
		);
		const data = JSON.parse(stdout) as {
			statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[];
		};
		const rows = Array.isArray(data.statusCheckRollup) ? data.statusCheckRollup : [];
		if (rows.length === 0) return "pending";
		const states = rows.map((row) => String(row.conclusion ?? row.state ?? row.status ?? "").toUpperCase());
		if (
			states.some((one) =>
				["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(one),
			)
		)
			return "failed";
		if (states.every((one) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(one))) return "passed";
		return "pending";
	} catch {
		return undefined;
	}
}
