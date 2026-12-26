// GitHub pull request status precedence, check counting, and adaptive polling.
// Adapted from Martin Gratzer's pi-roam-plugins pull-request plugin (MIT, Copyright (c) 2026 Martin Gratzer).

/** The `gh pr view --json` fields a status read needs. */
export const VIEW_FIELDS =
	"number,title,url,state,isDraft,mergeable,reviewDecision,reviewRequests,latestReviews,statusCheckRollup";

/** Pull request status in display priority order: terminal states first, then blockers, then open states. */
export const PULL_STATUSES = [
	"merged",
	"closed",
	"failing",
	"conflicts",
	"changes",
	"running",
	"draft",
	"review",
	"approved",
	"open",
] as const;
/** One of `PULL_STATUSES`. */
export type PullStatus = (typeof PULL_STATUSES)[number];

/** Aggregate check counts from GitHub's statusCheckRollup. */
export type CheckCounts = { readonly failing: number; readonly running: number; readonly passed: number };

/** Normalized pull request view returned by `gh pr view`. */
export type PullView = {
	readonly number: number;
	readonly title: string;
	readonly url: string;
	readonly status: PullStatus;
	readonly checks: CheckCounts;
};

type Check = { readonly status?: string; readonly conclusion?: string; readonly state?: string };

/** Subset of `gh pr view --json` fields consumed by `statusOf` and `pullViewOf`. */
export type PullJson = {
	readonly number?: number;
	readonly title?: string;
	readonly url?: string;
	readonly state?: string;
	readonly isDraft?: boolean;
	readonly mergeable?: string;
	readonly reviewDecision?: string;
	readonly reviewRequests?: readonly unknown[] | null;
	readonly latestReviews?: readonly { readonly state?: string }[] | null;
	readonly statusCheckRollup?: readonly Check[] | null;
};

const PASSED: ReadonlySet<string> = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
const WAITING: ReadonlySet<string> = new Set(["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"]);

/** Counts failing, running, and passed checks from GitHub's check runs and commit statuses. */
export function countChecks(all: readonly Check[]): CheckCounts {
	const count = { failing: 0, running: 0, passed: 0 };
	for (const { status, conclusion, state } of all) {
		const done = (state ?? conclusion ?? "").toUpperCase();
		if ((state === undefined && status !== "COMPLETED") || WAITING.has(done)) count.running += 1;
		else if (PASSED.has(done)) count.passed += 1;
		else count.failing += 1;
	}
	return count;
}

/**
 * First-match pull request status: Merged or Closed first, then Failing, Conflicts, Changes requested, Checks running,
 * Draft, Waiting for review, Approved, Open. Falls back to `latestReviews` / `reviewRequests` when `reviewDecision` is
 * omitted by GitHub.
 */
export function statusOf(view: PullJson, checks: CheckCounts): PullStatus {
	if (view.state === "MERGED") return "merged";
	if (view.state === "CLOSED") return "closed";
	if (checks.failing > 0) return "failing";
	if (view.mergeable === "CONFLICTING") return "conflicts";
	const reviews = (view.latestReviews ?? []).map(({ state }) => state);
	const decision = view.reviewDecision ?? "";
	if (decision === "CHANGES_REQUESTED" || (decision === "" && reviews.includes("CHANGES_REQUESTED"))) return "changes";
	if (checks.running > 0) return "running";
	if (view.isDraft === true) return "draft";
	if (decision === "REVIEW_REQUIRED") return "review";
	if (decision === "APPROVED") return "approved";
	if ((view.reviewRequests ?? []).length > 0) return "review";
	return reviews.includes("APPROVED") ? "approved" : "open";
}

/** Parses `gh pr view --json` output into a `PullView`; returns `undefined` on invalid JSON or shape. */
export function pullViewOf(json: string): PullView | undefined {
	let view: PullJson;
	try {
		view = JSON.parse(json) as PullJson;
	} catch {
		return undefined;
	}
	if (typeof view?.number !== "number" || !/^https?:\/\//.test(view.url ?? "")) return undefined;
	const checks = countChecks(view.statusCheckRollup ?? []);
	return {
		number: view.number,
		title: String(view.title ?? ""),
		url: view.url!,
		status: statusOf(view, checks),
		checks,
	};
}

/** Whether a pull request has reached a terminal state (merged or closed). */
export function isOver(status: PullStatus): boolean {
	return status === "merged" || status === "closed";
}

const SECOND = 1000;

/** Outcome of a pull request read. */
export type PullAnswer =
	| { readonly kind: "read"; readonly status: PullStatus; readonly checks: CheckCounts }
	| { readonly kind: "none" }
	| { readonly kind: "unavailable" };

/**
 * Adaptive polling pause in ms: 5 min after failure/unavailable, 20 s while checks run, 60 s otherwise, and
 * `undefined` (stop polling) once merged or closed.
 */
export function pauseAfter(
	answer: PullAnswer | { readonly kind: "read"; readonly status: PullStatus; readonly running: number } | undefined,
): number | undefined {
	if (answer === undefined || answer.kind === "unavailable") return 300 * SECOND;
	if (answer.kind === "none") return 60 * SECOND;
	if (isOver(answer.status)) return undefined;
	const running = "checks" in answer ? answer.checks.running : answer.running;
	return (running > 0 ? 20 : 60) * SECOND;
}

/**
 * Runs `ask` immediately and reschedules by the pause it returns until it returns `undefined`. `look()` triggers an
 * immediate re-check without overlapping an in-flight call; hidden tabs skip polling until woken by `look()`.
 */
export function askAgain(
	ask: () => Promise<number | undefined>,
	visible: () => boolean,
): { readonly look: () => void; readonly stop: () => void } {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let asking = false;
	let over = false;
	const look = async () => {
		if (over || asking || !visible()) return;
		clearTimeout(timer);
		asking = true;
		const pause = await ask();
		asking = false;
		if (pause === undefined) over = true;
		if (!over) timer = setTimeout(() => void look(), pause);
	};
	void look();
	return {
		look: () => void look(),
		stop: () => {
			over = true;
			clearTimeout(timer);
		},
	};
}

/** Preserves the last known pull request state across transient failures; clears only on `none`. */
export function keptAfter<T>(
	read: { readonly kind: string } | undefined,
	before: T | undefined,
	found: T | undefined,
): T | undefined {
	if (read?.kind === "read") return found;
	if (read?.kind === "none") return undefined;
	return before;
}

const PULL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g;

/** Extracts the last GitHub pull request URL in `text` matching `repository` (`""` matches any repo). */
export function pullIn(text: string, repository: string): string | undefined {
	let found: string | undefined;
	for (const match of text.matchAll(PULL)) {
		const owner = match[1]!;
		if (repository !== "" && owner.toLowerCase() !== repository.toLowerCase()) continue;
		found = `https://github.com/${owner}/pull/${match[2]}`;
	}
	return found;
}
