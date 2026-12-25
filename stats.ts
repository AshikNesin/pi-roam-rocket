// What the factory has done, counted from its tasks: how much merged, how often the first review passed, how long a
// merge takes, and what it cost. The page and the HTTP API count the same way.

import type { Status } from "./contract.ts";

/** What of a task is counted. */
export type Counted = {
	readonly status: Status;
	readonly repository: string;
	readonly round: number;
	readonly startedAt: number;
	readonly endedAt: number;
	readonly tokens: number;
	readonly micros: number;
};

export type ProjectStats = {
	readonly repository: string;
	readonly tasks: number;
	readonly merged: number;
	readonly tokens: number;
	readonly micros: number;
};

export type Stats = {
	readonly tasks: number;
	readonly merged: number;
	readonly working: number;
	readonly ready: number;
	readonly stopped: number;
	/** The share of merged tasks whose first review passed (0 to 1); null before anything merged. */
	readonly firstPass: number | null;
	/** The median time from start to merge, in ms; null before anything merged with its time known. */
	readonly medianMs: number | null;
	readonly tokens: number;
	readonly micros: number;
	readonly projects: readonly ProjectStats[];
	/** The last `DAYS` days, oldest first: tasks started and merged on each. */
	readonly days: readonly { readonly day: string; readonly started: number; readonly merged: number }[];
};

export const DAYS = 14;

/** A local day as YYYY-MM-DD. */
function dayOf(at: number): string {
	const date = new Date(at);
	const two = (value: number) => String(value).padStart(2, "0");
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function statsOf(tasks: readonly Counted[], now: number): Stats {
	const merged = tasks.filter((task) => task.status === "merged");
	const took = merged
		.filter((task) => task.endedAt > task.startedAt)
		.map((task) => task.endedAt - task.startedAt)
		.sort((a, b) => a - b);
	const sum = (list: readonly Counted[], key: "tokens" | "micros") => list.reduce((all, task) => all + task[key], 0);
	const projects = new Map<string, Counted[]>();
	for (const task of tasks) projects.set(task.repository, [...(projects.get(task.repository) ?? []), task]);
	const days = Array.from({ length: DAYS }, (_, at) => {
		const day = dayOf(now - (DAYS - 1 - at) * 86_400_000);
		return {
			day,
			started: tasks.filter((task) => dayOf(task.startedAt) === day).length,
			merged: merged.filter((task) => task.endedAt > 0 && dayOf(task.endedAt) === day).length,
		};
	});
	return {
		tasks: tasks.length,
		merged: merged.length,
		working: tasks.filter((task) => task.status === "working" || task.status === "reviewing").length,
		ready: tasks.filter((task) => task.status === "ready").length,
		stopped: tasks.filter((task) => task.status === "stopped").length,
		firstPass: merged.length === 0 ? null : merged.filter((task) => task.round <= 1).length / merged.length,
		medianMs: took.length === 0 ? null : took[Math.floor((took.length - 1) / 2)]!,
		tokens: sum(tasks, "tokens"),
		micros: sum(tasks, "micros"),
		projects: [...projects]
			.map(([repository, own]) => ({
				repository,
				tasks: own.length,
				merged: own.filter((task) => task.status === "merged").length,
				tokens: sum(own, "tokens"),
				micros: sum(own, "micros"),
			}))
			.sort((a, b) => b.tasks - a.tasks),
		days,
	};
}

/** Tokens, short: 950, 12.4k, 3.1M. */
export function tokensText(tokens: number): string {
	if (tokens < 1000) return String(tokens);
	if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 100_000 ? 1 : 0)}k`;
	return `${(tokens / 1_000_000).toFixed(1)}M`;
}

/** Millionths of a dollar as dollars: $0.04, $12.30. */
export function costText(micros: number): string {
	return `$${(micros / 1_000_000).toFixed(2)}`;
}

/** A length of time, short: 40s, 12m, 3.5h, 2d. */
export function tookText(ms: number): string {
	const minutes = ms / 60_000;
	if (minutes < 1) return `${Math.round(ms / 1000)}s`;
	if (minutes < 60) return `${Math.round(minutes)}m`;
	if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1)}h`;
	return `${Math.round(minutes / (60 * 24))}d`;
}
