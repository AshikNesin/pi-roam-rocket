// Reads the machine the Pi runs on for the status bar: CPU time deltas since the previous read, RAM use and free bytes.

import { cpus, freemem, totalmem } from "node:os";
import { epochOf } from "@earendil-works/pi-roam/v1";
import type { HostStatus } from "../contract.ts";
import { addCpuTimes, type CpuSample, cpuPercentBetween, memoryUse } from "../domain/host.ts";

function cpuSample(): CpuSample {
	const sample = { idle: 0, total: 0 };
	for (const cpu of cpus()) addCpuTimes(sample, cpu.times as unknown as Record<string, number>);
	return sample;
}

/** Keeps the previous CPU sample so each read measures the interval since the last one. */
export function createHostStatusReader(): { readonly read: () => HostStatus } {
	let before = cpuSample();
	return {
		read() {
			const after = cpuSample();
			const measured = cpuPercentBetween(before, after);
			before = after;
			const memory = memoryUse(totalmem(), freemem());
			return {
				cpuPercent: measured ?? null,
				ramPercent: memory.ramPercent,
				freeBytes: memory.freeBytes,
				at: epochOf(Date.now()),
			};
		},
	};
}
