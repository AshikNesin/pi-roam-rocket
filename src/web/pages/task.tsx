// Open task page: header with PR chip, usage, tabs (Chat, Reviewer when active, Diff, Proof), inline Request changes
// on ready tasks, inline Reply on both waiting and stopped tasks, and Merge / Done / Stop actions.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ArrowUpwardIcon, ErrorLine, useComponent } from "@earendil-works/pi-roam/v1/web";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useState } from "react";
import { costText, tokensText } from "../../domain/stats.ts";
import { isMoving, labelOf, standOf, titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { Doing } from "../components/doing.tsx";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { PullChip } from "../components/pull.tsx";
import { Said } from "../components/said.tsx";
import { useTaskActions } from "../hooks/use-task-actions.ts";
import type { TaskTab } from "../route.ts";
import { canCloseQuick, type Task } from "../types.ts";
import { DiffView } from "./diff.tsx";
import { ProofPage } from "./proof.tsx";

function ReplyBox({
	task,
	placeholder = "Answer, and it carries on…",
}: {
	readonly task: Task;
	readonly placeholder?: string;
}) {
	const actions = useTaskActions(task);
	const [text, setText] = useState("");
	const send = async () => {
		if (text.trim() === "" || actions.pending) return;
		const sent = await actions.reply(text.trim());
		if (sent.kind === "done") setText("");
	};

	return (
		<div className={styles.reply}>
			<GrowingTextarea
				aria-label="Your answer"
				data-rocket-reply=""
				onChange={(event) => setText(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
					event.preventDefault();
					void send();
				}}
				placeholder={placeholder}
				rows={1}
				value={text}
			/>
			<button
				aria-label="Send"
				className={styles.send}
				disabled={text.trim() === "" || actions.pending}
				onClick={() => void send()}
				type="button"
			>
				<ArrowUpwardIcon />
			</button>
			<ErrorLine text={actions.error} />
		</div>
	);
}

export function TaskPage({
	task,
	tab,
	go,
}: {
	readonly task: Task;
	readonly tab: TaskTab | undefined;
	readonly go: (tab: TaskTab | undefined) => void;
}) {
	const actions = useTaskActions(task);
	const Frame = useComponent(SessionFrame);
	const [askingChanges, setAskingChanges] = useState(false);
	const [changesText, setChangesText] = useState("");

	const stand = standOf(task);
	const busy = task.status === "working" || task.status === "reviewing";
	const canEdit = task.can.edit !== undefined;
	const showReviewerTab = task.reviewer !== "";
	const effectiveTab = tab === "reviewer" && !showReviewerTab ? undefined : tab;

	const sendChanges = async () => {
		const trimmed = changesText.trim();
		if (trimmed === "" || actions.pending) return;
		const sent = await actions.requestChanges(trimmed);
		if (sent.kind === "done") {
			setChangesText("");
			setAskingChanges(false);
		}
	};

	return (
		<div
			className={styles.task}
			data-rocket-open={task.status}
			data-rocket-reviewer={task.reviewer}
			data-rocket-session={task.session}
		>
			<header className={styles.head}>
				<div className={styles.meta}>
					<h1 className={styles.title} title={task.goal}>
						{titleOf(task.goal)}
					</h1>
					<span className={`${styles.dot} ${styles[stand]}`} />
					<span data-rocket-status="">
						{labelOf(task)}
						{task.status === "working" && task.round > 0 ? ` · fixing review round ${task.round}` : ""}
					</span>
					<Avatar repository={task.repository} />
					<span className={styles.repoName}>{task.repository}</span>
					<PullChip task={task} />
					{task.tokens > 0 ? (
						<span
							className={styles.spent}
							data-rocket-spent={task.tokens}
							title="Tokens and cost of this task's sessions"
						>
							{tokensText(task.tokens)} tokens{task.micros > 0 ? ` · ${costText(task.micros)}` : ""}
						</span>
					) : null}
				</div>
				<div className={styles.tabs}>
					<button aria-pressed={effectiveTab === undefined} onClick={() => go(undefined)} type="button">
						Chat
					</button>
					{showReviewerTab ? (
						<button
							aria-pressed={effectiveTab === "reviewer"}
							data-rocket-reviewer-tab=""
							onClick={() => go("reviewer")}
							title="Watch the reviewer's live session"
							type="button"
						>
							Reviewer
						</button>
					) : null}
					<button
						aria-pressed={effectiveTab === "diff"}
						data-rocket-diff-tab=""
						disabled={task.pr === ""}
						onClick={() => go("diff")}
						type="button"
					>
						Diff
					</button>
					{task.quick ? null : (
						<button
							aria-pressed={effectiveTab === "proof"}
							data-rocket-proof-tab=""
							onClick={() => go("proof")}
							title="What shows that this was done right"
							type="button"
						>
							Proof
						</button>
					)}
				</div>
				{busy && canEdit ? (
					<button
						className={`${styles.quiet} ${styles.danger}`}
						data-rocket-stop=""
						disabled={actions.pending}
						onClick={() => void actions.stop()}
						type="button"
					>
						Stop
					</button>
				) : null}
				{task.status === "ready" && canEdit ? (
					<>
						<button
							className={styles.quiet}
							data-rocket-task-changes=""
							disabled={actions.pending}
							onClick={() => setAskingChanges((open) => !open)}
							type="button"
						>
							{askingChanges ? "Cancel" : "Request changes"}
						</button>
						<button
							className={styles.primary}
							data-rocket-merge=""
							disabled={actions.pending}
							onClick={() => void actions.merge()}
							type="button"
						>
							{actions.pending ? "Merging…" : "Merge"}
						</button>
					</>
				) : null}
				{task.quick && task.status !== "merged" && canEdit ? (
					<button
						className={canCloseQuick(task) ? styles.primary : styles.quiet}
						data-rocket-done=""
						disabled={actions.pending}
						onClick={() => void actions.merge()}
						title="Close this quick task"
						type="button"
					>
						Done
					</button>
				) : null}
			</header>

			{isMoving(task) && task.doing !== "" ? (
				<p className={styles.now}>
					<Doing task={task} />
				</p>
			) : null}

			{askingChanges && task.status === "ready" && canEdit ? (
				<div className={styles.note} data-rocket-task-changes-box="">
					<div className={styles.reply}>
						<GrowingTextarea
							aria-label="What should change before merging"
							data-rocket-task-changes-input=""
							onChange={(event) => setChangesText(event.currentTarget.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
									event.preventDefault();
									void sendChanges();
								} else if (event.key === "Escape") {
									event.preventDefault();
									setAskingChanges(false);
								}
							}}
							placeholder="Say what must change before merging…"
							rows={1}
							value={changesText}
						/>
						<button
							aria-label="Send changes"
							className={styles.send}
							data-rocket-task-changes-send=""
							disabled={changesText.trim() === "" || actions.pending}
							onClick={() => void sendChanges()}
							type="button"
						>
							<ArrowUpwardIcon />
						</button>
					</div>
				</div>
			) : null}

			{stand === "waiting" ? (
				<div className={styles.note} data-rocket-waiting="">
					<Said text={task.said} />
					{canEdit ? <ReplyBox task={task} /> : null}
				</div>
			) : task.status === "stopped" ? (
				<div className={styles.note} data-rocket-note="">
					{task.note !== "" ? (
						<Said text={task.note} />
					) : (
						<p className={styles.stoppedHint}>Stopped. Write below to pick it up again.</p>
					)}
					{canEdit && task.session !== "" ? (
						<ReplyBox placeholder="Reply to pick it up again…" task={task} />
					) : null}
				</div>
			) : task.note !== "" ? (
				<div className={styles.note} data-rocket-note="">
					<Said text={task.note} />
				</div>
			) : null}

			<ErrorLine text={actions.error} />

			<div className={styles.body}>
				{effectiveTab === "diff" ? (
					<DiffView task={task} />
				) : effectiveTab === "proof" ? (
					<ProofPage task={task} />
				) : effectiveTab === "reviewer" && Frame !== undefined ? (
					<Frame key={task.reviewer} session={task.reviewer as SessionId} />
				) : task.session === "" || Frame === undefined ? (
					<p className={styles.empty}>{task.status === "stopped" ? "" : "Starting the builder…"}</p>
				) : (
					<Frame key={task.session} session={task.session as SessionId} />
				)}
			</div>
		</div>
	);
}
