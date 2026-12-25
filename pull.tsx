// The pull request on a task: a compact chip in the open thread, and a small icon on its sidebar row. Status comes
// from the task's own `pull` read; a failed read keeps what GitHub last told.

import {
	CallSplitIcon,
	CheckIcon,
	CloseIcon,
	EditIcon,
	ErrorIcon,
	HistoryIcon,
	TaskAltIcon,
	useAction,
	useMessages,
	VisibilityIcon,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import type { PullRead, PullStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { keptAfter, pauseAfter } from "./status.ts";

/** What a status read needs of a task: its pull request, and when a turn ends. */
export type PullTask = {
	readonly id: string;
	readonly pr: string;
	readonly status: string;
	readonly waiting: boolean;
	readonly said: string;
	readonly round: number;
	// biome-ignore lint/suspicious/noExplicitAny: a held thing's ticks are read loosely on the page
	readonly can: any;
};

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

const LABEL = {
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

type Shown = Extract<PullRead, { kind: "read" }>;

/** The number in a pull request's address. */
const numberOf = (pr: string) => Number(/\/pull\/(\d+)/.exec(pr)?.[1] ?? 0);

function detailOf(pull: Shown, t: (key: string, ...args: never[]) => string): string {
	return [
		pull.title,
		pull.failing > 0 ? t("pullChecksFailing", pull.failing as never) : "",
		pull.running > 0 ? t("pullChecksRunning", pull.running as never) : "",
		pull.passed > 0 ? t("pullChecksPassed", pull.passed as never) : "",
	]
		.filter(Boolean)
		.join(" · ");
}

/**
 * The task's pull request as GitHub last told it. Asks when the task is shown and when its agent's turn ends, then
 * while the page is visible; faster while checks run; stops once merged or closed. A failed read keeps the last one.
 */
export function usePull(task: PullTask): Shown | undefined {
	const { overlap } = useAction();
	const [shown, setShown] = useState<Shown | undefined>(undefined);
	const last = useRef<Shown | undefined>(undefined);
	last.current = shown;
	const read = task.can.read?.pull as ((args: Record<string, never>, ctx: unknown) => Promise<PullRead>) | undefined;
	const asked = `${task.id} ${task.pr} ${task.status} ${task.waiting} ${task.said} ${task.round}`;
	const ready = read !== undefined && task.pr !== "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` changing is what asks at once.
	useEffect(() => {
		if (!ready) {
			setShown(undefined);
			return;
		}
		let stop = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let asking = false;
		const next = async () => {
			if (stop || asking || document.visibilityState === "hidden") return;
			asking = true;
			const got = await overlap((ctx) => read!({}, ctx));
			asking = false;
			if (stop) return;
			const answer = got.kind === "done" ? (got.value as PullRead) : undefined;
			const found = answer?.kind === "read" ? answer : undefined;
			const kept = keptAfter(answer, last.current, found);
			last.current = kept;
			setShown(kept);
			const pause = pauseAfter(answer);
			if (pause !== undefined) timer = setTimeout(() => void next(), pause);
		};
		void next();
		const onShow = () => {
			if (document.visibilityState === "visible") void next();
		};
		document.addEventListener("visibilitychange", onShow);
		return () => {
			stop = true;
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", onShow);
		};
	}, [ready, asked]);
	return shown;
}

function StatusIcon({ status }: { readonly status: PullStatus }) {
	const Icon = ICONS[status];
	return (
		<span aria-hidden="true" className={styles.pullIcon}>
			<Icon />
		</span>
	);
}

/** `#123 Waiting for review`: a press opens the pull request; the tooltip has its title and checks. */
export function PullChip({ task }: { readonly task: PullTask }) {
	const { t } = useMessages(messages);
	const pull = usePull(task);
	const number = pull?.number ?? numberOf(task.pr);
	if (task.pr === "" || number < 1) return null;
	const status = pull === undefined ? "" : t(LABEL[pull.status]);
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

/** A small pull request icon coloured by status, with a label so colour is not the only signal. */
export function PullBadge({ task }: { readonly task: PullTask }) {
	const { t } = useMessages(messages);
	const pull = usePull(task);
	const number = pull?.number ?? numberOf(task.pr);
	if (task.pr === "" || number < 1) return null;
	const status = pull === undefined ? "" : t(LABEL[pull.status]);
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
