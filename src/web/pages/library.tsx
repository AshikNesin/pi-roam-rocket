// Rocket's Library: every thread of every project, grouped by repository. (Placeholder grouping until the full page
// lands: filters, search and status follow.)

import { useMemo } from "react";
import { threadLine } from "../../domain/project.ts";
import { ago } from "../../domain/readable.ts";
import styles from "../inbox.module.css";
import type { Somewhere } from "../projects/thread-counts.tsx";
import type { Go } from "../route.ts";

export function LibraryPage({
	go,
	rows,
}: {
	readonly go: Go;
	/** Every thread with its project; `undefined` while they load. */
	readonly rows: readonly Somewhere[] | undefined;
}) {
	const groups = useMemo(() => {
		const by = new Map<string, Somewhere[]>();
		for (const one of rows ?? []) {
			const repository = one.thread.repository || one.thread.repositories[0] || "No repository";
			by.set(repository, [...(by.get(repository) ?? []), one]);
		}
		return [...by].sort(([a], [b]) => a.localeCompare(b));
	}, [rows]);
	return (
		<div className={`${styles.page} ${styles.pageSingle}`} data-rocket-library="">
			<section className={styles.listPane}>
				<header className={styles.header}>
					<h1 className={styles.title}>Library</h1>
				</header>
				{rows === undefined ? (
					<p className={styles.empty}>Loading…</p>
				) : groups.length === 0 ? (
					<p className={styles.empty} data-rocket-library-empty="">
						No threads yet.
					</p>
				) : (
					groups.map(([repository, ones]) => (
						<section key={repository}>
							<h2 className={styles.title}>{repository}</h2>
							<ul className={styles.list} data-rocket-library-repository={repository}>
								{ones.map(({ space, name, thread }) => (
									<li key={thread.id}>
										<button
											className={styles.row}
											data-rocket-library-row={thread.id}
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
						</section>
					))
				)}
			</section>
		</div>
	);
}
