// Project page: composer or open thread on the left, collapsible grouped threads and standing instructions on the right.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { nameOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { Composer } from "../components/composer.tsx";
import { ProjectThreads } from "../components/project-threads.tsx";
import type { Go, Screen } from "../route.ts";
import type { Task } from "../types.ts";
import { ProjectInstructions } from "./projects.tsx";
import { TaskPage } from "./task.tsx";

export function ProjectPage({
	project,
	place,
	tasks,
	open,
	go,
	screen,
}: {
	readonly screen: Screen;
	readonly project: string;
	readonly place: WorkspaceId;
	readonly tasks: readonly Task[];
	readonly open: Task | undefined;
	readonly go: Go;
}) {
	const own = tasks.filter((task) => task.repository.toLowerCase() === project.toLowerCase());
	const within: Go = (next) => go(next.task !== null ? { ...next, project } : next);
	const [panel, setPanel] = useState<"threads" | "about">("threads");
	const name = project === "" ? "Scratch" : project;

	return (
		<div className={styles.projectPage} data-rocket-project-page={project}>
			<div className={styles.projectMain}>
				{open !== undefined ? (
					<TaskPage go={(tab) => go({ ...screen, tab })} key={open.id} tab={screen.tab} task={open} />
				) : (
					<div className={styles.home}>
						<h1 className={styles.hero}>{nameOf(project)}</h1>
						<p className={styles.lede}>
							{own.length === 0 ? "No threads yet. Start one." : "Start a thread, or open one at the side."}
						</p>
						<Composer
							key={project}
							onStarted={(task) => go({ view: "home", task, project })}
							place={place}
							repositories={[project]}
						/>
					</div>
				)}
			</div>
			<aside className={styles.projectSide}>
				<header className={styles.projectHead}>
					<Avatar repository={project} />
					<span className={styles.projectTitle}>
						<strong>{nameOf(project)}</strong>
						{project === "" ? (
							<small>Quick threads with no repository</small>
						) : (
							<a href={`https://github.com/${project}`} rel="noreferrer" target="_blank" title="Open on GitHub">
								{name} ↗
							</a>
						)}
					</span>
					<button
						aria-label="New thread"
						className={styles.navIcon}
						data-rocket-project-new=""
						onClick={() => go({ view: "home", task: null, project })}
						title="New thread"
						type="button"
					>
						<AddIcon />
					</button>
				</header>
				<div className={styles.sideTabs} role="tablist">
					{(["threads", "about"] as const).map((one) => (
						<button
							aria-selected={panel === one}
							data-rocket-project-tab={one}
							key={one}
							onClick={() => setPanel(one)}
							role="tab"
							type="button"
						>
							{one === "threads" ? `Threads ${own.length}` : "Instructions"}
						</button>
					))}
				</div>
				{panel === "threads" ? (
					<ProjectThreads go={within} openId={open?.id} tasks={own} />
				) : (
					<div className={styles.lists}>
						<p className={styles.projectNote}>
							Given to every thread in this project besides its goal: how to run and test it, conventions to
							keep, what to leave alone.
						</p>
						<ProjectInstructions repository={project} />
					</div>
				)}
			</aside>
		</div>
	);
}
