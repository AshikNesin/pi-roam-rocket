// Live GitHub pull request status hook using adaptive visibility-aware polling (`askAgain`) and `useAction(held)`.

import type { Context } from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { PullRead } from "../../contract.ts";
import { askAgain, keptAfter, pauseAfter } from "../../domain/status.ts";

export type ShownPull = Extract<PullRead, { kind: "read" }>;

/** What a thread gives the hook: how to ask GitHub, and what changes when its pull request may have moved on. */
export type PullOf = {
	/** The hold, for `useAction`. */
	readonly held: unknown;
	readonly pr: string;
	/** A string that changes whenever the pull request is asked again. */
	readonly asked: string;
	readonly pull: ((args: Record<string, never>, ctx: Context) => Promise<PullRead>) | undefined;
};

/**
 * Follows a pull request's status: polls at once when `asked` changes, adapts its interval to check activity (20s
 * running / 60s open / 5m failed), stops once merged or closed, and keeps the last known status on transient errors.
 */
export function usePull({ held, pr, asked, pull: read }: PullOf): ShownPull | undefined {
	const { overlap } = useAction(held as never);
	const [shown, setShown] = useState<ShownPull | undefined>(undefined);
	const last = useRef<ShownPull | undefined>(undefined);
	last.current = shown;

	const ready = read !== undefined && pr !== "";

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
	}, [ready, asked, read, overlap]);

	return shown;
}
