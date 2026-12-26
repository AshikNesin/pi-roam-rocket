// What the projects page and the sidebar both derive from the live data: when each project was last active (lifted out
// of one small watcher per project, so a list can be sorted by it), the reader's pins with a change shown at once, and
// a project's status line cut into its coloured parts.

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { projectLine } from "../../domain/project.ts";
import type { ThreadFields } from "../../project-contract.ts";
import { type ProjectRow, usePins, useProject } from "./use-projects.ts";

/** What a list needs of a project before it draws it: to sort, and to find it by. */
export type ProjectFacts = {
	readonly activityAt: number;
	readonly createdAt: number;
	readonly repositories: string;
};

type Report = (space: string, facts: ProjectFacts | "missing") => void;

/** Watches one project and reports its facts; its effect runs only when one of them changed, so nothing loops. */
function Watcher({ space, report }: { readonly space: ProjectRow["space"]; readonly report: Report }) {
	const project = useProject(space);
	const state = typeof project === "string" ? project : "here";
	const { activityAt, createdAt } = typeof project === "string" ? { activityAt: 0, createdAt: 0 } : project;
	const repositories = typeof project === "string" ? "" : project.repositories.join(" ");
	useEffect(() => {
		if (state === "loading") return;
		report(space, state === "missing" ? "missing" : { activityAt, createdAt, repositories });
	}, [space, report, state, activityAt, createdAt, repositories]);
	return null;
}

export type ListedProject = ProjectRow & ProjectFacts;

/**
 * The projects with their facts, `undefined` until every one was heard once (a list drawn earlier would jump). One made
 * since then stands as active now until it is heard; one that can't be read is left out. Render `watchers` beside them.
 */
export function useListedProjects(rows: readonly ProjectRow[] | undefined) {
	const [facts, setFacts] = useState<ReadonlyMap<string, ProjectFacts | "missing">>(new Map());
	const report = useCallback<Report>((space, next) => setFacts((now) => new Map(now).set(space, next)), []);
	const heard = useRef(false);
	if (rows?.every((row) => facts.has(row.space))) heard.current = true;
	const ready = heard.current;
	const projects = useMemo<readonly ListedProject[] | undefined>(() => {
		if (rows === undefined || !ready) return undefined;
		return rows.flatMap((row) => {
			const own = facts.get(row.space);
			if (own === "missing") return [];
			const now = Number.MAX_SAFE_INTEGER;
			return [{ ...row, ...(own ?? { activityAt: now, createdAt: now, repositories: "" }) }];
		});
	}, [rows, facts, ready]);
	const watchers = rows?.map((row) => <Watcher key={row.space} report={report} space={row.space} />) ?? null;
	return { projects, watchers };
}

export const byActivity = (a: ListedProject, b: ListedProject) =>
	b.activityAt - a.activityAt || a.name.localeCompare(b.name);

/** The projects among `projects` that are pinned, in the person's own order. */
export const pinnedOf = (projects: readonly ListedProject[], pins: readonly string[]): readonly ListedProject[] =>
	pins.flatMap((pin) => projects.filter((one) => one.space === pin));

/**
 * The reader's pins, a change shown before it is saved: quick presses each build on the last one, and a refusal puts
 * the saved order back with its words in `error`.
 */
export function usePinned() {
	const { pins: saved, reorder } = usePins();
	const { overlap, error } = useAction();
	const [draft, setDraft] = useState<readonly string[] | null>(null);
	const pins = draft ?? saved;
	const latest = useRef(pins);
	latest.current = pins;
	const writes = useRef(0);

	const save = useCallback(
		async (next: readonly string[]) => {
			latest.current = next;
			setDraft(next);
			const write = ++writes.current;
			await overlap((ctx) => reorder([...next], ctx));
			if (write === writes.current) setDraft(null);
		},
		[overlap, reorder],
	);
	const toggle = useCallback(
		(space: string) => {
			const now = latest.current;
			void save(now.includes(space) ? now.filter((one) => one !== space) : [...now, space]);
		},
		[save],
	);
	/** Puts the pins shown into `order`; ones not shown (archived, say) keep their slots. */
	const arrange = useCallback(
		(order: readonly string[]) => {
			const rest = [...order];
			void save(latest.current.map((pin) => (order.includes(pin) ? rest.shift()! : pin)));
		},
		[save],
	);
	return { pins, toggle, arrange, error };
}

/** `order` with the one at `from` moved to `to`. */
export function moved<T>(order: readonly T[], from: number, to: number): readonly T[] {
	const next = [...order];
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

export type LinePart = { readonly text: string; readonly tone?: "warning" | "info" };

/** `projectLine` cut into its parts; only what needs the person or works is coloured. */
export function lineParts(
	threads: readonly Pick<ThreadFields, "status">[],
	activityAt: number,
	now: number,
): readonly LinePart[] {
	return projectLine(threads, activityAt, now)
		.split(" · ")
		.map((text) =>
			text.endsWith(" you")
				? { text, tone: "warning" as const }
				: text.endsWith(" working")
					? { text, tone: "info" as const }
					: { text },
		);
}

/** The time, a minute at a time, so "3m ago" stays true on a page left open. */
export function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}
