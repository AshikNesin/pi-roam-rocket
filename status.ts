// GitHub's pull request as Rocket shows it: one status, first match wins. Adapted from Martin Gratzer's
// pi-roam-plugins pull-request plugin (MIT, Copyright (c) 2026 Martin Gratzer).

/** The `gh pr view --json` fields a status read needs. */
export const VIEW_FIELDS =
	"number,title,url,state,isDraft,mergeable,reviewDecision,reviewRequests,latestReviews,statusCheckRollup";

/** What to show of a pull request: an end first, then what blocks, then what it waits for. */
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

/** How many of a pull request's checks failed, are still going, or passed. */
export type CheckCounts = { readonly failing: number; readonly running: number; readonly passed: number };

/** A pull request as GitHub last told it. */
export type PullView = {
	readonly number: number;
	readonly title: string;
	readonly url: string;
	readonly status: PullStatus;
	readonly checks: CheckCounts;
};

/** A check run (`status`, `conclusion`) or an older commit status (`state`). */
type Check = { readonly status?: string; readonly conclusion?: string; readonly state?: string };

/** `gh pr view --json`'s answer, as far as a status needs it. */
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

/** Counts checks from GitHub's own states. A repository with none has none failing or running. */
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
 * What to show: Merged or Closed first, then Failing, Conflicts, Changes requested, Checks running, Draft, Waiting
 * for review, Approved, Open. GitHub gives no `reviewDecision` where the branch needs no review, so the reviews and
 * requests themselves decide.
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

/** `gh`'s printed JSON as a pull request; `undefined` when it is none. */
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

/** Whether the pull request has ended: merged or closed. */
export function isOver(status: PullStatus): boolean {
	return status === "merged" || status === "closed";
}

const SECOND = 1000;

/** What a read left: a pull request, none, or no answer. */
export type PullAnswer =
	| { readonly kind: "read"; readonly status: PullStatus; readonly checks: CheckCounts }
	| { readonly kind: "none" }
	| { readonly kind: "unavailable" };

/**
 * How long to wait before asking GitHub again. `undefined` (the call itself failed) and a failed read wait five
 * minutes; checks still running wait 20 seconds; anything else still open waits a minute; merged or closed stop.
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
 * Asks now, then again after each pause `ask` answers, until it answers none. `look` asks at once in place of the wait
 * under way (never beside it), and not after the last answer; while not `visible`, nothing is asked until a `look`.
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

/** The last pull request GitHub told, kept when a later read fails so the page never shows a guessed status. */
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

/**
 * The last pull request named in `text` that belongs to `repository` (`""` for any, as Scratch has none). A quick
 * task's agent is asked to open one and say so; this is how Rocket learns of it.
 */
export function pullIn(text: string, repository: string): string | undefined {
	let found: string | undefined;
	for (const match of text.matchAll(PULL)) {
		const owner = match[1]!;
		if (repository !== "" && owner.toLowerCase() !== repository.toLowerCase()) continue;
		found = `https://github.com/${owner}/pull/${match[2]}`;
	}
	return found;
}
