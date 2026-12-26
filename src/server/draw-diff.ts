// Spawns `scripts/draw-diff.mjs` to render a unified patch with `@pierre/diffs` outside the facet sandbox.

import { execFile } from "node:child_process";
import { pluginFile } from "@earendil-works/chord/plugins";
import type { FileDiff } from "../contract.ts";

/** Draws a patch with Diffs in a dedicated Node subprocess (`scripts/draw-diff.mjs` explains why). */
export function drawDiff(patch: string): Promise<FileDiff[]> {
	if (patch.trim() === "") return Promise.resolve([]);
	return new Promise((resolve, reject) => {
		const child = execFile(
			process.execPath,
			[pluginFile("scripts/draw-diff.mjs")],
			{ timeout: 60_000, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
			(error, stdout) => (error === null ? resolve(JSON.parse(stdout) as FileDiff[]) : reject(error)),
		);
		child.stdin?.end(patch);
	});
}
