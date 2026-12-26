// Home page: hero composer, quick filter tabs (Needs you, Working, All recent), and project overview cards.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { ago, isMoving, labelOf, nameOf, needsPerson, type Stand, standOf, titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { Composer } from "../components/composer.tsx";
import type { Go } from "../route.ts";
import type { Task } from "../types.ts";

function TaskRow({ task, go, children }: { readonly task: Task; readonly go: Go; readonly children?: ReactNode }) {
	return (
		<div className={styles.row} data-rocket-row={task.status}>
			<button className={styles.rowMain} onClick={() => go({ view: "home", task: task.id })} type="button">
				<span className={`${styles.dot} ${styles[standOf(task)]}`} />
				<span className={styles.rowTitle}>{titleOf(task.goal)}</span>
				<span className={styles.rowMeta}>
					<Avatar repository={task.repository} />
					{nameOf(task.repository)}
				</span>
				<span className={styles.rowMeta}>{labelOf(task)}</span>
				<span className={styles.age}>{ago(task.startedAt)}</span>
			</button>
			{children}
		</div>
	);
}

export function HomePage({
	place,
	tasks,
	projects,
	picked,
	go,
}: {
	readonly place: WorkspaceId;
	readonly tasks: readonly Task[];
	readonly projects: readonly string[];
	readonly picked: string | null;
	readonly go: Go;
}) {
	const lists = [
		{ key: "ready", title: "Needs you", rows: tasks.filter(needsPerson) },
		{ key: "working", title: "Working", rows: tasks.filter(isMoving) },
		{ key: "recent", title: "All recent", rows: tasks.slice(0, 8) },
	] as const;
	const [tab, setTab] = useState<string | null>(null);
	const list = lists.find((one) => one.key === tab) ?? lists.find((one) => one.rows.length > 0) ?? lists[0];
	const hour = new Date().getHours();
	const working = lists[1].rows.length;
	const ready = lists[0].rows.length;

	return (
		<div className={styles.home}>
			<h1 className={styles.hero}>What should we build?</h1>
			<p className={styles.lede}>
				Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}.{" "}
				{working + ready === 0
					? "Nothing running."
					: `${working} building${ready > 0 ? `, ${ready} ${ready === 1 ? "needs" : "need"} you` : ""}.`}
			</p>
			<Composer
				key={picked ?? ""}
				onStarted={(task) => go({ view: "home", task })}
				place={place}
				repositories={[...new Set([...(picked !== null ? [picked] : []), ...projects])]}
			/>
			{tasks.length > 0 ? (
				<>
					<div className={styles.tabsLine}>
						{lists.map((one) => (
							<button
								aria-pressed={one === list}
								className={styles.tab}
								key={one.key}
								onClick={() => setTab(one.key)}
								type="button"
							>
								{one.title} <span>{one.rows.length}</span>
							</button>
						))}
					</div>
					{list.rows.length === 0 ? <p className={styles.none}>Nothing here.</p> : null}
					{list.rows.map((task) => (
						<TaskRow go={go} key={task.id} task={task} />
					))}
				</>
			) : null}
			{projects.length > 0 ? (
				<>
					<h2 className={styles.heading}>Projects</h2>
					<div className={styles.cards}>
						{projects.map((repository) => {
							const own = tasks.filter((task) => task.repository === repository);
							const count = (has: readonly Stand[]) => own.filter((task) => has.includes(standOf(task))).length;
							const need = count(["waiting", "ready", "stopped"]);
							const active = count(["working", "reviewing"]);
							const merged = count(["merged"]);
							return (
								<button
									className={styles.card}
									data-rocket-project={repository}
									key={repository}
									onClick={() => go({ view: "home", task: null, project: repository })}
									title={`Open ${repository === "" ? "Scratch" : repository}`}
									type="button"
								>
									<span className={styles.cardName}>
										<Avatar repository={repository} />
										<span className={styles.cardTitle}>
											{nameOf(repository)}
											<small>{repository.split("/")[0]}</small>
										</span>
										<span className={styles.cardNew}>
											<AddIcon />
										</span>
									</span>
									<span className={styles.cardStats}>
										{need > 0 ? (
											<span className={styles.pill} data-tone="warning">
												{need} {need === 1 ? "needs" : "need"} you
											</span>
										) : null}
										{active > 0 ? (
											<span className={styles.pill} data-tone="info">
												{active} working
											</span>
										) : null}
										<span className={styles.cardMeta}>
											{own.length === 0
												? "No threads yet"
												: `${merged} merged · last ${ago(Math.max(...own.map((task) => task.startedAt)))}`}
										</span>
									</span>
								</button>
							);
						})}
					</div>
				</>
			) : null}
		</div>
	);
}
