// Quiet host-status readout for the status bar: CPU and RAM use, free memory, and a refresh button.

import { hostStatusText } from "../../domain/host.ts";
import styles from "../app.module.css";
import { useHostStatus } from "../hooks/use-host-status.ts";

export function HostStatus() {
	const { status, pending, refresh } = useHostStatus();
	const words = status === null ? "CPU -- · RAM -- · -- free" : hostStatusText(status);
	return (
		<span className={styles.hostStatus} data-rocket-host="">
			<span className={styles.hostWords}>{words}</span>
			<button
				aria-busy={pending || undefined}
				aria-label="Refresh host status"
				className={styles.hostRefresh}
				data-rocket-host-refresh=""
				onClick={refresh}
				title="Refresh host status"
				type="button"
			>
				<svg
					aria-hidden="true"
					className={pending ? styles.hostSpinning : undefined}
					fill="none"
					height="13"
					stroke="currentColor"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="2"
					viewBox="0 0 24 24"
					width="13"
				>
					<path d="M21 12a9 9 0 1 1-2.64-6.36" />
					<path d="M21 3v6h-6" />
				</svg>
			</button>
		</span>
	);
}
