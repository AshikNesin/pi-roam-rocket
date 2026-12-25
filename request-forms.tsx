// Rocket's request forms, registered once with Pi Roam (`requestForm`) so Pi Roam's own Inbox and Rocket's Inbox draw
// the exact same UI for every task waiting on a person.

import type { RequestId, RequestType, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ArrowUpwardIcon, type RequestFormProps, useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useState } from "react";
import {
	type MergeRequest,
	type QuestionRequest,
	REVIEW_ROUNDS,
	RocketApp,
	type StoppedRequest,
	type TaskId,
	TaskKind,
} from "./contract.ts";
import { GrowingTextarea } from "./growing-textarea.tsx";
import styles from "./request-forms.module.css";
import { Said } from "./said.tsx";

type RequestPropsOf<T> = T extends RequestType<infer I, infer A> ? RequestFormProps<I, A> : never;

type MergeProps = RequestPropsOf<typeof MergeRequest>;
type QuestionProps = RequestPropsOf<typeof QuestionRequest>;
type StoppedProps = RequestPropsOf<typeof StoppedRequest>;

/**
 * Optional in-app navigation callback provided by Rocket's own Inbox so "Open task" switches views directly without a
 * full reload; outside Rocket (in Pi Roam's own Inbox), it links to Rocket's task URL.
 */
export const OpenTaskContext = createContext<((task: string) => void) | undefined>(undefined);

const TASK_CHECK = ["status", "waiting", "request", "quick"] as const;

/**
 * Checks the live task to see if an open request has already been dealt with elsewhere (e.g. HTTP API, MCP, a merge on
 * GitHub, or task removal). Returns an honest message when stale, or `undefined` when still active.
 */
function useStaleReason(
	workspace: WorkspaceId,
	task: string,
	request: RequestId,
	status: RequestFormProps<unknown, unknown>["status"],
): string | undefined {
	const hold = useHeld(
		TaskKind.contract,
		status === "open" ? { workspace, thing: task as TaskId } : undefined,
		TASK_CHECK as never,
	);
	if (status !== "open") return undefined;
	if (hold.kind === "unavailable") return "This task was removed.";
	if (hold.kind !== "ready") return undefined;
	const {
		request: current,
		status: taskStatus,
		waiting,
		quick,
	} = hold.held.data as {
		readonly status: string;
		readonly waiting: boolean;
		readonly request: string;
		readonly quick: boolean;
	};
	if (current === request) return undefined;
	if (taskStatus === "merged") return quick ? "Already closed." : "Already merged.";
	if (taskStatus === "stopped") return "This task was stopped.";
	if ((taskStatus === "working" || taskStatus === "reviewing") && !waiting)
		return "Already handled — the agent is working.";
	return "Already dealt with.";
}

function TaskLink({ task, pr, prNumber }: { readonly task: string; readonly pr?: string; readonly prNumber?: number }) {
	const openInApp = useContext(OpenTaskContext);
	const href = `/t/${encodeURIComponent(task)}?app=${encodeURIComponent(RocketApp)}`;
	return (
		<>
			{openInApp !== undefined ? (
				<button className={styles.link} data-rocket-request-task="" onClick={() => openInApp(task)} type="button">
					Open task
				</button>
			) : (
				<a className={styles.link} data-rocket-request-task="" href={href}>
					Open task
				</a>
			)}
			{pr !== undefined && pr !== "" ? (
				<a className={styles.link} href={pr} rel="noreferrer" target="_blank">
					{prNumber && prNumber > 0 ? `PR #${prNumber} ↗` : "Pull request ↗"}
				</a>
			) : null}
		</>
	);
}

export function MergeRequestForm({
	request,
	workspace,
	input,
	compact,
	openSheet,
	status,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
}: MergeProps) {
	const inRocket = useContext(OpenTaskContext) !== undefined;
	const stale = useStaleReason(workspace, input.task, request, status);
	const [askingChanges, setAskingChanges] = useState(false);
	const [changes, setChanges] = useState("");
	const actionable = status === "open" && canAnswer && stale === undefined;

	if (compact) {
		return (
			<div className={styles.actions}>
				<button className={styles.primary} disabled={!actionable || pending} onClick={openSheet} type="button">
					Review &amp; merge…
				</button>
			</div>
		);
	}

	const sendChanges = async () => {
		const text = changes.trim();
		if (text === "" || pending) return;
		await answer({ action: "changes", text });
	};

	const checksTotal = input.checksPassed + input.checksFailing;

	return (
		<div className={styles.box} data-rocket-request-form="merge">
			{!inRocket && input.repository !== "" ? (
				<div className={styles.meta}>
					<span>{input.repository}</span>
					{input.prNumber > 0 ? <span>· PR #{input.prNumber}</span> : null}
					{input.round > 1 ? <span>· round {input.round}</span> : null}
				</div>
			) : null}

			<p className={input.passed ? styles.verdict : `${styles.verdict} ${styles.verdictWarn}`}>
				{input.passed
					? "Verdict: reviewed and passed."
					: `Verdict: reviewer still objects after ${REVIEW_ROUNDS} rounds.`}
			</p>

			{input.note.trim() !== "" ? <Said text={input.note} /> : null}

			{input.checked.length > 0 ? (
				<ul className={styles.checked}>
					{input.checked.map((item, at) => (
						<li className={styles.checkItem} key={`${item.what}-${at}`}>
							<span className={styles.checkWhat}>{item.what}</span>
							{item.how !== "" ? <span className={styles.checkHow}>{item.how}</span> : null}
							{item.saw !== "" ? <span className={styles.checkSaw}>{item.saw}</span> : null}
						</li>
					))}
				</ul>
			) : null}

			{input.untested !== "" ? <p className={styles.muted}>Not checked: {input.untested}</p> : null}

			{checksTotal > 0 ? (
				<p className={styles.muted}>
					Checks: {input.checksPassed} passed{input.checksFailing > 0 ? `, ${input.checksFailing} failing` : ""}
				</p>
			) : null}

			{stale !== undefined ? (
				<p className={styles.stale} data-rocket-request-stale="">
					{stale}
				</p>
			) : null}

			{status !== "open" && mine !== undefined && mine !== null ? (
				<p className={styles.mine}>
					{mine.action === "merge" ? "You merged this pull request." : `You asked for changes: ${mine.text}`}
				</p>
			) : null}

			{actionable ? (
				askingChanges ? (
					<div className={styles.changesForm}>
						<GrowingTextarea
							aria-label="What should change"
							className={styles.textarea}
							data-rocket-changes-input=""
							onChange={(event) => setChanges(event.currentTarget.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
									event.preventDefault();
									void sendChanges();
								}
							}}
							placeholder="Say what must change before merging…"
							rows={3}
							value={changes}
						/>
						<div className={styles.actions}>
							<button
								className={styles.primary}
								data-rocket-changes-send=""
								disabled={changes.trim() === "" || pending}
								onClick={() => void sendChanges()}
								type="button"
							>
								{pending ? "Sending…" : "Send changes"}
							</button>
							<button
								className={styles.secondary}
								disabled={pending}
								onClick={() => setAskingChanges(false)}
								type="button"
							>
								Cancel
							</button>
							<TaskLink pr={input.pr} prNumber={input.prNumber} task={input.task} />
						</div>
					</div>
				) : (
					<div className={styles.actions}>
						<button
							className={styles.primary}
							data-rocket-request-merge=""
							disabled={pending}
							onClick={() => void answer({ action: "merge" })}
							type="button"
						>
							{pending ? "Merging…" : "Merge"}
						</button>
						<button
							className={styles.secondary}
							data-rocket-request-changes=""
							disabled={pending}
							onClick={() => setAskingChanges(true)}
							type="button"
						>
							Request changes
						</button>
						<TaskLink pr={input.pr} prNumber={input.prNumber} task={input.task} />
					</div>
				)
			) : (
				<div className={styles.actions}>
					<TaskLink pr={input.pr} prNumber={input.prNumber} task={input.task} />
				</div>
			)}

			{failed ? <p className={styles.error}>Could not submit your answer. Try again.</p> : null}
		</div>
	);
}

export function QuestionRequestForm({
	request,
	workspace,
	input,
	compact,
	openSheet,
	status,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
}: QuestionProps) {
	const inRocket = useContext(OpenTaskContext) !== undefined;
	const stale = useStaleReason(workspace, input.task, request, status);
	const [text, setText] = useState("");
	const actionable = status === "open" && canAnswer && stale === undefined;

	if (compact) {
		return (
			<div className={styles.actions}>
				<button className={styles.primary} disabled={!actionable || pending} onClick={openSheet} type="button">
					Reply…
				</button>
			</div>
		);
	}

	const send = async () => {
		const trimmed = text.trim();
		if (trimmed === "" || pending) return;
		await answer({ action: "reply", text: trimmed });
		setText("");
	};

	return (
		<div className={styles.box} data-rocket-request-form="question">
			{!inRocket && input.repository !== "" ? (
				<div className={styles.meta}>
					<span>{input.repository}</span>
					{input.quick ? <span>· Quick</span> : null}
				</div>
			) : null}

			{input.said.trim() !== "" ? <Said text={input.said} /> : null}

			{stale !== undefined ? (
				<p className={styles.stale} data-rocket-request-stale="">
					{stale}
				</p>
			) : null}

			{status !== "open" && mine !== undefined && mine !== null ? (
				<p className={styles.mine}>
					{mine.action === "reply"
						? `You replied: ${mine.text}`
						: mine.action === "done"
							? "You closed this task as done."
							: "You stopped this task."}
				</p>
			) : null}

			{actionable ? (
				<>
					<div className={styles.replyRow}>
						<GrowingTextarea
							aria-label="Your answer"
							className={styles.textarea}
							data-rocket-reply=""
							onChange={(event) => setText(event.currentTarget.value)}
							onKeyDown={(event) => {
								if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
								event.preventDefault();
								void send();
							}}
							placeholder="Answer, and it carries on…"
							rows={1}
							value={text}
						/>
						<button
							aria-label="Send"
							className={styles.send}
							data-rocket-reply-send=""
							disabled={text.trim() === "" || pending}
							onClick={() => void send()}
							type="button"
						>
							<ArrowUpwardIcon />
						</button>
					</div>
					<div className={styles.actions}>
						{input.quick ? (
							<button
								className={styles.primary}
								data-rocket-request-done=""
								disabled={pending}
								onClick={() => void answer({ action: "done" })}
								type="button"
							>
								Done
							</button>
						) : null}
						<button
							className={`${styles.secondary} ${styles.danger}`}
							data-rocket-request-stop=""
							disabled={pending}
							onClick={() => void answer({ action: "stop" })}
							type="button"
						>
							Stop
						</button>
						<TaskLink task={input.task} />
					</div>
				</>
			) : (
				<div className={styles.actions}>
					<TaskLink task={input.task} />
				</div>
			)}

			{failed ? <p className={styles.error}>Could not submit your answer. Try again.</p> : null}
		</div>
	);
}

export function StoppedRequestForm({
	request,
	workspace,
	input,
	compact,
	openSheet,
	status,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
}: StoppedProps) {
	const inRocket = useContext(OpenTaskContext) !== undefined;
	const stale = useStaleReason(workspace, input.task, request, status);
	const [text, setText] = useState("");
	const actionable = status === "open" && canAnswer && stale === undefined;

	if (compact) {
		return (
			<div className={styles.actions}>
				<button className={styles.primary} disabled={!actionable || pending} onClick={openSheet} type="button">
					Open…
				</button>
			</div>
		);
	}

	const send = async () => {
		const trimmed = text.trim();
		if (trimmed === "" || pending) return;
		await answer({ action: "reply", text: trimmed });
		setText("");
	};

	return (
		<div className={styles.box} data-rocket-request-form="stopped">
			{!inRocket && input.repository !== "" ? (
				<div className={styles.meta}>
					<span>{input.repository}</span>
					{input.quick ? <span>· Quick</span> : null}
				</div>
			) : null}

			{input.note.trim() !== "" ? (
				<Said text={input.note} />
			) : (
				<p className={styles.muted}>Stopped. Write to the builder below to pick it up again.</p>
			)}

			{stale !== undefined ? (
				<p className={styles.stale} data-rocket-request-stale="">
					{stale}
				</p>
			) : null}

			{status !== "open" && mine !== undefined && mine !== null ? (
				<p className={styles.mine}>
					{mine.action === "reply" ? `You replied: ${mine.text}` : "You closed this task as done."}
				</p>
			) : null}

			{actionable ? (
				<>
					{input.hasSession ? (
						<div className={styles.replyRow}>
							<GrowingTextarea
								aria-label="Reply to resume"
								className={styles.textarea}
								data-rocket-reply=""
								onChange={(event) => setText(event.currentTarget.value)}
								onKeyDown={(event) => {
									if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
									event.preventDefault();
									void send();
								}}
								placeholder="Reply to pick it up again…"
								rows={1}
								value={text}
							/>
							<button
								aria-label="Send"
								className={styles.send}
								data-rocket-reply-send=""
								disabled={text.trim() === "" || pending}
								onClick={() => void send()}
								type="button"
							>
								<ArrowUpwardIcon />
							</button>
						</div>
					) : null}
					<div className={styles.actions}>
						{input.quick ? (
							<button
								className={styles.primary}
								data-rocket-request-done=""
								disabled={pending}
								onClick={() => void answer({ action: "done" })}
								type="button"
							>
								Done
							</button>
						) : null}
						<TaskLink task={input.task} />
					</div>
				</>
			) : (
				<div className={styles.actions}>
					<TaskLink task={input.task} />
				</div>
			)}

			{failed ? <p className={styles.error}>Could not submit your answer. Try again.</p> : null}
		</div>
	);
}
