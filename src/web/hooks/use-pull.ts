// Live GitHub pull request status hook using adaptive visibility-aware polling (`askAgain`) and `useAction(held)`.

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { PullRead } from "../../contract.ts";
import { askAgain, keptAfter, pauseAfter } from "../../domain/status.ts";
import type { Task } from "../types.ts";

export type ShownPull = Extract<PullRead, { kind: "read" }>;

/**
 * Follows a task's pull request status via `task.can.read.pull`: polls immediately on task state changes, adapts its
 * interval to check activity (20s running / 60s open / 5m failed), stops once merged or closed, and keeps the last
 * known status on transient errors.
 */
export function usePull(task: Task): ShownPull | undefined {
	const { overlap } = useAction(task.held as never);
	const [shown, setShown] = useState<ShownPull | undefined>(undefined);
	const last = useRef<ShownPull | undefined>(undefined);
	last.current = shown;

	const read = task.can.read?.pull;
	const asked = `${task.id} ${task.pr} ${task.status} ${task.waiting} ${task.said} ${task.round}`;
	const ready = read !== undefined && task.pr !== "";

	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` changing triggers an immediate refresh
	useEffect(() => {
		if (!ready) {
			setShown(undefined);
			return;
		}
		let stop = false;
		const asking = askAgain(
			async () => {
				const got = await overlap((ctx) => read!({}, ctx));
				if (stop) return undefined;
				const answer = got.kind === "done" ? got.value : undefined;
				const found = answer?.kind === "read" ? answer : undefined;
				const kept = keptAfter(answer, last.current, found);
				last.current = kept;
				setShown(kept);
				return pauseAfter(answer);
			},
			() => document.visibilityState !== "hidden",
		);
		document.addEventListener("visibilitychange", asking.look);
		return () => {
			stop = true;
			asking.stop();
			document.removeEventListener("visibilitychange", asking.look);
		};
	}, [ready, asked]);

	return shown;
}
