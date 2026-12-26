// Home page: a quick start (into a project, or a thread of its own), what waits for the person, and the projects.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import styles from "../app.module.css";
import { useAdmin } from "../hooks/use-admin.ts";
import { ProjectStart } from "../projects/project-start.tsx";
import type { Somewhere } from "../projects/thread-counts.tsx";
import { useProjects } from "../projects/use-projects.ts";
import type { Go } from "../route.ts";

/** How many waiting threads Home lists before pointing at the Inbox. */
const WAITING_SHOWN = 3;

export function HomePage({
	place,
	working,
	waiting,
	rows,
	go,
}: {
	readonly place: WorkspaceId;
	readonly working: number;
	/** How many threads need their person. */
	readonly waiting: number;
	/** Every thread with its project; `undefined` while they load. */
	readonly rows: readonly Somewhere[] | undefined;
	readonly go: Go;
}) {
	const projects = useProjects(place);
	const { plain } = useAdmin();
	const hour = new Date().getHours();
	const mayQuick = plain !== undefined;
	const needs = (rows ?? []).filter(({ thread }) => thread.status === "needs");
	const shown = needs.slice(0, WAITING_SHOWN);
	return (
		<div className={styles.home}>
			<h1 className={styles.hero}>What should we build?</h1>
			<p className={styles.lede}>
				Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}.{" "}
				{working + waiting === 0
					? "Nothing running."
					: `${working} working${waiting > 0 ? `, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : ""}.`}
			</p>
			{projects !== undefined && (projects.length > 0 || mayQuick) ? (
				<ProjectStart go={go} projects={projects} />
			) : null}
			{shown.length > 0 ? (
				<ul aria-label="Waiting for you" className={styles.homeWaiting} data-rocket-home-waiting={needs.length}>
					{shown.map(({ space, name, thread }) => (
						<li key={thread.id}>
							<button
								className={styles.homeWait}
								data-rocket-home-wait={thread.id}
								onClick={() => go({ view: "projects", space, thread: thread.id })}
								type="button"
							>
								<span className={styles.homeWaitLabel}>Waiting</span>
								<span className={styles.homeWaitTitle}>{thread.title}</span>
								<span className={styles.homeWaitProject}>{name}</span>
							</button>
						</li>
					))}
					{needs.length > shown.length ? (
						<li>
							<button
								className={styles.homeWait}
								data-rocket-home-wait-more=""
								onClick={() => go({ view: "inbox" })}
								type="button"
							>
								{needs.length - shown.length} more {needs.length - shown.length === 1 ? "needs" : "need"} you →
							</button>
						</li>
					) : null}
				</ul>
			) : null}
			{projects !== undefined && projects.length > 0 ? (
				<div className={styles.homeProjects} data-rocket-home-projects="">
					<span className={styles.homeProjectsLabel}>Projects</span>
					<div className={styles.homeProjectsRow}>
						{projects.slice(0, 6).map((proj) => (
							<button
								className={styles.homeProjectChip}
								data-rocket-home-project={proj.space}
								key={proj.space}
								onClick={() => go({ view: "projects", space: proj.space })}
								type="button"
							>
								{proj.name}
							</button>
						))}
						{projects.length > 6 ? (
							<button className={styles.homeProjectMore} onClick={() => go({ view: "projects" })} type="button">
								All {projects.length} →
							</button>
						) : null}
					</div>
				</div>
			) : projects !== undefined ? (
				<div className={styles.homeProjectsEmpty} data-rocket-home-projects-empty="">
					<div>
						<strong>No projects yet</strong>
						<p>
							Describe a task above and it starts a thread of its own. A project adds a coordinator you talk to,
							and instructions and memory every thread shares.
						</p>
					</div>
					<button
						className={styles.primary}
						data-rocket-home-new-project=""
						onClick={() => go({ view: "projects" })}
						type="button"
					>
						New project
					</button>
				</div>
			) : null}
		</div>
	);
}
