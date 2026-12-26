// The small parts a thread is drawn from wherever it shows (its chip, its row, its own view): the mark of where it
// stands, what it changed, its pull request.

import { changesText } from "../../domain/project.ts";
import { pullOf } from "../../domain/task-view.ts";
import type { Changes, ThreadStatus } from "../../project-contract.ts";
import css from "./thread-parts.module.css";

export const STATUS_LABEL: Readonly<Record<ThreadStatus, string>> = {
	working: "Working",
	needs: "Needs you",
	done: "Done",
	stopped: "Stopped",
	resolved: "Put away",
};

/** A thread's state as a 16px mark: a turning ring, an amber dot, a green check, and quieter ones for the rest. */
export function ThreadMark({ status }: { readonly status: ThreadStatus }) {
	return (
		<span
			aria-label={STATUS_LABEL[status]}
			className={css.mark}
			data-status={status}
			role="img"
			title={STATUS_LABEL[status]}
		>
			<svg aria-hidden="true" viewBox="0 0 16 16">
				{status === "working" ? (
					<>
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

/** A thread's pull request by its number, linking to it; nothing when `pr` is none. */
export function PullLink({ pr }: { readonly pr: string }) {
	const number = pullOf(pr);
	if (number === undefined) return null;
	return (
		<a
			className={css.pull}
			data-rocket-thread-pr={number}
			href={pr}
			rel="noreferrer"
			target="_blank"
			title={`Open pull request #${number}`}
		>
			<svg aria-hidden="true" viewBox="0 0 16 16">
				<g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4">
					<circle cx="4.5" cy="3.75" r="1.7" />
					<circle cx="4.5" cy="12.25" r="1.7" />
					<circle cx="11.5" cy="12.25" r="1.7" />
					<path d="M4.5 5.45v5.1M11.5 10.55v-4.3a2.5 2.5 0 0 0-2.5-2.5H7.6M9.1 2.25l-1.7 1.5 1.7 1.5" />
				</g>
			</svg>
			#{number}
		</a>
	);
}
