// Stats page: headline tiles, a 14-day started/merged chart, and a per-repository table, counted from every project's
// threads.

import { useMemo } from "react";
import { costText, countedOf, statsOf, tokensText, tookText } from "../../domain/stats.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import type { Somewhere } from "../projects/thread-counts.tsx";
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

export function StatsPage({ rows }: { readonly rows: readonly Somewhere[] | undefined }) {
	const stats = useMemo(
		() =>
			statsOf(
				(rows ?? []).map(({ thread }) => countedOf(thread)),
				Date.now(),
			),
		[rows],
	);
	const most = Math.max(1, ...stats.days.map((day) => Math.max(day.started, day.merged)));

	return (
		<SettingsPage lede="What Rocket has done here, counted from every project's threads." title="Stats">
			<div className={styles.tiles} data-rocket-stats={stats.threads}>
				<Tile
					hint={`${stats.working} working · ${stats.ready} ready · ${stats.needs} ${stats.needs === 1 ? "needs" : "need"} you`}
					label="Threads"
					value={String(stats.threads)}
				/>
				<Tile
					hint={stats.threads > 0 ? `${Math.round((stats.merged / stats.threads) * 100)}% of all` : undefined}
					label="Merged"
					value={String(stats.merged)}
				/>
				<Tile
					hint="of merged threads"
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
			<h2 className={styles.heading}>Repositories</h2>
			<table className={styles.table}>
				<thead>
					<tr>
						<th>Repository</th>
						<th>Threads</th>
						<th>Merged</th>
						<th>Tokens</th>
						<th>Cost</th>
					</tr>
				</thead>
				<tbody>
					{stats.repositories.map((repository) => (
						<tr key={repository.repository}>
							<td>
								<Avatar repository={repository.repository} />{" "}
								{repository.repository === "" ? "Scratch" : repository.repository}
							</td>
							<td>{repository.threads}</td>
							<td>{repository.merged}</td>
							<td>{tokensText(repository.tokens)}</td>
							<td>{costText(repository.micros)}</td>
						</tr>
					))}
				</tbody>
			</table>
			{stats.threads === 0 ? <p className={styles.none}>Nothing to count yet.</p> : null}
		</SettingsPage>
	);
}
