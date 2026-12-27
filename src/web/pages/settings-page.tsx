// Shared column container and heading used by every Settings sub-page.

import type { ReactNode } from "react";
import styles from "../app.module.css";

export function SettingsPage({
	title,
	lede,
	children,
}: {
	readonly title: string;
	readonly lede: string;
	readonly children?: ReactNode;
}) {
	return (
		<div className={styles.feed}>
			<h1 className={styles.heading} tabIndex={-1}>
				{title}
			</h1>
			<p className={styles.pageLede}>{lede}</p>
			{children}
		</div>
	);
}
