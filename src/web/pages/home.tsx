// Home page: a quick start for projects, and the projects themselves.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import styles from "../app.module.css";
import { ProjectStart } from "../projects/project-start.tsx";
import { useProjects } from "../projects/use-projects.ts";
import type { Go } from "../route.ts";

export function HomePage({
	place,
	working,
	waiting,
	go,
}: {
	readonly place: WorkspaceId;
	readonly working: number;
	/** How many threads need their person. */
	readonly waiting: number;
	readonly go: Go;
}) {
	const projects = useProjects(place);
	const hour = new Date().getHours();
	return (
		<div className={styles.home}>
			<h1 className={styles.hero}>What should we build?</h1>
			<p className={styles.lede}>
				Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}.{" "}
				{working + waiting === 0
					? "Nothing running."
					: `${working} working${waiting > 0 ? `, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : ""}.`}
			</p>
			{projects !== undefined && projects.length > 0 ? (
				<>
					<ProjectStart go={go} projects={projects} />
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
								<button
									className={styles.homeProjectMore}
									onClick={() => go({ view: "projects" })}
									type="button"
								>
									All {projects.length} →
								</button>
							) : null}
						</div>
					</div>
				</>
			) : projects !== undefined ? (
				<div className={styles.homeProjectsEmpty} data-rocket-home-projects-empty="">
					<div>
						<strong>No projects yet</strong>
						<p>Make one and say what to build: its coordinator starts threads and tells you how they came out.</p>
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
