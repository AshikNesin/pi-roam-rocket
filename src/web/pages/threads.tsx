// Rocket's Threads page: every thread of every project, grouped by repository, the ones waiting for their person first.
// A search, a repository and a status narrow it. A row opens the thread in its project.

import { EmptyState } from "@earendil-works/elanor-react";
import { SearchField, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { threadLine } from "../../domain/project.ts";
import { ago, nameOf } from "../../domain/readable.ts";
import { messages } from "../../messages.ts";
import app from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import type { Somewhere } from "../projects/thread-counts.tsx";
import { STAND_LABEL, standOf, ThreadMark } from "../projects/thread-parts.tsx";
import type { Thread } from "../projects/use-projects.ts";
import type { Go } from "../route.ts";
import styles from "./threads.module.css";

type Status = "active" | "archived" | "all";
const STATUSES = [
	["active", "Active"],
	["archived", "Archived"],
	["all", "All"],
] as const;
const ARCHIVED: ReadonlySet<string> = new Set(["stopped", "resolved"]);
/** Sections with no repository of their own. */
const NO_REPOSITORY = "";

/** The repository a thread is read under: its own, else the first extra one, else none. */
const repositoryOf = (thread: Thread): string => thread.repository || thread.repositories[0] || "";

const matches = (text: string, typed: string) => text.toLowerCase().includes(typed.trim().toLowerCase());

function Row({ go, one }: { readonly go: Go; readonly one: Somewhere }) {
	const { space, name, thread } = one;
	const stand = standOf(thread);
	const line = threadLine(thread).split("\n")[0] ?? "";
	return (
		<li>
			<button
				className={styles.row}
				data-rocket-inbox-row={thread.id}
				data-rocket-inbox-type={thread.status}
				data-rocket-threads-row={thread.id}
				onClick={() => go({ view: "projects", space, thread: thread.id })}
				type="button"
			>
				<ThreadMark stand={stand} />
				<span className={styles.rowBody}>
					<span className={styles.rowTop}>
						<span className={styles.rowTitle}>{thread.title}</span>
						<span className={styles.rowStand} data-stand={stand}>
							{STAND_LABEL[stand]}
						</span>
					</span>
					<span className={styles.rowMeta}>
						<span className={styles.rowProject}>{name}</span>
						<span>·</span>
						<span>{ago(thread.updatedAt)}</span>
						{line !== "" && stand !== "needs" ? (
							<>
								<span>·</span>
								<span className={styles.rowLine}>{line}</span>
							</>
						) : null}
					</span>
				</span>
			</button>
		</li>
	);
}

export function ThreadsPage({
	go,
	rows,
}: {
	readonly go: Go;
	/** Every thread with its project; `undefined` while they load. */
	readonly rows: readonly Somewhere[] | undefined;
}) {
	const { t } = useMessages(messages);
	const [typed, setTyped] = useState("");
	const [repository, setRepository] = useState("all");
	const [status, setStatus] = useState<Status>("active");

	const repositories = useMemo(
		() =>
			[...new Set((rows ?? []).map((one) => repositoryOf(one.thread)).filter((one) => one !== ""))].sort((a, b) =>
				a.localeCompare(b),
			),
		[rows],
	);
	const shown = useMemo(
		() =>
			(rows ?? [])
				.filter(({ thread }) => status === "all" || (status === "archived") === ARCHIVED.has(thread.status))
				.filter(({ thread }) => repository === "all" || repositoryOf(thread) === repository)
				.filter(
					({ name, thread }) =>
						typed.trim() === "" || matches(`${thread.title} ${thread.brief} ${name} ${thread.report}`, typed),
				)
				.sort((a, b) => b.thread.updatedAt - a.thread.updatedAt),
		[rows, status, repository, typed],
	);
	const waiting = shown.filter(({ thread }) => thread.status === "needs");
	const groups = useMemo(() => {
		const by = new Map<string, Somewhere[]>();
		for (const one of shown) {
			const key = repositoryOf(one.thread);
			by.set(key, [...(by.get(key) ?? []), one]);
		}
		// The repository last worked in comes first; the one with no repository last.
		return [...by].sort(([a], [b]) => {
			if (a === NO_REPOSITORY) return 1;
			if (b === NO_REPOSITORY) return -1;
			return 0;
		});
	}, [shown]);

	return (
		<div className={styles.page} data-rocket-threads="" data-rocket-threads-page="">
			<header className={styles.header}>
				<h1 className={styles.title}>Threads</h1>
				<p className={styles.lede}>Every thread of every project, by repository.</p>
			</header>
			<div className={styles.body} data-rocket-inbox-all="">
				<div className={styles.toolbar}>
					<div className={`${app.searchField} ${styles.search}`}>
						<SearchField
							autoFocus={false}
							clearLabel={t("clearSearch")}
							data={{ "data-rocket-inbox-search": "" }}
							onChange={setTyped}
							placeholder="Search threads"
							value={typed}
						/>
					</div>
					<label className={styles.field}>
						<span>Repository</span>
						<select
							aria-label="Repository"
							data-rocket-inbox-repository=""
							onChange={(event) => setRepository(event.currentTarget.value)}
							value={repository}
						>
							<option value="all">All</option>
							{repositories.map((one) => (
								<option key={one} value={one}>
									{nameOf(one)}
								</option>
							))}
						</select>
					</label>
					<label className={styles.field}>
						<span>Status</span>
						<select
							aria-label="Status"
							data-rocket-inbox-status=""
							onChange={(event) => setStatus(event.currentTarget.value as Status)}
							value={status}
						>
							{STATUSES.map(([one, label]) => (
								<option key={one} value={one}>
									{label}
								</option>
							))}
						</select>
					</label>
				</div>

				{rows === undefined ? (
					<LoadingStatus className={styles.empty} label="Loading…" />
				) : shown.length === 0 ? (
					<EmptyState.Root className={app.emptyState} data-rocket-empty-state="" data-rocket-inbox-empty="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Description>
									{rows.length === 0 ? "No threads yet." : "Nothing matches."}
								</EmptyState.Description>
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
				) : (
					<>
						{waiting.length === 0 ? null : (
							<section className={styles.group} data-rocket-inbox-waiting={waiting.length}>
								<h2 className={styles.groupHead}>Waiting for you</h2>
								<ul className={styles.rows}>
									{waiting.map((one) => (
										<Row go={go} key={one.thread.id} one={one} />
									))}
								</ul>
							</section>
						)}
						{groups.map(([key, ones]) => (
							<section className={styles.group} data-rocket-inbox-repo={key} key={key}>
								<h2 className={styles.groupHead}>
									<span className={styles.groupName}>
										{key === NO_REPOSITORY ? "No repository" : nameOf(key)}
									</span>
									{key === NO_REPOSITORY ? null : <span className={styles.groupRepo}>{key}</span>}
									<span className={styles.groupCount}>
										{ones.length} {ones.length === 1 ? "thread" : "threads"}
									</span>
								</h2>
								<ul className={styles.rows}>
									{ones.map((one) => (
										<Row go={go} key={one.thread.id} one={one} />
									))}
								</ul>
							</section>
						))}
					</>
				)}
			</div>
		</div>
	);
}
