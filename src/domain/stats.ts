// What Rocket did and spent, counted from threads: shared by the Stats page and the HTTP/MCP API.

import type { ThreadFields, ThreadHow, ThreadStatus } from "../project-contract.ts";

/** What Stats needs of one thread. */
export type Counted = {
	readonly status: ThreadStatus;
	/** Whether its pull request is merged. */
	readonly merged: boolean;
	/** `reviewing` while a reviewer reads its pull request. */
	readonly reviewing: boolean;
	readonly repository: string;
	/** How many reviews it had since a person or the coordinator last wrote to it. */
	readonly round: number;
	readonly startedAt: number;
	/** When it merged (ms since the epoch); 0 until then. */
	readonly endedAt: number;
	readonly tokens: number;
	readonly micros: number;
};

/** The fields of a thread Stats reads, whichever side holds it. */
export type Countable = Pick<ThreadFields, "status" | "repository" | "startedAt" | "updatedAt" | "tokens" | "micros"> &
	Pick<ThreadHow, "merged" | "stage" | "round" | "proof">;

/** A thread as Stats counts it: a merged thread ended at its last hand-over, or at its last change when none reviewed it. */
export const countedOf = (thread: Countable): Counted => ({
	status: thread.status,
	merged: thread.merged,
	reviewing: thread.stage === "reviewing",
	repository: thread.repository,
	round: thread.round,
	startedAt: thread.startedAt,
	endedAt: thread.merged ? (thread.proof.at(-1)?.at ?? thread.updatedAt) : 0,
	tokens: thread.tokens,
	micros: thread.micros,
});

export type RepositoryStats = {
	readonly repository: string;
	readonly threads: number;
	readonly merged: number;
	readonly tokens: number;
	readonly micros: number;
};

export type Stats = {
	readonly threads: number;
	readonly merged: number;
	readonly working: number;
	/** Done with its turn, waiting for what to do with its work. */
	readonly ready: number;
	/** It asked its person something, or could not go on. */
	readonly needs: number;
	readonly stopped: number;
	/** Share of merged threads whose first review passed (0..1); null before anything merged. */
	readonly firstPass: number | null;
	/** Median duration from start to merge in ms; null before anything merged with timing. */
	readonly medianMs: number | null;
	readonly tokens: number;
	readonly micros: number;
	readonly repositories: readonly RepositoryStats[];
	/** Last `DAYS` days, oldest first: threads started and merged each day. */
	readonly days: readonly { readonly day: string; readonly started: number; readonly merged: number }[];
};

export const DAYS = 14;

/** Local calendar day as YYYY-MM-DD. */
function dayOf(at: number): string {
	const date = new Date(at);
	const two = (value: number) => String(value).padStart(2, "0");
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function statsOf(threads: readonly Counted[], now: number): Stats {
	const merged = threads.filter((thread) => thread.merged);
	const took = merged
		.filter((thread) => thread.endedAt > thread.startedAt)
		.map((thread) => thread.endedAt - thread.startedAt)
		.sort((a, b) => a - b);
	const sum = (key: "tokens" | "micros") => threads.reduce((all, thread) => all + thread[key], 0);
	const byRepository = new Map<string, Counted[]>();
	for (const thread of threads) {
		const bucket = byRepository.get(thread.repository);
		if (bucket === undefined) byRepository.set(thread.repository, [thread]);
		else bucket.push(thread);
	}
	const days = Array.from({ length: DAYS }, (_, at) => {
		const day = dayOf(now - (DAYS - 1 - at) * 86_400_000);
		return {
			day,
			started: threads.filter((thread) => dayOf(thread.startedAt) === day).length,
			merged: merged.filter((thread) => thread.endedAt > 0 && dayOf(thread.endedAt) === day).length,
		};
	});
	return {
		threads: threads.length,
		merged: merged.length,
		working: threads.filter((thread) => thread.status === "working").length,
		ready: threads.filter((thread) => thread.status === "done" && !thread.merged).length,
		needs: threads.filter((thread) => thread.status === "needs").length,
		stopped: threads.filter((thread) => thread.status === "stopped").length,
		firstPass: merged.length === 0 ? null : merged.filter((thread) => thread.round <= 1).length / merged.length,
		medianMs: took.length === 0 ? null : took[Math.floor((took.length - 1) / 2)]!,
		tokens: sum("tokens"),
		micros: sum("micros"),
		repositories: [...byRepository]
			.map(([repository, own]) => ({
				repository,
				threads: own.length,
				merged: own.filter((thread) => thread.merged).length,
				tokens: own.reduce((all, thread) => all + thread.tokens, 0),
				micros: own.reduce((all, thread) => all + thread.micros, 0),
			}))
			.sort((a, b) => b.threads - a.threads || a.repository.localeCompare(b.repository)),
		days,
	};
}

/** Compact token count: 950, 12.4k, 3.1M. */
export function tokensText(tokens: number): string {
	if (tokens < 1000) return String(tokens);
	if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 100_000 ? 1 : 0)}k`;
	return `${(tokens / 1_000_000).toFixed(1)}M`;
}

/** Millionths of a dollar formatted as USD: $0.04, $12.30. */
export function costText(micros: number): string {
	return `$${(micros / 1_000_000).toFixed(2)}`;
}

/** Compact duration: 40s, 12m, 3.5h, 2d. */
export function tookText(ms: number): string {
	const minutes = ms / 60_000;
	if (minutes < 1) return `${Math.round(ms / 1000)}s`;
	if (minutes < 60) return `${Math.round(minutes)}m`;
	if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)}h`;
	return `${Math.round(minutes / (60 * 24))}d`;
}
