// Every thread of every project below a place, with the counts the status line and the tab's title show: how many
// work, how many need their person. One small watcher per project, so a change in one project renders nothing of the
// others.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Thread, useProjects, useThreads } from "./use-projects.ts";

/** A thread with the project it is in. */
export type Somewhere = { readonly space: WorkspaceId; readonly name: string; readonly thread: Thread };

type Counts = { readonly working: number; readonly needs: number; readonly rows: readonly Somewhere[] };
const NONE: Counts = { working: 0, needs: 0, rows: [] };

function Watcher({
	space,
	name,
	report,
}: {
	readonly space: WorkspaceId;
	readonly name: string;
	readonly report: (space: string, counts: Counts | undefined) => void;
}) {
	const threads = useThreads(space);
	const rows = useMemo(() => threads?.map((thread) => ({ space, name, thread })), [threads, space, name]);
	const working = threads?.filter((one) => one.status === "working").length ?? 0;
	const needs = threads?.filter((one) => one.status === "needs").length ?? 0;
	useEffect(
		() => report(space, rows === undefined ? undefined : { working, needs, rows }),
		[space, report, rows, working, needs],
	);
	// Archived or gone: it counts no longer.
	useEffect(() => () => report(space, undefined), [space, report]);
	return null;
}

/** The threads of all projects below `place`; render `watchers` once beside what shows them. */
export function useThreadCounts(place: WorkspaceId) {
	const projects = useProjects(place);
	const [counts, setCounts] = useState<ReadonlyMap<string, Counts>>(new Map());
	const report = useCallback((space: string, own: Counts | undefined) => {
		setCounts((now) => {
			const next = new Map(now);
			if (own === undefined) next.delete(space);
			else next.set(space, own);
			return next;
		});
	}, []);
	const total = useMemo(
		() =>
			[...counts.values()].reduce(
				(sum, one) => ({
					working: sum.working + one.working,
					needs: sum.needs + one.needs,
					rows: [...sum.rows, ...one.rows],
				}),
				NONE,
			),
		[counts],
	);
	const watchers =
		projects?.map(({ space, name }) => <Watcher key={space} name={name} report={report} space={space} />) ?? null;
	return {
		working: total.working,
		needs: total.needs,
		/** Every thread with its project; `undefined` until the projects are known. */
		rows: projects === undefined ? undefined : total.rows,
		watchers,
	};
}
