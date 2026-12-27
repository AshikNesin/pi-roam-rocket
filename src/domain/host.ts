// Host-status math and words: CPU time deltas, RAM use, and the quiet status-bar readout.

/** How often the status bar reads the host's CPU and memory while the page stays visible. */
export const HOST_STATUS_REFRESH_MS = 30_000;

/** CPU counters sampled from `os.cpus()`: all cores' idle and total ticks. */
export type CpuSample = { readonly idle: number; readonly total: number };

/** Adds one core's tick counts into a sample's idle and total. */
export function addCpuTimes(sample: { idle: number; total: number }, times: Record<string, number>): void {
	for (const [kind, ticks] of Object.entries(times)) {
		if (!Number.isFinite(ticks)) continue;
		sample.total += ticks;
		if (kind === "idle") sample.idle += ticks;
	}
}

/** The CPU's busy share between two samples, 0–100; `undefined` when no time passed. */
export function cpuPercentBetween(before: CpuSample, after: CpuSample): number | undefined {
	const total = after.total - before.total;
	if (!(total > 0)) return undefined;
	const idle = Math.max(0, after.idle - before.idle);
	return clampPercent((1 - idle / total) * 100);
}

/** RAM use as a percent and what remains free, from byte totals. */
export function memoryUse(totalBytes: number, freeBytes: number): { ramPercent: number; freeBytes: number } {
	const total = Number.isFinite(totalBytes) ? Math.max(0, totalBytes) : 0;
	const free = Number.isFinite(freeBytes) ? Math.min(total, Math.max(0, freeBytes)) : 0;
	return {
		ramPercent: total > 0 ? clampPercent(((total - free) / total) * 100) : 0,
		freeBytes: Math.round(free),
	};
}

/** A percent kept between 0 and 100 and rounded to one decimal place. */
export function clampPercent(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

/** Free memory in a short human unit: `14G`, `512M`, `32K` (binary units, whole numbers). */
export function formatFreeBytes(bytes: number): string {
	const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
	const gig = 1024 * 1024 * 1024;
	const meg = 1024 * 1024;
	const kil = 1024;
	if (safe >= gig) return `${Math.round(safe / gig)}G`;
	if (safe >= meg) return `${Math.round(safe / meg)}M`;
	if (safe >= kil) return `${Math.round(safe / kil)}K`;
	return `${Math.round(safe)}B`;
}

/** The status bar's muted line, e.g. `CPU 70% · RAM 31% · 14G free`; CPU is `–` until a tick delta exists. */
export function hostStatusText(status: {
	readonly cpuPercent: number | null;
	readonly ramPercent: number;
	readonly freeBytes: number;
}): string {
	const cpu = status.cpuPercent === null ? "–" : `${Math.round(clampPercent(status.cpuPercent))}%`;
	return `CPU ${cpu} · RAM ${Math.round(clampPercent(status.ramPercent))}% · ${formatFreeBytes(status.freeBytes)} free`;
}
