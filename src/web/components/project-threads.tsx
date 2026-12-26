// Collapsible status-grouped threads list for a project's page: flat borderless rows, 16px status icons, active
// session badges, muted live subtitles, and linked pull request tree branches.

import { useMemo, useState } from "react";
import {
	hasActiveSession,
	projectThreadGroups,
	pullOf,
	type Stand,
	standOf,
	type ThreadGroupKey,
	threadSubtitle,
	titleOf,
} from "../../domain/task-view.ts";
import styles from "../app.module.css";
import type { Go } from "../route.ts";
import type { Task } from "../types.ts";

function GroupChevron({ closed }: { readonly closed: boolean }) {
	return (
		<svg
			aria-hidden="true"
			className={closed ? `${styles.threadChevron} ${styles.threadChevronClosed}` : styles.threadChevron}
			viewBox="0 0 12 12"
		>
			<path
				d="M3 4.5 6 7.5 9 4.5"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.4"
			/>
		</svg>
	);
}

function ThreadStatusIcon({ stand }: { readonly stand: Stand }) {
	if (stand === "ready") {
		return (
			<svg aria-hidden="true" className={`${styles.threadIcon} ${styles.threadIconReady}`} viewBox="0 0 16 16">
				<circle className={styles.threadReadyRing} cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
				<circle className={styles.threadReadyDot} cx="8" cy="8" r="2.2" />
			</svg>
		);
	}
	if (stand === "working" || stand === "reviewing") {
		return (
			<svg aria-hidden="true" className={`${styles.threadIcon} ${styles.threadIconWorking}`} viewBox="0 0 16 16">
				<circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1.5" />
				<path d="M8 2a6 6 0 1 1-4.88 9.48" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
			</svg>
		);
	}
	if (stand === "merged") {
		return (
			<svg aria-hidden="true" className={`${styles.threadIcon} ${styles.threadIconResolved}`} viewBox="0 0 16 16">
				<circle className={styles.threadResolvedCircle} cx="8" cy="8" r="6.25" />
				<path
					className={styles.threadResolvedCheck}
					d="M5.25 8.15 7.05 9.95l3.7-3.85"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="1.55"
				/>
			</svg>
		);
	}
	return (
		<svg aria-hidden="true" className={`${styles.threadIcon} ${styles.threadIconIdle}`} viewBox="0 0 16 16">
			<circle
				cx="8"
				cy="8"
				r="6"
				stroke="currentColor"
				strokeDasharray="0.1 3.67"
				strokeLinecap="round"
				strokeWidth="1.65"
			/>
		</svg>
	);
}

function SessionDeviceBadge({ label }: { readonly label: string }) {
	return (
		<span className={styles.sessionBadge} data-rocket-session-badge="" title={label}>
			<svg aria-hidden="true" className={styles.sessionIcon} viewBox="0 0 16 16">
				<rect height="6.75" rx="1.35" stroke="currentColor" strokeWidth="1.25" width="9.5" x="2.25" y="3.75" />
				<path d="M1.25 12.25h11.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.25" />
				<circle className={styles.sessionDot} cx="12.25" cy="3.75" r="2.2" />
			</svg>
		</span>
	);
}

function PullRequestIcon() {
	return (
		<svg aria-hidden="true" className={styles.prIcon} viewBox="0 0 16 16">
			<circle cx="4.5" cy="3.75" r="1.7" stroke="currentColor" strokeWidth="1.4" />
			<circle cx="4.5" cy="12.25" r="1.7" stroke="currentColor" strokeWidth="1.4" />
			<circle cx="11.5" cy="12.25" r="1.7" stroke="currentColor" strokeWidth="1.4" />
			<path d="M4.5 5.45v5.1" stroke="currentColor" strokeWidth="1.4" />
			<path
				d="M11.5 10.55V6.25a2.5 2.5 0 0 0-2.5-2.5H7.6"
				stroke="currentColor"
				strokeLinecap="round"
				strokeWidth="1.4"
			/>
			<path
				d="M9.1 2.25 7.4 3.75 9.1 5.25"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.4"
			/>
		</svg>
	);
}

function ProjectThreadRow({
	task,
	open,
	resolved,
	go,
}: {
	readonly task: Task;
	readonly open: boolean;
	readonly resolved: boolean;
	readonly go: Go;
}) {
	const stand = standOf(task);
	const pull = resolved ? undefined : pullOf(task.pr);
	const subtitle = threadSubtitle(task);
	const activeSession = !resolved && hasActiveSession(task);
	const sessionLabel =
		stand === "reviewing"
			? "Active reviewer session"
			: stand === "waiting"
				? "Session waiting for your reply"
				: "Active builder session";
	const rowClass = [
		styles.threadItem,
		resolved ? styles.threadItemResolved : "",
		open ? styles.threadItemOpen : "",
		pull !== undefined ? styles.threadItemHasPr : "",
	]
		.filter(Boolean)
		.join(" ");

	return (
		<div className={rowClass} data-rocket-thread-row={stand}>
			<button
				aria-current={open ? "page" : undefined}
				className={styles.threadMain}
				data-rocket-task={task.status}
				onClick={() => go({ view: "home", task: task.id })}
				type="button"
			>
				<span className={styles.threadRail}>
					<ThreadStatusIcon stand={stand} />
				</span>
				<span className={styles.threadBody}>
					<span className={styles.threadTitleLine}>
						<span className={styles.threadTitle} title={task.goal}>
							{titleOf(task.goal)}
						</span>
						{activeSession ? <SessionDeviceBadge label={sessionLabel} /> : null}
					</span>
					{subtitle !== null ? (
						<span
							className={
								subtitle.live ? `${styles.threadSubtitle} ${styles.threadSubtitleLive}` : styles.threadSubtitle
							}
							data-rocket-doing={subtitle.live ? "" : undefined}
							title={subtitle.text}
						>
							{subtitle.text}
						</span>
					) : null}
				</span>
			</button>
			{pull !== undefined ? (
				<>
					<span aria-hidden="true" className={styles.threadBranch} />
					<div className={styles.threadPrRow}>
						<a
							className={styles.threadPrLink}
							data-rocket-thread-pr={pull}
							data-tone={stand}
							href={task.pr}
							rel="noreferrer"
							target="_blank"
							title={`Open pull request #${pull}`}
						>
							<PullRequestIcon />
							<span>#{pull}</span>
						</a>
					</div>
				</>
			) : null}
		</div>
	);
}

/** Collapsible, status-grouped threads list for a project's page. */
export function ProjectThreads({
	tasks,
	openId,
	go,
}: {
	readonly tasks: readonly Task[];
	readonly openId: string | undefined;
	readonly go: Go;
}) {
	const [collapsed, setCollapsed] = useState<readonly ThreadGroupKey[]>([]);
	const groups = useMemo(() => projectThreadGroups(tasks), [tasks]);
	if (tasks.length === 0) return <p className={styles.none}>Nothing here yet.</p>;
	const toggle = (key: ThreadGroupKey) =>
		setCollapsed((prev) => (prev.includes(key) ? prev.filter((one) => one !== key) : [...prev, key]));

	return (
		<div className={styles.threadList} data-rocket-project-threads="">
			{groups.map((group) => {
				const closed = collapsed.includes(group.key);
				const resolved = group.key === "resolved";
				return (
					<section className={styles.threadGroup} data-rocket-thread-group={group.key} key={group.key}>
						<button
							aria-expanded={!closed}
							className={styles.threadGroupHead}
							data-rocket-thread-toggle={group.key}
							onClick={() => toggle(group.key)}
							type="button"
						>
							<span className={styles.threadGroupLabel}>{group.title}</span>
							<span aria-hidden="true" className={styles.threadGroupDot}>
								·
							</span>
							<span className={styles.threadGroupCount}>{group.tasks.length}</span>
							<GroupChevron closed={closed} />
						</button>
						{closed ? null : (
							<div className={resolved ? `${styles.threadRows} ${styles.threadRowsCompact}` : styles.threadRows}>
								{group.tasks.map((task) => (
									<ProjectThreadRow
										go={go}
										key={task.id}
										open={task.id === openId}
										resolved={resolved}
										task={task}
									/>
								))}
							</div>
						)}
					</section>
				);
			})}
		</div>
	);
}
