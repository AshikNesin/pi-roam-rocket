// How many threads of every project work or need their person, for the status line and the tab's title. One small
// watcher per project, so a change in one project renders nothing of the others.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useProjects, useThreads } from "./use-projects.ts";

type Counts = { readonly working: number; readonly needs: number };
const NONE: Counts = { working: 0, needs: 0 };

function Watcher({
	space,
	report,
}: {
	readonly space: WorkspaceId;
	readonly report: (space: string, counts: Counts | undefined) => void;
}) {
	const threads = useThreads(space);
	const working = threads?.filter((one) => one.status === "working").length ?? 0;
	const needs = threads?.filter((one) => one.status === "needs").length ?? 0;
	useEffect(() => report(space, { working, needs }), [space, report, working, needs]);
	// Archived or gone: it counts no longer.
	useEffect(() => () => report(space, undefined), [space, report]);
	return null;
}

/** The counts over all projects below `place`; render `watchers` once beside what shows them. */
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
				(sum, one) => ({ working: sum.working + one.working, needs: sum.needs + one.needs }),
				NONE,
			),
		[counts],
	);
	const watchers = projects?.map(({ space }) => <Watcher key={space} report={report} space={space} />) ?? null;
	return { ...total, watchers };
}
