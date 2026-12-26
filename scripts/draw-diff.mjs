// Draws a patch (stdin) with Diffs (diffs.com): one `{ name, html }` per changed file as JSON (stdout), the HTML made
// for a shadow root, styles included and no script. A program of its own because Diffs loads its highlighter with
// dynamic imports, which a Pi Roam facet may not; `src/server/draw-diff.ts` runs it.

import { parsePatchFiles } from "@pierre/diffs";
import { preloadDiffHTML } from "@pierre/diffs/ssr";

/** How many of a pull request's changed files are drawn. */
const MAX_FILES = 200;

let patch = "";
for await (const chunk of process.stdin.setEncoding("utf8")) patch += chunk;
const files = parsePatchFiles(patch)
	.flatMap((one) => one.files)
	.slice(0, MAX_FILES);
const drawn = [];
for (const fileDiff of files) {
	const html = await preloadDiffHTML({ fileDiff, options: { diffStyle: "unified", overflow: "wrap" } });
	drawn.push({ name: fileDiff.name, html });
}
process.stdout.write(JSON.stringify(drawn));
