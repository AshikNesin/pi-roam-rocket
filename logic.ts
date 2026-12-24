// Rocket's pure rules: task validation, evidence completeness, risk tier and constraint rankings. No I/O, so the
// server, the tools and the tests all share them.

import type { Tier } from "./contract.ts";

/** Why a task input is refused, or none. Intake: a goal, and at most three done-when checks when given. */
export function taskProblem(input: {
	readonly goal?: string;
	readonly doneWhen?: readonly string[];
	readonly outOfScope?: string;
}): string | undefined {
	if ((input.goal ?? "").trim() === "") return "rocket: a task needs a goal";
	const checks = (input.doneWhen ?? []).map((one) => one.trim()).filter((one) => one !== "");
	if (checks.length > 3) return "rocket: a task takes at most three done-when checks";
	return undefined;
}

/**
 * Fills in the spec a person left optional: blank done-when checks become one check per sentence of the goal (at most
 * three), and a blank out-of-scope line becomes the default. Given checks and scope stay as written.
 */
export function deriveSpec(
	goal: string,
	doneWhen: readonly string[],
	outOfScope: string,
): { doneWhen: string[]; outOfScope: string } {
	const given = doneWhen
		.map((one) => one.trim())
		.filter((one) => one !== "")
		.slice(0, 3);
	const sentences = goal
		.split(/(?<=[.!?])\s+|\n+/)
		.map((one) => one.trim())
		.filter((one) => one !== "")
		.slice(0, 3);
	const filled = sentences.length > 0 ? sentences : [goal.trim()];
	return {
		doneWhen: given.length > 0 ? given : filled,
		outOfScope: outOfScope.trim() !== "" ? outOfScope.trim() : "Everything not asked for by the goal above.",
	};
}

/** Whether `restated` restates `checks` faithfully (same count, each the same words after trimming). */
export function restatementProblem(checks: readonly string[], restated: readonly string[]): string | undefined {
	if (restated.length !== checks.length)
		return `rocket: restate every done-when check (the task has ${checks.length})`;
	for (let at = 0; at < checks.length; at++) {
		if ((restated[at] ?? "").trim() !== checks[at]!.trim())
			return `rocket: check ${at + 1} does not restate the task's check`;
	}
	return undefined;
}

/** What a self-verify needs before a PR may open: observed result per check, a command with output, a screenshot. */
export function evidenceProblem(
	run: {
		readonly restated: readonly string[];
		readonly checkEvidence: readonly { readonly index: number; readonly observed: string }[];
		readonly commands: readonly { readonly command: string; readonly output: string }[];
		readonly screenshots: readonly string[];
	},
	checks: number,
): string | undefined {
	if (run.restated.length !== checks) return "rocket: restate the done-when checks before opening a PR";
	for (let at = 0; at < checks; at++) {
		const one = run.checkEvidence.find((evidence) => evidence.index === at && evidence.observed.trim() !== "");
		if (one === undefined)
			return `rocket: no observed result for done-when check ${at + 1}: record it with rocket__run__recordCheck`;
	}
	if (!run.commands.some((one) => one.command.trim() !== "" && one.output.trim() !== ""))
		return "rocket: no command with output: record one with rocket__run__recordCommand";
	if (run.screenshots.length === 0) return "rocket: no screenshot: record one with rocket__run__recordScreenshot";
	return undefined;
}

/** Paths that are always high tier: auth, secrets, CI workflows, migrations, the sandbox boundary, review rules. */
const ALWAYS_HIGH: readonly RegExp[] = [
	/(^|\/)auth(\/|$|\.)/i,
	/(^|\/)secrets?(\/|$|\.)/i,
	/(^|\.)env(\.|$)/i,
	/(^|\/)migrations?(\/|$)/i,
	/(^|\/)\.github\/workflows(\/|$)/i,
	/(^|\/)(sandbox|sandboxes)(\/|$)/i,
	/(^|\/)\.rocket(\/|$)/i,
	/(^|\/)(ci|gates|review-rules|rules)(\/|\.|$)/i,
];

/** Whether path `file` touches a high-tier area. */
export function isHighPath(file: string, protectedPaths: readonly string[]): boolean {
	const path = file.replace(/^\.\//, "");
	for (const re of ALWAYS_HIGH) if (re.test(path)) return true;
	for (const extra of protectedPaths) {
		const one = extra.trim().replace(/^\.\//, "");
		if (one === "") continue;
		if (path === one || path.startsWith(one.endsWith("/") ? one : `${one}/`) || path.includes(one)) return true;
	}
	return false;
}

/** Whether every changed file is docs or copy (low tier). */
function isLowPath(file: string): boolean {
	const path = file.replace(/^\.\//, "");
	return /\.(md|mdx|txt|rst)$/i.test(path) || /^docs?\//i.test(path) || /^README/i.test(path);
}

/**
 * The risk tier a diff sets: high when it touches a protected path, low when it is only docs/copy, else medium.
 * `by` says why, in words the run page shows.
 */
export function tierOf(files: readonly string[], protectedPaths: readonly string[]): { tier: Tier; by: string } {
	if (files.length === 0) return { tier: "medium", by: "no changed files listed" };
	const high = files.find((file) => isHighPath(file, protectedPaths));
	if (high !== undefined) return { tier: "high", by: `touches protected path ${high}` };
	if (files.every(isLowPath)) return { tier: "low", by: "docs and copy only" };
	return { tier: "medium", by: "app code" };
}

const TIER_RANK: Record<Tier, number> = { low: 0, medium: 1, high: 2 };

/** Raises `from` to `to`, never lowers it (FR12). */
export function raiseTier(from: Tier, to: Tier): { tier: Tier; raised: boolean } {
	return TIER_RANK[to] > TIER_RANK[from] ? { tier: to, raised: true } : { tier: from, raised: false };
}

/** The levels a miss's constraint can take, highest workable first. */
export const LEVELS = ["architecture", "types", "lint", "test", "prose"] as const;

/** The first level still open (the order the Miss screen asks in). */
export function firstLevel(levels: readonly (typeof LEVELS)[number][]): (typeof LEVELS)[number] {
	for (const level of LEVELS) if (!levels.includes(level)) return level;
	return "prose";
}
