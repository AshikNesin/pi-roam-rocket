// Quiet host-status readout for the status bar: a reading, its sampled time in the tooltip, a refresh button, and
// distinct loading / unavailable states rather than an empty placeholder that looks like a zero reading.

import { RefreshIcon } from "@earendil-works/pi-roam/v1/web";
import { hostStatusText } from "../../domain/host.ts";
import styles from "../app.module.css";
import { useHostStatus } from "../hooks/use-host-status.ts";

/** `14:32` for a sampled time, in the reader's locale. */
function sampledTime(at: number): string {
	return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function HostStatus() {
	const { status, phase, pending, refresh } = useHostStatus();
	const words =
		phase === "loading"
			? "Reading host…"
			: phase === "unavailable"
				? "Host unavailable"
				: status === null
					? "Reading host…"
					: hostStatusText(status);
	const sampled = status === null ? undefined : `Sampled at ${sampledTime(status.at)}`;
	return (
		<span
			className={styles.hostStatus}
			data-rocket-host=""
			data-rocket-host-state={phase}
			{...(status === null ? {} : { "data-rocket-host-at": String(status.at) })}
		>
			<span className={styles.hostWords} title={sampled}>
				{words}
			</span>
			<button
				aria-busy={pending || undefined}
				aria-label="Refresh host status"
				className={styles.hostRefresh}
				data-rocket-host-refresh=""
				onClick={refresh}
				title="Refresh host status"
				type="button"
			>
				<RefreshIcon aria-hidden="true" className={pending ? styles.hostSpinning : undefined} />
			</button>
		</span>
	);
}
