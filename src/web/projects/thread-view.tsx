// One thread open in the side pane: what it is and how it goes, its conversation (its own composer is where to reply),
// what it changed, what stands behind that, its reviewer's conversation, and merging its pull request.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { threadLine } from "../../domain/project.ts";
import { costText, tokensText } from "../../domain/stats.ts";
import { nameOf } from "../../domain/task-view.ts";
import { plain } from "../../domain/words.ts";
import styles from "../app.module.css";
import { type ShownPull, usePull } from "../hooks/use-pull.ts";
import { DiffView } from "../pages/diff.tsx";
import type { TaskTab } from "../route.ts";
import type { Task } from "../types.ts";
import { Conversation } from "./project-conversation.tsx";
import type { SideRequest } from "./project-side.tsx";
import { Refused } from "./refused.tsx";
import { ChangesCount, PullLink, STAND_LABEL, standOf, ThreadMark } from "./thread-parts.tsx";
import { ThreadProofs } from "./thread-proof.tsx";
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

/** Its pull request as GitHub has it, asked as a task's is; once it is merged there is nothing left to ask. */
function useThreadPull(thread: Thread): ShownPull | undefined {
	const { id, held, pull, pr, status, stage, round, merged } = thread;
	const task = useMemo(
		() =>
			({
				id,
				held,
				pr: merged ? "" : pr,
				status,
				waiting: false,
				said: stage,
				round,
				can: { read: pull && { pull } },
			}) as unknown as Task,
		[id, held, pull, pr, status, stage, round, merged],
	);
	return usePull(task);
}

const checksOf = ({ title, failing, running, passed }: ShownPull): string =>
	[
		title,
		failing > 0 ? `${failing} failing` : "",
		running > 0 ? `${running} running` : "",
		passed > 0 ? `${passed} passed` : "",
	]
		.filter((part) => part !== "")
		.join(" · ");

export function ThreadView({
	thread,
	primary,
	shown,
	show,
	back,
	area,
	onOpenSide,
	onCloseSide,
}: {
	readonly thread: Thread;
	/** The project's primary repository: a thread names its own only where it is another. */
	readonly primary: string | undefined;
	/** What shows in place of its conversation, as the address has it. */
	readonly shown: TaskTab | undefined;
	readonly show: (tab: TaskTab | undefined) => void;
	readonly back: () => void;
	readonly area: string;
	readonly onOpenSide: (request: SideRequest) => void;
	readonly onCloseSide: () => void;
}) {
	const action = useActionOn(thread.held);
	const { edit, status, changes, pr, tokens, micros, proof, reviewer, merged, workflow } = thread;
	const [asking, setAsking] = useState(false);
	const [merging, setMerging] = useState(false);
	const pull = useThreadPull(thread);
	const stand = standOf(thread);
	const tabs = (
		[
			["chat", "Chat", true],
			["diff", "Diff", changes.files > 0 || pr !== ""],
			["proof", "Proof", proof.length > 0],
			["reviewer", "Reviewer", reviewer !== ""],
		] as const
	).filter(([, , there]) => there);
	// An address naming what the thread hasn't (yet) shows its conversation.
	const tab = tabs.find(([one]) => one === shown)?.[0] ?? "chat";

	const mayMerge = edit !== undefined && pr !== "" && !merged && status !== "working";
	// As the server tells it: a review counts for what was handed over last, and not for what came after it.
	const last = proof.at(-1);
	const unreviewed = workflow.review && !(last?.by === "reviewer" && last.pass);
	const merge = async () => {
		if (edit === undefined) return;
		setMerging(true);
		await action.run((ctx) => edit.merge({}, ctx));
		setMerging(false);
		setAsking(false);
	};
	// It went on, or was merged elsewhere: the question is out of date.
	useEffect(() => {
		if (!mayMerge) setAsking(false);
	}, [mayMerge]);

	return (
		<div className={css.thread} data-rocket-thread-open={status} data-rocket-thread-stand={stand}>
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
				{mayMerge ? (
					<button
						aria-expanded={unreviewed ? asking : undefined}
						className={`${styles.primary} ${css.act}`}
						data-rocket-thread-merge=""
						disabled={action.pending || asking}
						onClick={() => (unreviewed ? setAsking(true) : void merge())}
						title="Merges its pull request and puts the thread away"
						type="button"
					>
						{merging ? "Merging…" : "Merge"}
					</button>
				) : null}
			</header>
			<div className={css.facts} data-last={tabs.length > 1 ? undefined : ""}>
				<span className={css.state}>
					<ThreadMark stand={stand} />
					{stand === "working" ? (
						<span className={styles.doing} title={thread.doing}>
							{thread.doing !== "" ? thread.doing : "Working"}
						</span>
					) : (
						<span className={css.stand} data-rocket-thread-state="" data-stand={stand} title={thread.doing}>
							{stand === "reviewing"
								? threadLine(thread)
								: stand === "resolved" && edit !== undefined
									? "Put away. Write to pick it up again."
									: STAND_LABEL[stand]}
						</span>
					)}
				</span>
				<ChangesCount changes={changes} />
				<PullLink
					bare={stand === "merged"}
					about={pull === undefined ? undefined : checksOf(pull)}
					pr={pr}
					status={merged ? "merged" : pull?.status}
				/>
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
			</div>
			{tabs.length > 1 ? (
				<div className={`${styles.tabs} ${css.tabs}`}>
					{tabs.map(([one, label]) => (
						<button
							aria-pressed={tab === one}
							data-rocket-thread-tab={one}
							key={one}
							onClick={() => show(one === "chat" ? undefined : one)}
							type="button"
							{...{ [`data-rocket-thread-${one}`]: "" }}
						>
							{label}
						</button>
					))}
				</div>
			) : null}
			{asking ? (
				<div className={css.asking} data-rocket-thread-merge-asking="">
					<p role="alert">Its review hasn't passed. Merge anyway?</p>
					<button
						// biome-ignore lint/a11y/noAutofocus: a question just asked, with the safe answer ready
						autoFocus
						className={styles.quiet}
						disabled={merging}
						onClick={() => setAsking(false)}
						onKeyDown={(event) => {
							if (event.key === "Escape") setAsking(false);
						}}
						type="button"
					>
						Not yet
					</button>
					<button
						className={styles.primary}
						data-rocket-thread-merge-anyway=""
						disabled={action.pending}
						onClick={() => void merge()}
						type="button"
					>
						{merging ? "Merging…" : "Merge anyway"}
					</button>
				</div>
			) : null}
			<Refused className={css.refused} text={action.error} />
			{tab === "diff" ? (
				<div className={styles.body}>
					<ThreadDiff thread={thread} />
				</div>
			) : tab === "proof" ? (
				<div className={styles.body}>
					<ThreadProofs thread={thread} />
				</div>
			) : tab === "reviewer" ? (
				<div className={css.reviewer} data-rocket-thread-reviewer-chat="">
					<Conversation
						area={area}
						closed="This review's chat is private to whoever started the thread. Its verdict is under Proof."
						key={reviewer}
						onCloseSide={onCloseSide}
						onOpenSide={onOpenSide}
						session={reviewer as SessionId}
					/>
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
