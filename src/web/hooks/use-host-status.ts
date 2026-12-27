// Host metrics for the status bar: owner-only `RocketAdmin.hostStatus`, refreshed every 30 s while visible and on demand.

import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { type HostStatus, RocketAdmin } from "../../contract.ts";
import { HOST_STATUS_REFRESH_MS } from "../../domain/host.ts";
import type { AdminPlain } from "./use-admin.ts";

const NONE = {} as const;
const EMPTY_READ = [] as const;

export type HostStatusState = {
	/** The latest reading; `null` until the first one arrives. */
	readonly status: HostStatus | null;
	/** Whether a reading is on its way. */
	readonly pending: boolean;
	/** Reads again now. */
	readonly refresh: () => void;
};

/** Reads the machine the Pi runs on, quietly: a failed read keeps the last reading and shows nothing alarming. */
export function useHostStatus(): HostStatusState {
	const hold = useHeld(RocketAdmin, NONE, EMPTY_READ);
	const plain = hold.kind === "ready" ? (hold.held.plain as unknown as AdminPlain) : undefined;
	const { overlap, pending } = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [status, setStatus] = useState<HostStatus | null>(null);
	const latest = useRef(0);

	const load = useCallback(async () => {
		if (plain === undefined) return;
		const seq = ++latest.current;
		const got = await overlap((ctx) => plain.hostStatus({}, ctx));
		if (seq === latest.current && got.kind === "done") setStatus(got.value);
	}, [plain, overlap]);

	useEffect(() => {
		if (plain === undefined) return;
		const tick = () => {
			if (document.hidden) return;
			void load();
		};
		tick();
		const timer = window.setInterval(tick, HOST_STATUS_REFRESH_MS);
		document.addEventListener("visibilitychange", tick);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
			latest.current += 1;
		};
	}, [plain, load]);

	const refresh = useCallback(() => {
		void load();
	}, [load]);

	return { status, pending, refresh };
}
