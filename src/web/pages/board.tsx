// Kanban board showing every task grouped by stage, with one-click Merge on ready cards.

import { ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { tokensText } from "../../domain/stats.ts";
import { ago, nameOf, type Stand, standOf, titleOf } from "../../domain/task-view.ts";
import { plain } from "../../domain/words.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { Doing } from "../components/doing.tsx";
import { useTaskActions } from "../hooks/use-task-actions.ts";
import type { Go } from "../route.ts";
import type { Task } from "../types.ts";

const COLUMNS: readonly { readonly key: string; readonly title: string; readonly has: readonly Stand[] }[] = [
	{ key: "waiting", title: "Waiting on you", has: ["waiting", "stopped"] },
	{ key: "working", title: "Building", has: ["working"] },
	{ key: "reviewing", title: "In review", has: ["reviewing"] },
	{ key: "ready", title: "Ready to merge", has: ["ready"] },
	{ key: "merged", title: "Merged", has: ["merged"] },
];

function BoardTicket({ task, go }: { readonly task: Task; readonly go: Go }) {
	const actions = useTaskActions(task);
	const stand = standOf(task);
	const words = plain(stand === "waiting" ? task.said : task.note);

	return (
		<article className={styles.ticket} data-rocket-ticket={stand}>
			<button className={styles.ticketMain} onClick={() => go({ view: "home", task: task.id })} type="button">
				<span className={styles.ticketTitle}>{titleOf(task.goal)}</span>
				{words !== "" ? <span className={styles.ticketWords}>{words}</span> : null}
				<Doing task={task} />
				<span className={styles.itemMeta}>
					<Avatar repository={task.repository} />
					{nameOf(task.repository)}
					{stand === "stopped" ? " · Stopped" : ""}
					{task.round > 1 ? ` · round ${task.round}` : ""}
					{task.tokens > 0 ? ` · ${tokensText(task.tokens)}` : ""}
					<span className={styles.ticketAge}>{ago(task.startedAt)}</span>
				</span>
			</button>
			{stand === "ready" && task.can.edit !== undefined ? (
				<div className={styles.ticketActions}>
					{task.pr !== "" ? (
						<a href={task.pr} rel="noreferrer" target="_blank">
							Pull request ↗
						</a>
					) : null}
					<button
						className={styles.primary}
						disabled={actions.pending}
						onClick={() => void actions.merge()}
						type="button"
					>
						Merge
					</button>
				</div>
			) : null}
			<ErrorLine text={actions.error} />
		</article>
	);
}

export function BoardPage({ tasks, go }: { readonly tasks: readonly Task[]; readonly go: Go }) {
	return (
		<div className={styles.boardPage}>
			<div className={styles.board} data-rocket-board="">
				{COLUMNS.map((column) => {
					const own = tasks.filter((task) => column.has.includes(standOf(task)));
					return (
						<section
							className={own.length === 0 ? `${styles.column} ${styles.columnEmpty}` : styles.column}
							data-rocket-column={column.key}
							key={column.key}
						>
							<h2 className={styles.columnHead}>
								<span className={`${styles.dot} ${styles[column.has[0]!]}`} />
								{column.title}
								<span className={styles.badge}>{own.length}</span>
							</h2>
							{own.map((task) => (
								<BoardTicket go={go} key={task.id} task={task} />
							))}
							{own.length === 0 ? <p className={styles.columnNone}>Nothing here</p> : null}
						</section>
					);
				})}
			</div>
		</div>
	);
}
