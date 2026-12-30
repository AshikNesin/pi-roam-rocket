// Draws a patch (stdin) with Diffs (diffs.com): one file per changed file as JSON (stdout), the HTML made for a
// shadow root, styles included and no script. A program of its own because Diffs loads its highlighter with dynamic
// imports, which a Pi Roam facet may not; `src/server/draw-diff.ts` runs it.
//
// Alongside each file's `name` and `html` (kept for existing readers), each entry carries what the Diff tab needs to
// triage files without parsing HTML: `status`, `oldName` for renames/copies, `additions`, `deletions` and `binary`.
// Diffs exposes status and counts from its parsed metadata; copy headers and binary markers are read conservatively
// from the raw patch sections, since Diffs' metadata does not keep them.

import { parsePatchFiles } from "@pierre/diffs";
import { preloadDiffHTML } from "@pierre/diffs/ssr";

/** How many of a pull request's changed files are drawn. */
const MAX_FILES = 200;

/** Splits a raw patch into its `diff --git` file sections, in order (empty when the patch has none). */
function fileSections(text) {
	const starts = [];
	for (const match of text.matchAll(/^diff --git /gm)) starts.push(match.index ?? 0);
	return starts.map((start, index) => text.slice(start, starts[index + 1] ?? text.length));
}

function unquote(value) {
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed.slice(1, -1).replace(/\\(.)/g, "$1");
	}
	return trimmed;
}

const withoutPrefix = (value) => (value.startsWith("a/") || value.startsWith("b/") ? value.slice(2) : value);

/** The bits of one file's raw headers that Diffs' FileDiffMetadata does not carry. */
function factsOf(section) {
	const names = new Set();
	let binary = false;
	let copied = false;
	let from;
	for (const line of section.split(/\r?\n/)) {
		if (line.startsWith("Binary files ") || line.startsWith("Binary file ") || line.startsWith("GIT binary patch")) {
			binary = true;
		}
		if (line.startsWith("copy from ")) {
			copied = true;
			from = unquote(line.slice("copy from ".length));
			names.add(from);
		}
		if (line.startsWith("copy to ")) {
			copied = true;
			const to = unquote(line.slice("copy to ".length));
			names.add(to);
		}
		if (line.startsWith("rename from ")) {
			from = unquote(line.slice("rename from ".length));
			names.add(from);
		}
		if (line.startsWith("rename to ")) names.add(unquote(line.slice("rename to ".length)));
		if (line.startsWith("--- ") || line.startsWith("+++ ")) {
			const raw = unquote(line.slice(4).split("\t")[0]);
			if (raw !== "/dev/null") {
				names.add(raw);
				names.add(withoutPrefix(raw));
			}
		}
	}
	return { binary, copied, from, names };
}

function countsOf(fileDiff) {
	let additions = 0;
	let deletions = 0;
	for (const hunk of fileDiff.hunks) {
		additions += hunk.additionLines ?? 0;
		deletions += hunk.deletionLines ?? 0;
	}
	return { additions, deletions };
}

function statusOf(fileDiff, facts) {
	if (facts?.copied === true) return "copied";
	if (fileDiff.type === "new") return "added";
	if (fileDiff.type === "deleted") return "deleted";
	if (fileDiff.type === "rename-pure" || fileDiff.type === "rename-changed") return "renamed";
	return "modified";
}

let patch = "";
for await (const chunk of process.stdin.setEncoding("utf8")) patch += chunk;
const parsed = parsePatchFiles(patch).flatMap((one) => one.files);
const files = parsed.slice(0, MAX_FILES);
const sections = fileSections(patch).map(factsOf);
const aligned = sections.length === files.length;
const drawn = [];
for (let at = 0; at < files.length; at++) {
	const fileDiff = files[at];
	const facts = aligned
		? sections[at]
		: sections.find(
				(one) =>
					one.names.has(fileDiff.name) || (fileDiff.prevName !== undefined && one.names.has(fileDiff.prevName)),
			);
	const status = statusOf(fileDiff, facts);
	const { additions, deletions } = countsOf(fileDiff);
	const oldName = status === "renamed" || status === "copied" ? (fileDiff.prevName ?? facts?.from) : undefined;
	const html = await preloadDiffHTML({
		fileDiff,
		options: { diffStyle: "unified", overflow: "wrap", disableFileHeader: true },
	});
	const drawnFile = {
		name: fileDiff.name,
		html,
		status,
		...(oldName === undefined || oldName === fileDiff.name ? {} : { oldName }),
		additions,
		deletions,
		binary: facts?.binary ?? false,
	};
	drawn.push(drawnFile);
}
process.stdout.write(JSON.stringify(drawn));
