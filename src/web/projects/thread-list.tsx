// The project's threads in the side pane: a search field, then the threads by where they stand (Needs you, Working,
// Done, and Resolved, folded until asked for), each with the one line that says how it goes.

import { EmptyState } from "@earendil-works/elanor-react";
import { ExpandMoreIcon, SearchIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { type ThreadGroupName, threadGroups, threadLine } from "../../domain/project.ts";
import { ago } from "../../domain/readable.ts";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import css from "./thread-list.module.css";
import { ChangesCount, PullLink, STAND_LABEL, standOf, ThreadMark } from "./thread-parts.tsx";
import type { Thread } from "./use-projects.ts";

const AGES_MS = 30_000;

/** The time now, moving often enough for ages in minutes. */
function useNow(): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const clock = setInterval(() => setNow(Date.now()), AGES_MS);
		return () => clearInterval(clock);
	}, []);
	return now;
}

function ThreadRow({
	thread,
	now,
	open,
}: {
	readonly thread: Thread;
	readonly now: number;
	readonly open: (thread: string) => void;
}) {
	const line = threadLine(thread);
	const working = thread.status === "working";
	const stand = standOf(thread);
	const facts = thread.changes.files > 0 || thread.pr !== "";
	return (
		<div className={css.item} data-rocket-thread-row={thread.status} data-rocket-thread-stand={stand}>
			<button className={css.main} data-rocket-thread={thread.id} onClick={() => open(thread.id)} type="button">
				<ThreadMark stand={stand} />
				<span className={css.words}>
					<span className={css.top}>
						<span className={css.title} title={thread.title}>
							{thread.title}
						</span>
						{/* The row's clock starts at a render: a thread changed since is "now", never in the future. */}
						<span className={styles.age}>{ago(thread.updatedAt, Math.max(now, thread.updatedAt))}</span>
					</span>
					{line !== "" ? (
						<span className={working ? styles.doing : css.line} title={line}>
							{line}
						</span>
					) : null}
				</span>
			</button>
			{facts ? (
				<div className={css.facts}>
					<ChangesCount changes={thread.changes} />
					{/* Only what the thread itself knows: a list never asks GitHub for every row. */}
					<PullLink pr={thread.pr} status={thread.merged ? "merged" : undefined} />
				</div>
			) : null}
		</div>
	);
}

export function ThreadList({
	threads,
	open,
}: {
	/** `undefined` while they load. */
	readonly threads: readonly Thread[] | undefined;
	readonly open: (thread: string) => void;
}) {
	const [search, setSearch] = useState("");
	const [mode, setMode] = useState<"list" | "board">("list");
	const [turned, setTurned] = useState<readonly ThreadGroupName[]>([]);
	const now = useNow();
	const wanted = search.trim().toLowerCase();
	const groups = useMemo(
		() =>
			threadGroups(
				(threads ?? []).filter(
					(one) =>
						wanted === "" ||
						`${one.title}\n${one.repository}\n${threadLine(one)}\n${one.pr}\n${STAND_LABEL[standOf(one)]}`
							.toLowerCase()
							.includes(wanted),
				),
			),
		[threads, wanted],
	);

	if (threads === undefined) return <LoadingStatus className={css.none} label="Reading the threads…" />;
	if (threads.length === 0)
		return (
			<EmptyState.Root className={css.empty} data-rocket-empty-state="" data-rocket-threads-empty="">
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Title level={3}>No threads yet</EmptyState.Title>
						<EmptyState.Description>
							Ask for something in the chat. The project starts a thread for each piece of work and shows it
							here.
						</EmptyState.Description>
					</EmptyState.Copy>
				</EmptyState.Body>
			</EmptyState.Root>
		);

	return (
		<>
			<div className={css.toolbar}>
				<label className={css.search}>
					<SearchIcon />
					<input
						aria-label="Search threads"
						data-rocket-thread-search=""
						onChange={(event) => setSearch(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.key !== "Escape" || search === "") return;
							event.preventDefault();
							setSearch("");
						}}
						placeholder="Search threads"
						type="text"
						value={search}
					/>
				</label>
				<fieldset aria-label="View mode" className={css.modeToggle}>
					<button
						aria-pressed={mode === "list"}
						className={mode === "list" ? css.modeOn : css.modeOff}
						data-rocket-threads-mode="list"
						onClick={() => setMode("list")}
						type="button"
					>
						List
					</button>
					<button
						aria-pressed={mode === "board"}
						className={mode === "board" ? css.modeOn : css.modeOff}
						data-rocket-threads-mode="board"
						onClick={() => setMode("board")}
						type="button"
					>
						Board
					</button>
				</fieldset>
			</div>
			{mode === "board" ? (
				<div className={css.board} data-rocket-threads-board="">
					{groups.length === 0 ? <p className={css.none}>No thread matches “{search.trim()}”.</p> : null}
					{groups.map((group) => (
						<section className={css.col} data-rocket-board-col={group.name} key={group.name}>
							<header className={css.colHead}>
								<span>{group.title}</span>
								<span className={css.colCount}>{group.threads.length}</span>
							</header>
							<div className={css.colCards}>
								{group.threads.map((thread) => {
									const stand = standOf(thread);
									const line = threadLine(thread);
									return (
										<button
											className={css.card}
											data-rocket-thread={thread.id}
											key={thread.id}
											onClick={() => open(thread.id)}
											type="button"
										>
											<span className={css.cardTop}>
												<ThreadMark stand={stand} />
												<span className={css.title}>{thread.title}</span>
											</span>
											{line !== "" ? <span className={css.line}>{line}</span> : null}
											<span className={css.cardMeta}>
												<ChangesCount changes={thread.changes} />
												<span className={styles.age}>
													{ago(thread.updatedAt, Math.max(now, thread.updatedAt))}
												</span>
											</span>
										</button>
									);
								})}
							</div>
						</section>
					))}
				</div>
			) : (
				<div className={css.list} data-rocket-threads={threads.length}>
					{groups.length === 0 ? <p className={css.none}>No thread matches “{search.trim()}”.</p> : null}
					{groups.map((group) => {
						// Resolved starts folded, the others open; a search looks into every one.
						const folded = wanted === "" && (group.name === "resolved") !== turned.includes(group.name);
						return (
							<section data-rocket-thread-group={group.name} key={group.name}>
								<button
									aria-expanded={!folded}
									className={css.head}
									data-rocket-thread-toggle={group.name}
									onClick={() =>
										setTurned((was) =>
											was.includes(group.name)
												? was.filter((one) => one !== group.name)
												: [...was, group.name],
										)
									}
									type="button"
								>
									{group.title} · {group.threads.length}
									<ExpandMoreIcon aria-hidden="true" />
								</button>
								{folded
									? null
									: group.threads.map((thread) => (
											<ThreadRow key={thread.id} now={now} open={open} thread={thread} />
										))}
							</section>
						);
					})}
				</div>
			)}
		</>
	);
}
