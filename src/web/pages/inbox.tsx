// Rocket's Inbox: every thread of every project that needs its person, the ones that were stopped, and all of them by
// repository. A row opens its thread in its project. The tab is in the address (`inbox/[needs|stopped|all]`).

import { EmptyState, SegmentedControl } from "@earendil-works/elanor-react";
import { useMemo } from "react";
import { threadLine } from "../../domain/project.ts";
import { ago } from "../../domain/readable.ts";
import app from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import styles from "../inbox.module.css";
import type { Somewhere } from "../projects/thread-counts.tsx";
import type { Go, InboxTab } from "../route.ts";
import { LibraryBody } from "./library.tsx";

const TABS = [
	["needs", "Needs you"],
	["stopped", "Stopped"],
	["all", "All"],
] as const satisfies readonly (readonly [InboxTab, string])[];

export function InboxPage({
	go,
	rows,
	tab,
}: {
	readonly go: Go;
	/** Every thread with its project; `undefined` while they load. */
	readonly rows: readonly Somewhere[] | undefined;
	readonly tab: InboxTab;
}) {
	const shown = useMemo(
		() =>
			(rows ?? [])
				.filter(({ thread }) => thread.status === tab)
				.sort((a, b) => b.thread.updatedAt - a.thread.updatedAt),
		[rows, tab],
	);
	const count = (one: InboxTab) =>
		(rows ?? []).filter(({ thread }) => (one === "all" ? true : thread.status === one)).length;
	return (
		<div className={`${styles.page} ${styles.pageSingle}`} data-rocket-inbox="">
			<section className={styles.listPane}>
				<header className={styles.header}>
					<h1 className={styles.title}>Inbox</h1>
					<SegmentedControl.Root<InboxTab>
						aria-label="Inbox"
						className={`${app.segmented} ${styles.tabs}`}
						density="compact"
						onValueChange={([next]) => {
							if (next !== undefined) go({ view: "inbox", inbox: next });
						}}
						value={[tab]}
					>
						{TABS.map(([one, label]) => (
							<SegmentedControl.Item data-rocket-inbox-tab={one} key={one} value={one}>
								{label}
								{count(one) > 0 ? <span> {count(one)}</span> : null}
							</SegmentedControl.Item>
						))}
					</SegmentedControl.Root>
				</header>
				{tab === "all" ? (
					<LibraryBody go={go} rows={rows} />
				) : rows === undefined ? (
					<LoadingStatus className={styles.empty} label="Loading…" />
				) : shown.length === 0 ? (
					<EmptyState.Root
						className={`${app.emptyState} ${styles.emptyState}`}
						data-rocket-empty-state=""
						data-rocket-inbox-empty=""
					>
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Description>
									{tab === "needs" ? "Nothing needs you." : "No stopped threads."}
								</EmptyState.Description>
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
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
