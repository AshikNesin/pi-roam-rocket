// Quiet outline repository glyph, with an optional status dot overlay.

import styles from "../app.module.css";

export function Avatar({ stand }: { readonly repository: string; readonly stand?: string }) {
	return (
		<span aria-hidden="true" className={styles.avatar}>
			<svg
				aria-hidden="true"
				fill="none"
				height="1em"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.25"
				viewBox="0 0 16 16"
				width="1em"
			>
				<path d="M4.2 2.6h6.4c.7 0 1.2.5 1.2 1.2v8.4c0 .7-.5 1.2-1.2 1.2H5.1A1.5 1.5 0 0 1 3.6 11.9V4.1A1.5 1.5 0 0 1 5.1 2.6" />
				<path d="M5.4 2.6v10.8" />
				<path d="M7.3 5.4h3.2M7.3 7.6h2.4" />
			</svg>
			{stand !== undefined ? <i className={`${styles.dot} ${styles[stand]}`} /> : null}
		</span>
	);
}
