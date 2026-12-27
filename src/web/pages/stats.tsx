// Stats page: headline tiles, a 14-day started/merged chart, and a per-repository table, counted from every project's
// threads. While the threads load it shows a labelled wait instead of zeros, and once counted it says when.

import { EmptyState } from "@earendil-works/elanor-react";
import { useMemo } from "react";
import { costText, countedOf, statsOf, tokensText, tookText } from "../../domain/stats.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { LoadingStatus } from "../components/loading-status.tsx";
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
	const counted = useMemo(() => {
		if (rows === undefined) return undefined;
		const at = Date.now();
		return {
			at,
			stats: statsOf(
				rows.map(({ thread }) => countedOf(thread)),
				at,
			),
		};
	}, [rows]);

	if (counted === undefined) {
		return (
			<SettingsPage lede="What Rocket has done here, counted from every project's threads." title="Stats">
				<LoadingStatus label="Loading…" />
			</SettingsPage>
		);
	}

	const { at, stats } = counted;
	const most = Math.max(1, ...stats.days.map((day) => Math.max(day.started, day.merged)));
	const sampled = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

	return (
		<SettingsPage lede="What Rocket has done here, counted from every project's threads." title="Stats">
			<p className={styles.sampleNote} data-rocket-stats-at={at}>
				<time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>
					Sampled at {sampled}
				</time>
			</p>
			<div data-rocket-stats={stats.threads}>
				{stats.threads === 0 ? (
					<EmptyState.Root className={styles.emptyState} data-rocket-empty-state="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={2}>Nothing to count yet.</EmptyState.Title>
								<EmptyState.Description>
									Threads you start with a project are counted here as they work.
								</EmptyState.Description>
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
				) : (
					<>
						<div className={styles.tiles}>
							<Tile
								hint={`${stats.working} working · ${stats.ready} ready · ${stats.needs} ${stats.needs === 1 ? "needs" : "need"} you`}
								label="Threads"
								value={String(stats.threads)}
							/>
							<Tile
								hint={
									stats.threads > 0 ? `${Math.round((stats.merged / stats.threads) * 100)}% of all` : undefined
								}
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
										<span
											className={styles.barStarted}
											style={{ blockSize: `${(day.started / most) * 100}%` }}
										/>
										<span
											className={styles.barMerged}
											style={{ blockSize: `${(day.merged / most) * 100}%` }}
										/>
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
					</>
				)}
			</div>
		</SettingsPage>
	);
}
