// The small parts a thread is drawn from wherever it shows (its chip, its row, its own view): the mark of where it
// stands, what it changed, its pull request.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { PullStatus } from "../../contract.ts";
import { changesText } from "../../domain/project.ts";
import { pullOf } from "../../domain/task-view.ts";
import { messages } from "../../messages.ts";
import type { Changes, ThreadHow, ThreadStatus } from "../../project-contract.ts";
import css from "./thread-parts.module.css";

/** Where a thread stands as it is shown: its status, told apart where its pull request is in review, or merged. */
export type ThreadStand = ThreadStatus | "reviewing" | "merged";

export const standOf = ({
	status,
	stage,
	merged,
}: { readonly status: ThreadStatus } & Partial<Pick<ThreadHow, "stage" | "merged">>): ThreadStand =>
	status === "working" && stage === "reviewing"
		? "reviewing"
		: status === "resolved" && merged === true
			? "merged"
			: status;

export const STAND_LABEL: Readonly<Record<ThreadStand, string>> = {
	working: "Working",
	reviewing: "In review",
	merged: "Merged",
	needs: "Needs you",
	done: "Done",
	stopped: "Stopped",
	resolved: "Put away",
};

/** Two branches made one, in a 16px box. */
export const MergedPath = () => (
	<g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4">
		<circle cx="4.75" cy="3.75" r="1.7" />
		<circle cx="4.75" cy="12.25" r="1.7" />
		<circle cx="11.5" cy="8.75" r="1.7" />
		<path d="M4.75 5.45v5.1M4.75 5.6c.2 2 2 3.15 5 3.15" />
	</g>
);

/** A thread's state as a 16px mark: a turning ring, an amber dot, a green check, and quieter ones for the rest. */
export function ThreadMark({ stand: status }: { readonly stand: ThreadStand }) {
	return (
		<span
			aria-label={STAND_LABEL[status]}
			className={css.mark}
			data-status={status}
			role="img"
			title={STAND_LABEL[status]}
		>
			<svg aria-hidden="true" viewBox="0 0 16 16">
				{status === "merged" ? (
					<MergedPath />
				) : status === "working" || status === "reviewing" ? (
					<>
						{status === "reviewing" ? <circle cx="8" cy="8" r="1.9" /> : null}
						<circle
							cx="8"
							cy="8"
							fill="none"
							r="6"
							stroke="currentColor"
							strokeOpacity="0.22"
							strokeWidth="1.5"
						/>
						<path
							d="M8 2a6 6 0 0 1 6 6"
							fill="none"
							stroke="currentColor"
							strokeLinecap="round"
							strokeWidth="1.5"
						/>
					</>
				) : status === "needs" ? (
					<>
						<circle
							cx="8"
							cy="8"
							fill="currentColor"
							fillOpacity="0.14"
							r="6"
							stroke="currentColor"
							strokeWidth="1.5"
						/>
						<circle cx="8" cy="8" r="2.2" />
					</>
				) : status === "done" ? (
					<>
						<circle
							cx="8"
							cy="8"
							fill="currentColor"
							fillOpacity="0.12"
							r="6"
							stroke="currentColor"
							strokeWidth="1.5"
						/>
						<Check />
					</>
				) : status === "stopped" ? (
					<>
						<circle cx="8" cy="8" fill="none" r="6" stroke="currentColor" strokeWidth="1.5" />
						<rect height="4" rx="0.8" width="4" x="6" y="6" />
					</>
				) : (
					<>
						<circle cx="8" cy="8" fill="none" r="6" stroke="currentColor" strokeWidth="1.3" />
						<Check />
					</>
				)}
			</svg>
		</span>
	);
}

const Check = () => (
	<path
		d="M5.4 8.2 7.2 10l3.4-3.8"
		fill="none"
		stroke="currentColor"
		strokeLinecap="round"
		strokeLinejoin="round"
		strokeWidth="1.5"
	/>
);

/** "3 files +20 −4", the counts in green and red; nothing when nothing changed. */
export function ChangesCount({ changes }: { readonly changes: Changes }) {
	if (changes.files === 0) return null;
	return (
		<span className={css.changes} data-rocket-changes={changes.files} title={changesText(changes)}>
			<span>{`${changes.files} ${changes.files === 1 ? "file" : "files"}`}</span>
			<span className={css.added}>+{changes.added}</span>
			<span className={css.removed}>−{changes.removed}</span>
		</span>
	);
}

const PULL_LABEL = {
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
} as const satisfies Readonly<Record<PullStatus, string>>;

/** A thread's pull request by its number, linking to it, with `status` in its colour where it is known; nothing when
 * `pr` is none. */
export function PullLink({
	pr,
	status,
	about,
	bare = false,
}: {
	readonly pr: string;
	readonly status?: PullStatus | undefined;
	/** More of it, for the tooltip: its title, its checks. */
	readonly about?: string | undefined;
	/** The colour alone, where the words stand beside it already. */
	readonly bare?: boolean;
}) {
	const { t } = useMessages(messages);
	const number = pullOf(pr);
	if (number === undefined) return null;
	const word = status === undefined ? "" : t(PULL_LABEL[status]);
	return (
		<a
			aria-label={t("pullName", Number(number), word)}
			className={css.pull}
			data-rocket-pull-status={status}
			data-rocket-thread-pr={number}
			href={pr}
			rel="noreferrer"
			target="_blank"
			title={about ?? `Open pull request #${number}`}
		>
			<svg aria-hidden="true" viewBox="0 0 16 16">
				{status === "merged" ? (
					<MergedPath />
				) : (
					<g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4">
						<circle cx="4.5" cy="3.75" r="1.7" />
						<circle cx="4.5" cy="12.25" r="1.7" />
						<circle cx="11.5" cy="12.25" r="1.7" />
						<path d="M4.5 5.45v5.1M11.5 10.55v-4.3a2.5 2.5 0 0 0-2.5-2.5H7.6M9.1 2.25l-1.7 1.5 1.7 1.5" />
					</g>
				)}
			</svg>
			#{number}
			{word === "" || bare ? null : <span>{word}</span>}
		</a>
	);
}
