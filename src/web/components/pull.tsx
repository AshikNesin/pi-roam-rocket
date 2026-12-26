// Pull request UI badges: compact chip (`#7 Waiting for review`) on the open task and small status icon in the sidebar.

import {
	CallSplitIcon,
	CheckIcon,
	CloseIcon,
	EditIcon,
	ErrorIcon,
	HistoryIcon,
	TaskAltIcon,
	useMessages,
	VisibilityIcon,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";
import type { PullStatus } from "../../contract.ts";
import { pullOf } from "../../domain/task-view.ts";
import { messages } from "../../messages.ts";
import styles from "../app.module.css";
import { type ShownPull, usePull } from "../hooks/use-pull.ts";
import type { Task } from "../types.ts";

const ICONS: Readonly<Record<PullStatus, ComponentType>> = {
	merged: TaskAltIcon,
	closed: CloseIcon,
	failing: ErrorIcon,
	conflicts: WarningIcon,
	changes: EditIcon,
	running: HistoryIcon,
	draft: EditIcon,
	review: VisibilityIcon,
	approved: CheckIcon,
	open: CallSplitIcon,
};

const LABEL_KEY = {
	merged: "pullMerged",
	closed: "pullClosed",
	failing: "pullFailing",
	conflicts: "pullConflicts",
	changes: "pullChanges",
	running: "pullRunning",
	draft: "pullDraft",
	review: "pullReview",
	approved: "pullApproved",
	open: "pullOpen",
} as const;

function detailOf(pull: ShownPull, t: (key: string, ...args: never[]) => string): string {
	return [
		pull.title,
		pull.failing > 0 ? t("pullChecksFailing", pull.failing as never) : "",
		pull.running > 0 ? t("pullChecksRunning", pull.running as never) : "",
		pull.passed > 0 ? t("pullChecksPassed", pull.passed as never) : "",
	]
		.filter(Boolean)
		.join(" · ");
}

function StatusIcon({ status }: { readonly status: PullStatus }) {
	const Icon = ICONS[status];
	return (
		<span aria-hidden="true" className={styles.pullIcon}>
			<Icon />
		</span>
	);
}

/** `#123 Waiting for review`: links to GitHub with title and check counts in the tooltip. */
export function PullChip({ task }: { readonly task: Task }) {
	const { t } = useMessages(messages);
	const pull = usePull(task);
	const number = pull?.number ?? Number(pullOf(task.pr) ?? 0);
	if (task.pr === "" || number < 1) return null;
	const status = pull === undefined ? "" : t(LABEL_KEY[pull.status]);
	const href = pull?.url ?? task.pr;
	return (
		<a
			aria-label={t("pullName", number, status)}
			className={styles.pullChip}
			data-rocket-pull={pull?.status ?? ""}
			href={href}
			rel="noreferrer"
			target="_blank"
			title={pull === undefined ? t("pullName", number, "") : detailOf(pull, t as never)}
		>
			{pull !== undefined ? <StatusIcon status={pull.status} /> : <CallSplitIcon />}
			<span>#{number}</span>
			{status !== "" ? <span className={styles.pullWord}>{status}</span> : null}
		</a>
	);
}

/** Small pull request icon coloured by status for sidebar rows, with an accessible status label. */
export function PullBadge({ task }: { readonly task: Task }) {
	const { t } = useMessages(messages);
	const pull = usePull(task);
	const number = pull?.number ?? Number(pullOf(task.pr) ?? 0);
	if (task.pr === "" || number < 1) return null;
	const status = pull === undefined ? "" : t(LABEL_KEY[pull.status]);
	return (
		<span
			aria-label={t("pullBadge", number, status)}
			className={styles.pullBadge}
			data-rocket-pull-badge={pull?.status ?? ""}
			data-status={pull?.status ?? ""}
			role="img"
			title={pull === undefined ? t("pullBadge", number, "") : detailOf(pull, t as never)}
		>
			{pull !== undefined ? <StatusIcon status={pull.status} /> : <CallSplitIcon />}
		</span>
	);
}
