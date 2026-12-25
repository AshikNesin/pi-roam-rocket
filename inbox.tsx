// Rocket's Inbox: reads Pi Roam's `RequestInbox` directly (one source of truth with Pi Roam's own Inbox) and renders
// selected requests with `RequestSheet` and the same registered `requestForm`s.

import { type RequestId, RequestInbox, type RequestView } from "@earendil-works/pi-roam/v1";
import { InboxIcon, RequestSheet, useAction, useComponent, useHeld, useRequest } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import { MergeRequest, QuestionRequest, StoppedRequest } from "./contract.ts";
import styles from "./inbox.module.css";
import { OpenTaskContext } from "./request-forms.tsx";

export type InboxTab = "waiting" | "closed";

const REVISION = ["revision"] as const;
const PAGE_SIZE = 50;

export type RocketInboxData = {
	readonly count: number | undefined;
	readonly revision: string | undefined;
	readonly ready: boolean;
	readonly load: (
		tab: InboxTab,
		after?: RequestId,
	) => Promise<{ readonly rows: readonly RequestView[]; readonly next?: RequestId } | undefined>;
};

/** Follows Pi Roam's `RequestInbox` live: count, revision, and paging for Waiting for you and Closed. */
export function useRocketInbox(): RocketInboxData {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [count, setCount] = useState<number | undefined>(undefined);

	useEffect(() => {
		if (held === undefined) return;
		void revision;
		let active = true;
		void overlap((ctx) => held.plain.count({}, ctx)).then((reply) => {
			if (active && reply.kind === "done") setCount(reply.value);
		});
		return () => {
			active = false;
		};
	}, [held, revision, overlap]);

	const load = useCallback(
		async (tab: InboxTab, after?: RequestId) => {
			if (held === undefined) return undefined;
			const cursor = { limit: PAGE_SIZE, ...(after === undefined ? {} : { after }) };
			const reply = await overlap((ctx) =>
				tab === "closed"
					? held.plain.page({ ...cursor, closed: true }, ctx)
					: held.plain.actionablePage(cursor, ctx),
			);
			return reply.kind === "done" ? reply.value : undefined;
		},
		[held, overlap],
	);

	return { count, revision, ready: held !== undefined, load };
}

function ago(at: number): string {
	const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
	return `${Math.round(minutes / (60 * 24))}d`;
}

function sourceLabelOf(row: RequestView): string {
	const input = row.input as Record<string, unknown> | null;
	if (
		input !== null &&
		typeof input === "object" &&
		(row.type === MergeRequest.name || row.type === QuestionRequest.name || row.type === StoppedRequest.name)
	) {
		const repo = typeof input.repository === "string" ? input.repository : "";
		const shortRepo = repo === "" ? "Scratch" : (repo.split("/")[1] ?? repo);
		const prNumber = typeof input.prNumber === "number" && input.prNumber > 0 ? ` #${input.prNumber}` : "";
		return `${shortRepo}${prNumber}`;
	}
	return row.place.replace(/^Root › /, "") || row.asker;
}

function outcomeLabelOf(row: RequestView): string | undefined {
	const kind = row.outcome?.kind;
	if (kind === "resolved") return "Answered";
	if (kind === "declined") return "Declined";
	if (kind === "expired") return "Expired";
	if (kind === "closed") return "Closed";
	return undefined;
}

/** Rocket's Inbox page: Waiting for you and Closed tabs on the left, Pi Roam's RequestSheet on the right. */
export function RocketInboxPage({
	inbox,
	openTask,
}: {
	readonly inbox: RocketInboxData;
	readonly openTask: (task: string) => void;
}) {
	const [tab, setTab] = useState<InboxTab>("waiting");
	const [rows, setRows] = useState<readonly RequestView[] | null>(null);
	const [next, setNext] = useState<RequestId | undefined>(undefined);
	const [loadingMore, setLoadingMore] = useState(false);
	const [selected, setSelected] = useState<RequestId | undefined>(undefined);
	const Sheet = useComponent(RequestSheet);
	const state = useRequest(selected);

	useEffect(() => {
		if (!inbox.ready) return;
		void inbox.revision;
		let active = true;
		void inbox.load(tab).then((page) => {
			if (!active || page === undefined) return;
			setRows(page.rows);
			setNext(page.next);
		});
		return () => {
			active = false;
		};
	}, [inbox.ready, inbox.revision, inbox.load, tab]);

	const loadMore = async () => {
		if (next === undefined || loadingMore) return;
		setLoadingMore(true);
		try {
			const page = await inbox.load(tab, next);
			if (page !== undefined) {
				setRows((prev) => [...(prev ?? []), ...page.rows]);
				setNext(page.next);
			}
		} finally {
			setLoadingMore(false);
		}
	};

	const selectedRow = rows?.find((r) => r.request === selected);
	const hasDetail = selected !== undefined;

	return (
		<div className={hasDetail ? styles.page : `${styles.page} ${styles.pageSingle}`} data-rocket-inbox="">
			<section className={hasDetail ? `${styles.listPane} ${styles.hideOnPhone}` : styles.listPane}>
				<header className={styles.header}>
					<h1 className={styles.title}>Inbox</h1>
					<div className={styles.tabs} role="tablist">
						<button
							aria-selected={tab === "waiting"}
							className={tab === "waiting" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
							data-rocket-inbox-tab="waiting"
							onClick={() => {
								setTab("waiting");
								setSelected(undefined);
							}}
							role="tab"
							type="button"
						>
							Waiting for you
						</button>
						<button
							aria-selected={tab === "closed"}
							className={tab === "closed" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
							data-rocket-inbox-tab="closed"
							onClick={() => {
								setTab("closed");
								setSelected(undefined);
							}}
							role="tab"
							type="button"
						>
							Closed
						</button>
					</div>
				</header>

				{rows === null ? (
					<p className={styles.empty}>Loading…</p>
				) : rows.length === 0 ? (
					<p className={styles.empty} data-rocket-inbox-empty="">
						{tab === "waiting" ? "Nothing waits for you." : "No closed requests yet."}
					</p>
				) : (
					<ul className={styles.list} data-rocket-inbox-list="">
						{rows.map((row) => {
							const outcome = tab === "closed" ? outcomeLabelOf(row) : undefined;
							return (
								<li key={row.request}>
									<button
										aria-current={selected === row.request ? "true" : undefined}
										className={selected === row.request ? `${styles.row} ${styles.rowSelected}` : styles.row}
										data-rocket-inbox-row={row.request}
										data-rocket-inbox-type={row.type}
										onClick={() => setSelected(row.request)}
										type="button"
									>
										<span className={styles.rowTop}>
											<span className={styles.rowIcon} aria-hidden="true">
												<InboxIcon />
											</span>
											<span className={styles.rowSource}>{sourceLabelOf(row)}</span>
											<span className={styles.rowAge}>{ago(row.raisedAt)}</span>
										</span>
										<span className={styles.rowTitle}>{row.description}</span>
										{outcome !== undefined ? <span className={styles.rowOutcome}>{outcome}</span> : null}
									</button>
								</li>
							);
						})}
					</ul>
				)}

				{next !== undefined ? (
					<button className={styles.more} disabled={loadingMore} onClick={() => void loadMore()} type="button">
						{loadingMore ? "Loading…" : "Load more"}
					</button>
				) : null}
			</section>

			{hasDetail ? (
				<section className={styles.detailPane} data-rocket-inbox-detail="">
					<div className={styles.detailBar}>
						<button
							className={styles.back}
							data-rocket-inbox-back=""
							onClick={() => setSelected(undefined)}
							type="button"
						>
							<span aria-hidden="true">←</span>
							<span className={styles.backTitle}>
								{selectedRow ? `${sourceLabelOf(selectedRow)} ${selectedRow.description}` : "Inbox"}
							</span>
						</button>
					</div>
					<div className={styles.detailBody}>
						<OpenTaskContext.Provider value={openTask}>
							{Sheet !== undefined ? <Sheet state={state} /> : null}
						</OpenTaskContext.Provider>
					</div>
				</section>
			) : null}
		</div>
	);
}
