// One thread open in the side pane: what it is and how it goes, its conversation (its own composer is where to reply),
// and what it changed.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon, ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { costText, tokensText } from "../../domain/stats.ts";
import { nameOf } from "../../domain/task-view.ts";
import { plain } from "../../domain/words.ts";
import styles from "../app.module.css";
import { DiffView } from "../pages/diff.tsx";
import type { Task } from "../types.ts";
import { Conversation } from "./project-conversation.tsx";
import type { SideRequest } from "./project-side.tsx";
import { ChangesCount, PullLink, STATUS_LABEL, ThreadMark } from "./thread-parts.tsx";
import css from "./thread-view.module.css";
import { type Thread, useActionOn } from "./use-projects.ts";

/** The thread's changes, a file at a time, as a task's are drawn. */
function ThreadDiff({ thread }: { readonly thread: Thread }) {
	const { held, diff, pr, status, updatedAt } = thread;
	const [none, setNone] = useState(false);
	// The task page's diff, given what it reads of a task: it asks again when one of these changes.
	const task = useMemo(
		() =>
			({
				held,
				pr,
				status,
				round: updatedAt,
				can: {
					read: diff && {
						diff: async (...args: Parameters<typeof diff>) => {
							const files = await diff(...args);
							setNone(files.length === 0);
							return files;
						},
					},
				},
			}) as unknown as Task,
		[held, diff, pr, status, updatedAt],
	);
	const unseen = none && pr === "";
	return (
		<>
			{unseen ? <p className={styles.empty}>These changes are too large to show here.</p> : null}
			<div className={css.diff} hidden={unseen}>
				<DiffView task={task} />
			</div>
		</>
	);
}

export function ThreadView({
	thread,
	primary,
	diff,
	setDiff,
	back,
	area,
	onOpenSide,
	onCloseSide,
}: {
	readonly thread: Thread;
	/** The project's primary repository: a thread names its own only where it is another. */
	readonly primary: string | undefined;
	/** Whether its changes show, in place of its conversation. */
	readonly diff: boolean;
	readonly setDiff: (diff: boolean) => void;
	readonly back: () => void;
	readonly area: string;
	readonly onOpenSide: (request: SideRequest) => void;
	readonly onCloseSide: () => void;
}) {
	const action = useActionOn(thread.held);
	const { edit, status, changes, pr, tokens, micros } = thread;
	const changed = changes.files > 0 || pr !== "";
	const showsDiff = diff && changed;
	return (
		<div className={css.thread} data-rocket-thread-open={status}>
			<header className={css.head}>
				<button
					aria-label="Back to the threads"
					className={styles.navIcon}
					data-rocket-thread-back=""
					onClick={back}
					type="button"
				>
					<ArrowBackIcon />
				</button>
				<h2 title={thread.title}>{thread.title}</h2>
				{edit === undefined ? null : status === "working" ? (
					<button
						className={`${styles.quiet} ${styles.danger} ${css.act}`}
						data-rocket-thread-stop=""
						disabled={action.pending}
						onClick={() => void action.run((ctx) => edit.stop({}, ctx))}
						type="button"
					>
						Stop
					</button>
				) : status !== "resolved" ? (
					<button
						className={`${styles.quiet} ${css.act}`}
						data-rocket-thread-resolve=""
						disabled={action.pending}
						onClick={() => void action.run((ctx) => edit.resolve({}, ctx))}
						title="Nothing more is wanted of it. Writing to it picks it up again."
						type="button"
					>
						Put away
					</button>
				) : null}
			</header>
			<div className={css.facts}>
				<span className={css.state}>
					<ThreadMark status={status} />
					{status === "working" ? (
						<span className={styles.doing} title={thread.doing}>
							{thread.doing !== "" ? thread.doing : "Working"}
						</span>
					) : (
						<span data-rocket-thread-state="">
							{status === "resolved" && edit !== undefined
								? "Put away. Write to pick it up again."
								: STATUS_LABEL[status]}
						</span>
					)}
				</span>
				<ChangesCount changes={changes} />
				<PullLink pr={pr} />
				{thread.repository !== "" && thread.repository !== primary ? (
					<span className={css.where} title={thread.repository}>
						{nameOf(thread.repository)}
					</span>
				) : null}
				{tokens > 0 ? (
					<span className={css.spent} title="Tokens and cost of this thread so far">
						{tokensText(tokens)} tokens{micros > 0 ? ` · ${costText(micros)}` : ""}
					</span>
				) : null}
				{changed ? (
					<div className={`${styles.tabs} ${css.tabs}`}>
						<button
							aria-pressed={!showsDiff}
							data-rocket-thread-chat=""
							onClick={() => setDiff(false)}
							type="button"
						>
							Chat
						</button>
						<button
							aria-pressed={showsDiff}
							data-rocket-thread-diff=""
							onClick={() => setDiff(true)}
							type="button"
						>
							Diff
						</button>
					</div>
				) : null}
			</div>
			<ErrorLine text={action.error} />
			{showsDiff ? (
				<div className={styles.body}>
					<ThreadDiff thread={thread} />
				</div>
			) : thread.session !== "" ? (
				<Conversation
					area={area}
					closed={
						thread.report !== "" ? plain(thread.report) : "This thread's chat is private to whoever started it."
					}
					key={thread.session}
					onCloseSide={onCloseSide}
					onOpenSide={onOpenSide}
					session={thread.session as SessionId}
				/>
			) : (
				<p className={styles.empty}>{status === "needs" ? thread.report : "Starting the thread…"}</p>
			)}
		</div>
	);
}
