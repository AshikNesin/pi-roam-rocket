// One thread open in the side pane: what it is and how it goes, its conversation (its own composer is where to reply),
// what it changed, what stands behind that, its reviewer's conversation, and merging its pull request.

import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { threadLine } from "../../domain/project.ts";
import { nameOf } from "../../domain/readable.ts";
import { costText, tokensText } from "../../domain/stats.ts";
import { plain } from "../../domain/words.ts";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import { type ShownPull, usePull } from "../hooks/use-pull.ts";
import { DiffView } from "../pages/diff.tsx";
import type { ThreadTab } from "../route.ts";
import { Conversation } from "./project-conversation.tsx";
import type { SideRequest } from "./project-side.tsx";
import { Refused } from "./refused.tsx";
import { ChangesCount, PullLink, STAND_LABEL, standOf, ThreadMark } from "./thread-parts.tsx";
import { ThreadProofs } from "./thread-proof.tsx";
import css from "./thread-view.module.css";
import { type Thread, useActionOn } from "./use-projects.ts";

/** The thread's changes, a file at a time. */
function ThreadDiff({ thread }: { readonly thread: Thread }) {
	const { held, diff, pr, status, updatedAt } = thread;
	const [none, setNone] = useState(false);
	// Asked again when its pull request, its standing or its work may have moved on.
	const asked = useMemo(() => `${pr}:${status}:${updatedAt}`, [pr, status, updatedAt]);
	const read = useMemo(
		() =>
			diff === undefined
				? undefined
				: async (...args: Parameters<typeof diff>) => {
						const files = await diff(...args);
						setNone(files.length === 0);
						return files;
					},
		[diff],
	);
	const unseen = none && pr === "";
	const viewKey = useMemo(() => `${thread.id}:${asked}`, [thread.id, asked]);
	return (
		<>
			{unseen ? <p className={styles.empty}>These changes are too large to show here.</p> : null}
			<div className={css.diff} hidden={unseen}>
				<DiffView asked={asked} diff={read} held={held} viewKey={viewKey} />
			</div>
		</>
	);
}

/** Its pull request as GitHub has it; once it is merged there is nothing left to ask. */
function useThreadPull(thread: Thread): ShownPull | undefined {
	const { held, pull, pr, status, stage, round, merged } = thread;
	// The review it is in counts, not the round: a new one asks again.
	const asked = useMemo(() => `${status}:${stage}:${round}`, [status, stage, round]);
	return usePull({ held, pr: merged ? "" : pr, asked, pull });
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
	readonly shown: ThreadTab | undefined;
	readonly show: (tab: ThreadTab | undefined) => void;
	readonly back: () => void;
	readonly area: string;
	readonly onOpenSide: (request: SideRequest) => void;
	readonly onCloseSide: () => void;
}) {
	const action = useActionOn(thread.held);
	const { edit, status, changes, pr, tokens, micros, proof, reviewer, merged, workflow } = thread;
	const [asking, setAsking] = useState(false);
	const pull = useThreadPull(thread);
	const stand = standOf(thread);
	const tabs = (
		[
			["chat", "Chat", true],
			["diff", "Diff", changes.files > 0 || pr !== ""],
			["proof", "Verification", proof.length > 0],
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
		await action.run((ctx) => edit.merge({}, ctx));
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
					<Button
						className={`${styles.quiet} ${styles.danger} ${css.act}`}
						data-rocket-thread-stop=""
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => edit.stop({}, ctx))}
						pending={action.pending}
						semantic="negative"
					>
						Stop
					</Button>
				) : status !== "resolved" ? (
					<Button
						className={`${styles.quiet} ${css.act}`}
						data-rocket-thread-resolve=""
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => edit.resolve({}, ctx))}
						pending={action.pending}
						title="Nothing more is wanted of it. Writing to it picks it up again."
					>
						Put away
					</Button>
				) : null}
				{mayMerge ? (
					<Button
						aria-expanded={unreviewed ? asking : undefined}
						className={`${styles.primary} ${css.act}`}
						data-rocket-thread-merge=""
						disabled={asking}
						hierarchy="primary"
						onClick={() => (unreviewed ? setAsking(true) : void merge())}
						pending={action.pending}
						title="Merges its pull request and puts the thread away"
					>
						Merge
					</Button>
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
				<div className={css.tabs}>
					<SegmentedControl.Root<"chat" | ThreadTab>
						aria-label="Thread view"
						className={styles.segmented}
						density="compact"
						onValueChange={([next]) => {
							if (next !== undefined) show(next === "chat" ? undefined : next);
						}}
						value={[tab]}
					>
						{tabs.map(([one, label]) => (
							<SegmentedControl.Item
								data-rocket-thread-tab={one}
								key={one}
								value={one}
								{...{ [`data-rocket-thread-${one}`]: "" }}
							>
								{label}
							</SegmentedControl.Item>
						))}
					</SegmentedControl.Root>
				</div>
			) : null}
			{asking ? (
				<div className={css.asking} data-rocket-thread-merge-asking="">
					<p role="alert">Its review hasn't passed. Merge anyway?</p>
					<Button
						autoFocus
						className={styles.quiet}
						disabled={action.pending}
						hierarchy="secondary"
						onClick={() => setAsking(false)}
						onKeyDown={(event) => {
							if (event.key === "Escape") setAsking(false);
						}}
					>
						Not yet
					</Button>
					<Button
						className={styles.primary}
						data-rocket-thread-merge-anyway=""
						hierarchy="primary"
						onClick={() => void merge()}
						pending={action.pending}
					>
						Merge anyway
					</Button>
				</div>
			) : null}
			<Refused className={css.refused} text={action.error} />
			{tab === "diff" ? (
				<div className={`${styles.body} ${css.diffBody}`}>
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
						closed="This review's chat is private to whoever started the thread. Its verdict is under Verification."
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
			) : status === "needs" ? (
				<p className={styles.empty} data-selectable="">
					{thread.report}
				</p>
			) : (
				<LoadingStatus className={styles.empty} label="Starting the thread…" />
			)}
		</div>
	);
}
