// Reads the machine the Pi runs on for the status bar: CPU time deltas since the previous read, RAM use and free bytes.

import { cpus, freemem, loadavg, totalmem } from "node:os";
import type { HostStatus } from "../contract.ts";
import { addCpuTimes, type CpuSample, clampPercent, cpuPercentBetween, memoryUse } from "../domain/host.ts";

function cpuSample(): CpuSample {
	const sample = { idle: 0, total: 0 };
	for (const cpu of cpus()) addCpuTimes(sample, cpu.times as unknown as Record<string, number>);
	return sample;
}

/** A sane CPU figure before a delta is available: the one-minute load average over the core count. */
function loadPercent(): number {
	const cores = cpus().length;
	const load = loadavg()[0];
	if (!Number.isFinite(load) || !(cores > 0)) return 0;
	return clampPercent((load / cores) * 100);
}

/** Keeps the previous CPU sample so each read measures the interval since the last one. */
export function createHostStatusReader(): { readonly read: () => HostStatus } {
	let before = cpuSample();
	let lastCpu = loadPercent();
	return {
		read() {
			const after = cpuSample();
			const measured = cpuPercentBetween(before, after);
			before = after;
			if (measured !== undefined) lastCpu = measured;
			const memory = memoryUse(totalmem(), freemem());
			return { cpuPercent: lastCpu, ramPercent: memory.ramPercent, freeBytes: memory.freeBytes };
		},
	};
}
