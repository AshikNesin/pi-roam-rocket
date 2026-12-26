// Rocket's Inbox: reads Pi Roam's `RequestInbox` directly (one source of truth with Pi Roam's own Inbox), auto-advances
// selection when a waiting request settles, and renders Rocket's native detail header beside the registered request forms.

import { type RequestId, RequestInbox, type RequestView, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { InboxIcon, RequestSheet, useAction, useComponent, useHeld, useRequest } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MergeRequest, QuestionRequest, StoppedRequest } from "../../contract.ts";
import { collectLivePage, countLiveWaiting, isLiveWaitingRow, isRocketRequestType } from "../../domain/inbox-filter.ts";
import { ago, nameOf } from "../../domain/task-view.ts";
import { Avatar } from "../components/avatar.tsx";
import { OpenTaskContext } from "../components/request-forms.tsx";
import type { FailedAutomation } from "../hooks/use-admin.ts";
import styles from "../inbox.module.css";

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

/** Follows Pi Roam's `RequestInbox` live, excluding superseded Rocket requests, with memoized return identity. */
export function useRocketInbox(
	placeId: WorkspaceId | undefined,
	tasks: readonly { readonly id: string; readonly request: string }[],
): RocketInboxData {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [count, setCount] = useState<number | undefined>(undefined);

	const liveKey = useMemo(
		() =>
			tasks
				.filter((task) => task.request !== "")
				.map((task) => `${task.id}:${task.request}`)
				.sort()
				.join(","),
		[tasks],
	);

	const liveByTask = useMemo(() => {
		const map = new Map<string, string>();
		if (liveKey === "") return map;
		for (const entry of liveKey.split(",")) {
			const at = entry.indexOf(":");
			if (at > 0) map.set(entry.slice(0, at), entry.slice(at + 1));
		}
		return map;
	}, [liveKey]);

	const version = `${revision ?? ""}|${placeId ?? ""}|${liveKey}`;
	const keep = useCallback((row: RequestView) => isLiveWaitingRow(row, placeId, liveByTask), [placeId, liveByTask]);

	const fetchActionable = useCallback(
		async (after: RequestId | undefined, limit: number) => {
			if (held === undefined) return undefined;
			const cursor = { limit, ...(after === undefined ? {} : { after }) };
			const reply = await overlap((ctx) => held.plain.actionablePage(cursor, ctx));
			return reply.kind === "done" ? reply.value : undefined;
		},
		[held, overlap],
	);

	useEffect(() => {
		if (held === undefined) return;
		void version;
		let active = true;
		void countLiveWaiting(fetchActionable, keep).then((total) => {
			if (active && total !== undefined) setCount(total);
		});
		return () => {
			active = false;
		};
	}, [held, version, fetchActionable, keep]);

	const load = useCallback(
		async (tab: InboxTab, after?: RequestId) => {
			if (held === undefined) return undefined;
			if (tab === "closed") {
				const cursor = { limit: PAGE_SIZE, ...(after === undefined ? {} : { after }) };
				const reply = await overlap((ctx) => held.plain.page({ ...cursor, closed: true }, ctx));
				return reply.kind === "done" ? reply.value : undefined;
			}
			return collectLivePage(fetchActionable, keep, PAGE_SIZE, after);
		},
		[held, overlap, fetchActionable, keep],
	);

	return useMemo(() => ({ count, revision: version, ready: held !== undefined, load }), [count, version, held, load]);
}

function sourceLabelOf(row: RequestView): string {
	const input = row.input as Record<string, unknown> | null;
	if (
		input !== null &&
		typeof input === "object" &&
		(row.type === MergeRequest.name || row.type === QuestionRequest.name || row.type === StoppedRequest.name)
	) {
		const repo = typeof input.repository === "string" ? input.repository : "";
		const prNumber = typeof input.prNumber === "number" && input.prNumber > 0 ? ` #${input.prNumber}` : "";
		return `${nameOf(repo)}${prNumber}`;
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

type RocketMeta = {
	readonly task: string;
	readonly repository: string;
	readonly pr: string;
	readonly prNumber: number;
	readonly round: number;
	readonly quick: boolean;
};

function rocketMetaOf(row: RequestView): RocketMeta | undefined {
	if (!isRocketRequestType(row.type)) return undefined;
	const input = row.input as Record<string, unknown> | null;
	if (input === null || typeof input !== "object") return undefined;
	return {
		task: typeof input.task === "string" ? input.task : "",
		repository: typeof input.repository === "string" ? input.repository : "",
		pr: typeof input.pr === "string" ? input.pr : "",
		prNumber: typeof input.prNumber === "number" ? input.prNumber : 0,
		round: typeof input.round === "number" ? input.round : 0,
		quick: input.quick === true,
	};
}

function rocketStatusOf(row: RequestView, meta: RocketMeta): { readonly label: string; readonly dot: string } {
	const outcome = outcomeLabelOf(row);
	if (outcome !== undefined) return { label: outcome, dot: styles.dotClosed };
	if (row.type === MergeRequest.name) return { label: "Ready for you", dot: styles.dotReady };
	if (row.type === StoppedRequest.name) return { label: "Stopped", dot: styles.dotStopped };
	return { label: meta.quick ? "Your turn" : "Waiting on you", dot: styles.dotWaiting };
}

/** Rocket's native detail header for Rocket requests; falls back to Pi Roam's `RequestSheet` for other plugins. */
function RocketRequestDetail({
	state,
	openTask,
}: {
	readonly state: ReturnType<typeof useRequest>;
	readonly openTask: (task: string) => void;
}) {
	const Sheet = useComponent(RequestSheet);
	const view = state.shown;
	if (view === undefined) {
		return <p className={styles.empty}>{state.failed || state.unavailable ? "Not available." : "Loading…"}</p>;
	}
	const meta = rocketMetaOf(view);
	if (meta === undefined) {
		return Sheet !== undefined ? <Sheet state={state} /> : null;
	}
	const status = rocketStatusOf(view, meta);
	const settledBy = state.settled?.by?.name;
	const settledLine =
		state.settled === undefined
			? undefined
			: state.settled.kind === "declined"
				? settledBy
					? `Declined by ${settledBy}`
					: "Declined"
				: state.settled.kind === "resolved"
					? settledBy
						? `Answered by ${settledBy}`
						: "Answered"
					: state.settled.kind === "expired"
						? "Expired"
						: "Closed";

	return (
		<OpenTaskContext.Provider value={openTask}>
			<header className={styles.detailHead} data-rocket-inbox-head="">
				<div className={styles.detailMeta}>
					<span className={styles.detailStatus}>
						<i aria-hidden="true" className={`${styles.dot} ${status.dot}`} />
						{status.label}
					</span>
					<Avatar repository={meta.repository} />
					<span>{meta.repository === "" ? "Scratch" : meta.repository}</span>
					{meta.pr !== "" ? (
						<a className={styles.detailPr} href={meta.pr} rel="noreferrer" target="_blank">
							{meta.prNumber > 0 ? `#${meta.prNumber} ↗` : "Pull request ↗"}
						</a>
					) : null}
					{meta.round > 1 ? <span>· round {meta.round}</span> : null}
					<span>· {ago(view.raisedAt)}</span>
				</div>
				<h2 className={styles.detailTitle}>{view.description}</h2>
				{view.why ? <p className={styles.detailWhy}>{view.why}</p> : null}
				{settledLine !== undefined ? (
					<p className={styles.detailWaiting}>{settledLine}</p>
				) : view.waiting ? (
					<p className={styles.detailWaiting}>{view.waiting}</p>
				) : null}
			</header>
			{state.renderForm()}
		</OpenTaskContext.Provider>
	);
}

/** Rocket's Inbox page: Waiting for you and Closed tabs on the left, live request detail on the right. */
export function RocketInboxPage({
	inbox,
	failures,
	openTask,
	openAutomations,
}: {
	readonly inbox: RocketInboxData;
	readonly failures: readonly FailedAutomation[];
	readonly openAutomations: () => void;
	readonly openTask: (task: string) => void;
}) {
	const [tab, setTab] = useState<InboxTab>("waiting");
	const [rows, setRows] = useState<readonly RequestView[] | null>(null);
	const [next, setNext] = useState<RequestId | undefined>(undefined);
	const [loadingMore, setLoadingMore] = useState(false);
	const [selected, setSelected] = useState<RequestId | undefined>(undefined);
	const prevRows = useRef<readonly RequestView[]>([]);
	const state = useRequest(selected);

	useEffect(() => {
		if (!inbox.ready) return;
		void inbox.revision;
		let active = true;
		void inbox.load(tab).then((page) => {
			if (!active || page === undefined) return;
			setRows(page.rows);
			setNext(page.next);
			// When a selected waiting request leaves the list after being answered, advance to the next waiting item.
			if (tab === "waiting") {
				setSelected((current) => {
					if (current === undefined) return undefined;
					if (page.rows.some((row) => row.request === current)) return current;
					const oldIndex = prevRows.current.findIndex((row) => row.request === current);
					if (oldIndex < 0 || page.rows.length === 0) return undefined;
					return page.rows[Math.min(oldIndex, page.rows.length - 1)]?.request;
				});
			}
			prevRows.current = page.rows;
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
				setRows((prev) => {
					const merged = [...(prev ?? []), ...page.rows];
					prevRows.current = merged;
					return merged;
				});
				setNext(page.next);
			}
		} finally {
			setLoadingMore(false);
		}
	};

	const selectedRow = rows?.find((r) => r.request === selected);
	const hasDetail = selected !== undefined;
	const failed = tab === "waiting" ? failures : [];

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

				{failed.length > 0 ? (
					<ul className={styles.list}>
						{failed.map((one) => (
							<li key={one.id}>
								<button
									className={styles.row}
									data-rocket-inbox-failed={one.id}
									onClick={openAutomations}
									type="button"
								>
									<span className={styles.rowTop}>
										<i aria-hidden="true" className={`${styles.dot} ${styles.dotStopped}`} />
										<span className={styles.rowSource}>An automation could not run</span>
										<span className={styles.rowAge}>{ago(one.at)}</span>
									</span>
									<span className={styles.rowTitle}>{one.goal.trim().split("\n")[0]}</span>
									<span className={styles.rowOutcome}>{one.error}</span>
								</button>
							</li>
						))}
					</ul>
				) : null}

				{rows === null ? (
					<p className={styles.empty}>Loading…</p>
				) : rows.length === 0 && failed.length > 0 ? null : rows.length === 0 ? (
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
											<span aria-hidden="true" className={styles.rowIcon}>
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
						<RocketRequestDetail openTask={openTask} state={state} />
					</div>
				</section>
			) : null}
		</div>
	);
}
