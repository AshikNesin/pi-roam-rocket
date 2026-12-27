// A labelled indeterminate wait: Pi Roam's WorkingMark paired with what is loading, in a status region that assistive
// technology can announce while the content stays busy elsewhere.

import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "../app.module.css";

export function LoadingStatus({
	label,
	className,
}: {
	/** What is loading; omit it to keep an empty live region between reads. */
	readonly label?: string | undefined;
	readonly className?: string | undefined;
}) {
	return (
		<output
			className={className === undefined ? styles.loadingStatus : `${styles.loadingStatus} ${className}`}
			data-rocket-loading=""
		>
			{label === undefined || label === "" ? null : (
				<span className={styles.loadingLabel}>
					<WorkingMark working />
					{label}
				</span>
			)}
		</output>
	);
}
