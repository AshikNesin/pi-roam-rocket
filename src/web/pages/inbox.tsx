// Rocket's Inbox: every thread of every project that needs its person, and the ones that were stopped. A row opens
// its thread in its project.

import { useMemo, useState } from "react";
import { threadLine } from "../../domain/project.ts";
import { ago } from "../../domain/readable.ts";
import styles from "../inbox.module.css";
import type { Somewhere } from "../projects/thread-counts.tsx";
import type { Go } from "../route.ts";

export type InboxTab = "needs" | "stopped";

export function InboxPage({
	go,
	rows,
}: {
	readonly go: Go;
	/** Every thread with its project; `undefined` while they load. */
	readonly rows: readonly Somewhere[] | undefined;
}) {
	const [tab, setTab] = useState<InboxTab>("needs");
	const shown = useMemo(
		() =>
			(rows ?? [])
				.filter(({ thread }) => thread.status === tab)
				.sort((a, b) => b.thread.updatedAt - a.thread.updatedAt),
		[rows, tab],
	);

	return (
		<div className={`${styles.page} ${styles.pageSingle}`} data-rocket-inbox="">
			<section className={styles.listPane}>
				<header className={styles.header}>
					<h1 className={styles.title}>Inbox</h1>
					<div className={styles.tabs} role="tablist">
						{(
							[
								["needs", "Needs you"],
								["stopped", "Stopped"],
							] as const
						).map(([one, label]) => (
							<button
								aria-selected={tab === one}
								className={tab === one ? `${styles.tab} ${styles.tabActive}` : styles.tab}
								data-rocket-inbox-tab={one}
								key={one}
								onClick={() => setTab(one)}
								role="tab"
								type="button"
							>
								{label}
								{(rows ?? []).filter(({ thread }) => thread.status === one).length > 0 ? (
									<span> {(rows ?? []).filter(({ thread }) => thread.status === one).length}</span>
								) : null}
							</button>
						))}
					</div>
				</header>
				{rows === undefined ? (
					<p className={styles.empty}>Loading…</p>
				) : shown.length === 0 ? (
					<p className={styles.empty} data-rocket-inbox-empty="">
						{tab === "needs" ? "Nothing needs you." : "No stopped threads."}
					</p>
				) : (
					<ul className={styles.list} data-rocket-inbox-list="">
						{shown.map(({ space, name, thread }) => (
							<li key={thread.id}>
								<button
									className={styles.row}
									data-rocket-inbox-row={thread.id}
									data-rocket-inbox-type={thread.status}
									onClick={() => go({ view: "projects", space, thread: thread.id })}
									type="button"
								>
									<span className={styles.rowTop}>
										<span className={styles.rowSource}>{name}</span>
										<span className={styles.rowAge}>{ago(thread.updatedAt)}</span>
									</span>
									<span className={styles.rowTitle}>{thread.title}</span>
									<span className={styles.rowOutcome}>{threadLine(thread)}</span>
								</button>
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
