// Factory statistics page: headline tiles, 14-day started/merged chart, and per-project breakdown table.

import { useMemo } from "react";
import { costText, statsOf, tokensText, tookText } from "../../domain/stats.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import type { Task } from "../types.ts";
import { SettingsPage } from "./settings-page.tsx";

function Tile({ label, value, hint }: { readonly label: string; readonly value: string; readonly hint?: string }) {
	return (
		<div className={styles.tile}>
			<span className={styles.tileLabel}>{label}</span>
			<strong className={styles.tileValue}>{value}</strong>
			{hint !== undefined ? <span className={styles.tileLabel}>{hint}</span> : null}
		</div>
	);
}

export function StatsPage({ tasks }: { readonly tasks: readonly Task[] }) {
	const stats = useMemo(() => statsOf(tasks, Date.now()), [tasks]);
	const most = Math.max(1, ...stats.days.map((day) => Math.max(day.started, day.merged)));

	return (
		<SettingsPage lede="What the factory has done here, counted from its tasks." title="Stats">
			<div className={styles.tiles} data-rocket-stats={stats.tasks}>
				<Tile hint={`${stats.working} working · ${stats.ready} ready`} label="Tasks" value={String(stats.tasks)} />
				<Tile
					hint={stats.tasks > 0 ? `${Math.round((stats.merged / stats.tasks) * 100)}% of all` : undefined}
					label="Merged"
					value={String(stats.merged)}
				/>
				<Tile
					hint="of merged tasks"
					label="First review passed"
					value={stats.firstPass === null ? "–" : `${Math.round(stats.firstPass * 100)}%`}
				/>
				<Tile
					hint="median"
					label="Start to merge"
					value={stats.medianMs === null ? "–" : tookText(stats.medianMs)}
				/>
				<Tile label="Tokens" value={tokensText(stats.tokens)} />
				<Tile
					hint={stats.merged > 0 ? `${costText(stats.micros / stats.merged)} per merge` : undefined}
					label="Cost"
					value={costText(stats.micros)}
				/>
			</div>
			<h2 className={styles.heading}>Last 14 days</h2>
			<div className={styles.chart}>
				{stats.days.map((day) => (
					<div
						className={styles.day}
						key={day.day}
						title={`${day.day}: ${day.started} started, ${day.merged} merged`}
					>
						<div className={styles.bars}>
							<span className={styles.barStarted} style={{ blockSize: `${(day.started / most) * 100}%` }} />
							<span className={styles.barMerged} style={{ blockSize: `${(day.merged / most) * 100}%` }} />
						</div>
						<span className={styles.dayLabel}>{Number(day.day.slice(8))}</span>
					</div>
				))}
			</div>
			<p className={styles.legend}>
				<span className={styles.barStarted} /> started <span className={styles.barMerged} /> merged
			</p>
			<h2 className={styles.heading}>Projects</h2>
			<table className={styles.table}>
				<thead>
					<tr>
						<th>Project</th>
						<th>Tasks</th>
						<th>Merged</th>
						<th>Tokens</th>
						<th>Cost</th>
					</tr>
				</thead>
				<tbody>
					{stats.projects.map((project) => (
						<tr key={project.repository}>
							<td>
								<Avatar repository={project.repository} /> {project.repository}
							</td>
							<td>{project.tasks}</td>
							<td>{project.merged}</td>
							<td>{tokensText(project.tokens)}</td>
							<td>{costText(project.micros)}</td>
						</tr>
					))}
				</tbody>
			</table>
			{stats.tasks === 0 ? <p className={styles.none}>Nothing to count yet.</p> : null}
		</SettingsPage>
	);
}
