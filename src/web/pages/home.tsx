// Home page: hero composer and quick filter tabs (Needs you, Working, All recent).

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ReactNode, useState } from "react";
import { ago, isMoving, labelOf, nameOf, needsPerson, standOf, titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { Composer } from "../components/composer.tsx";
import { ProjectStart } from "../projects/project-start.tsx";
import { useProjects } from "../projects/use-projects.ts";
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
	repositories,
	picked,
	go,
}: {
	readonly place: WorkspaceId;
	readonly tasks: readonly Task[];
	readonly repositories: readonly string[];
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
	const projects = useProjects(place);

	return (
		<div className={styles.home}>
			<h1 className={styles.hero}>What should we build?</h1>
			<p className={styles.lede}>
				Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}.{" "}
				{working + ready === 0
					? "Nothing running."
					: `${working} building${ready > 0 ? `, ${ready} ${ready === 1 ? "needs" : "need"} you` : ""}.`}
			</p>
			{projects !== undefined && projects.length > 0 ? (
				<ProjectStart go={go} projects={projects} />
			) : (
				<Composer
					key={picked ?? ""}
					onStarted={(task) => go({ view: "home", task })}
					place={place}
					repositories={[...new Set([...(picked !== null ? [picked] : []), ...repositories])]}
				/>
			)}
			{projects !== undefined && projects.length > 0 ? (
				<div className={styles.homeProjects} data-rocket-home-projects="">
					<span className={styles.homeProjectsLabel}>Projects</span>
					<div className={styles.homeProjectsRow}>
						{projects.slice(0, 6).map((proj) => (
							<button
								className={styles.homeProjectChip}
								data-rocket-home-project={proj.space}
								key={proj.space}
								onClick={() => go({ view: "projects", task: null, space: proj.space })}
								type="button"
							>
								{proj.name}
							</button>
						))}
						{projects.length > 6 ? (
							<button
								className={styles.homeProjectMore}
								onClick={() => go({ view: "projects", task: null })}
								type="button"
							>
								All {projects.length} →
							</button>
						) : null}
					</div>
				</div>
			) : projects !== undefined ? (
				<div className={styles.homeProjectsEmpty} data-rocket-home-projects-empty="">
					<div>
						<strong>No projects yet</strong>
						<p>Make one and say what to build: its coordinator starts threads and tells you how they came out.</p>
					</div>
					<button
						className={styles.primary}
						data-rocket-home-new-project=""
						onClick={() => go({ view: "projects", task: null })}
						type="button"
					>
						New project
					</button>
				</div>
			) : null}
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
		</div>
	);
}
