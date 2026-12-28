// The latest threads across projects in the sidebar: a mark of where each stands, its title, its project. A row opens
// the thread in its project; "All" goes to the Threads page, every thread by repository.

import { useMemo } from "react";
import { ago } from "../../domain/readable.ts";
import type { Go, Screen } from "../route.ts";
import styles from "./sidebar-threads.module.css";
import type { Somewhere } from "./thread-counts.tsx";
import { standOf, ThreadMark } from "./thread-parts.tsx";

/** The most threads shown. */
export const SHOWN = 6;

export function SidebarThreads({
	rows,
	screen,
	go,
}: {
	/** Every thread with its project. */
	readonly rows: readonly Somewhere[];
	readonly screen: Screen;
	readonly go: Go;
}) {
	const latest = useMemo(
		() => [...rows].sort((a, b) => b.thread.updatedAt - a.thread.updatedAt).slice(0, SHOWN),
		[rows],
	);
	if (latest.length === 0) return null;
	const onThreads = screen.view === "threads" && screen.space === undefined && screen.thread === undefined;
	return (
		<div data-rocket-side-threads="">
			<div className={styles.heading}>
				<h2>Threads</h2>
				<button
					aria-current={onThreads ? "page" : undefined}
					className={styles.all}
					data-rocket-side-threads-all=""
					onClick={() => go({ view: "threads" })}
					title="Every thread, by repository"
					type="button"
				>
					All →
				</button>
			</div>
			<ul className={styles.rows}>
				{latest.map(({ space, name, thread }) => {
					const open = screen.space === space && screen.thread === thread.id;
					return (
						<li className={styles.row} data-open={open ? "" : undefined} key={thread.id}>
							<button
								aria-current={open ? "page" : undefined}
								className={styles.main}
								data-rocket-side-thread={thread.id}
								onClick={() => go({ view: "projects", space, thread: thread.id })}
								title={`${thread.title} · ${name} · ${ago(thread.updatedAt)}`}
								type="button"
							>
								<ThreadMark stand={standOf(thread)} />
								<span className={styles.title}>{thread.title}</span>
								<span className={styles.project}>{name}</span>
							</button>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
