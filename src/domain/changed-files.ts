// Triage for a thread's changed files: where each file sits and how it changed, what deserves attention first, what a
// reviewer can probably skip, and how to move between files without losing the skipped ones.
//
// The heuristics are deliberately conservative and readable:
// - Importance is class first, then substance, then path: application/source code, then tests, then configuration,
//   then documentation, then other files. Within a class, more changed lines (additions + deletions) come first, and
//   ties break alphabetically by path so the order never flickers between renders.
// - "Probably skip" mutes noise without deleting it: lockfiles, generated/vendored/build output, minified files and
//   source maps, snapshots, and binary files/assets (a binary flag from the patch, or a known binary asset extension).
//   Muted files sort last, are collapsed in the navigator by default and dimmed, but stay in the list and can always
//   be shown and opened.
// - Folder groups hold the important files in a folder, counted and ordered by their best-ranked file, then total
//   changed lines, then folder path. Muted files live together in the navigator's "Probably skip" section.

import type { FileDiff, FileStatus } from "../contract.ts";
import { rank } from "./rank.ts";

/** What kind of file this is, for importance: source code first, then tests, config, docs, other. */
export type FileKind = "source" | "tests" | "config" | "docs" | "other";

/** A changed file with its triage facts computed once. */
export interface ChangedFile {
	readonly file: FileDiff;
	readonly kind: FileKind;
	/** Lower is more important: source 0, tests 1, config 2, docs 3, other 4. */
	readonly rank: number;
	readonly muted: boolean;
	readonly muteReason: string | undefined;
	/** Additions + deletions. */
	readonly changed: number;
	readonly folder: string;
	readonly base: string;
}

/** Important files in one folder, with their counts. */
export interface FolderGroup {
	/** The folder path (`""` for the repository root). */
	readonly folder: string;
	readonly files: readonly ChangedFile[];
	readonly count: number;
	readonly additions: number;
	readonly deletions: number;
	readonly changed: number;
}

/** Everything the Diff tab's navigator and file finder need to know about a thread's changed files. */
export interface DiffTriage {
	/** Every changed file in order: important files first (rank, changed lines, path), muted files last. */
	readonly entries: readonly ChangedFile[];
	/** Important files grouped by folder, folders in reading order. */
	readonly groups: readonly FolderGroup[];
	/** Muted files ("probably skip"), in deterministic order. */
	readonly skipped: readonly ChangedFile[];
	readonly importantCount: number;
	readonly skippedCount: number;
	readonly additions: number;
	readonly deletions: number;
}

export const FILE_STATUS_LABEL: Readonly<Record<FileStatus, string>> = {
	added: "Added",
	modified: "Modified",
	deleted: "Deleted",
	renamed: "Renamed",
	copied: "Copied",
};

export const FILE_STATUS_LETTER: Readonly<Record<FileStatus, string>> = {
	added: "A",
	modified: "M",
	deleted: "D",
	renamed: "R",
	copied: "C",
};

const KIND_RANK: Readonly<Record<FileKind, number>> = {
	source: 0,
	tests: 1,
	config: 2,
	docs: 3,
	other: 4,
};

const LOCKFILES = new Set([
	"package-lock.json",
	"npm-shrinkwrap.json",
	"pnpm-lock.yaml",
	"yarn.lock",
	"bun.lockb",
	"bun.lock",
	"cargo.lock",
	"go.sum",
	"composer.lock",
	"gemfile.lock",
	"poetry.lock",
	"uv.lock",
	"pipfile.lock",
	"flake.lock",
	"deno.lock",
	"podfile.lock",
	"package.resolved",
	"pubspec.lock",
	"mix.lock",
	"gradle.lockfile",
	"packages.lock.json",
	"paket.lock",
	"conan.lock",
]);

const SNAPSHOT_DIRS = new Set(["__snapshots__", ".snapshots"]);
const VENDORED_DIRS = new Set([
	"node_modules",
	"vendor",
	"vendors",
	"third_party",
	"third-party",
	"bower_components",
	".yarn",
	".pnpm-store",
]);
const BUILD_DIRS = new Set([
	"dist",
	"build",
	"out",
	"target",
	"coverage",
	".next",
	".nuxt",
	".svelte-kit",
	".output",
	".turbo",
	".cache",
	"__generated__",
	"generated",
	"gen",
]);
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec", "specs", "__mocks__"]);
const DOC_DIRS = new Set(["doc", "docs", "documentation"]);

const SOURCE_EXTENSIONS = new Set([
	"astro",
	"bash",
	"c",
	"cc",
	"clj",
	"cljs",
	"cpp",
	"cs",
	"css",
	"cxx",
	"dart",
	"el",
	"elm",
	"erl",
	"ex",
	"exs",
	"fish",
	"go",
	"graphql",
	"h",
	"hbs",
	"hpp",
	"hs",
	"htm",
	"html",
	"java",
	"jl",
	"js",
	"jsx",
	"kt",
	"kts",
	"less",
	"lua",
	"m",
	"mjs",
	"cjs",
	"ml",
	"mli",
	"nim",
	"php",
	"pl",
	"proto",
	"ps1",
	"py",
	"r",
	"rb",
	"rs",
	"sass",
	"scala",
	"scss",
	"sh",
	"sql",
	"svelte",
	"swift",
	"ts",
	"tsx",
	"vue",
	"zig",
	"zsh",
]);

const DOC_EXTENSIONS = new Set(["adoc", "md", "mdx", "rst", "txt"]);
const DOC_NAMES = new Set(["changelog", "code_of_conduct", "contributing", "license", "licence", "readme"]);

const CONFIG_EXTENSIONS = new Set([
	"cfg",
	"conf",
	"env",
	"ini",
	"json",
	"json5",
	"jsonc",
	"properties",
	"toml",
	"xml",
	"yaml",
	"yml",
]);

const CONFIG_NAMES = new Set([
	".dockerignore",
	".editorconfig",
	".env",
	".gitattributes",
	".gitignore",
	".nvmrc",
	".prettierignore",
	".tool-versions",
	"brewfile",
	"build.gradle",
	"build.gradle.kts",
	"cargo.toml",
	"cmakelists.txt",
	"composer.json",
	"dockerfile",
	"gemfile",
	"go.mod",
	"go.work",
	"justfile",
	"makefile",
	"mix.exs",
	"netlify.toml",
	"package.json",
	"pipfile",
	"pom.xml",
	"procfile",
	"pyproject.toml",
	"rakefile",
	"requirements.txt",
	"settings.gradle",
	"setup.cfg",
	"tsconfig.json",
	"vercel.json",
]);

const BINARY_ASSET_EXTENSIONS = new Set([
	"7z",
	"a",
	"avi",
	"avif",
	"bin",
	"bmp",
	"bz2",
	"class",
	"db",
	"dll",
	"dylib",
	"doc",
	"docx",
	"eot",
	"exe",
	"flac",
	"gif",
	"gz",
	"ico",
	"jar",
	"jpeg",
	"jpg",
	"m4a",
	"m4v",
	"mkv",
	"mov",
	"mp3",
	"mp4",
	"o",
	"obj",
	"ogg",
	"otf",
	"pdf",
	"png",
	"ppt",
	"pptx",
	"psd",
	"pyc",
	"pyo",
	"rar",
	"so",
	"sqlite",
	"sqlite3",
	"tar",
	"tgz",
	"tif",
	"tiff",
	"ttf",
	"war",
	"wasm",
	"wav",
	"webm",
	"webp",
	"woff",
	"woff2",
	"xls",
	"xlsx",
	"xz",
	"zip",
]);

function splitPath(name: string): { folder: string; base: string; segments: string[] } {
	const path = name.replaceAll("\\", "/").replace(/^\.\//, "");
	const slash = path.lastIndexOf("/");
	const folder = slash < 0 ? "" : path.slice(0, slash);
	const base = slash < 0 ? path : path.slice(slash + 1);
	return { folder, base, segments: path.toLowerCase().split("/") };
}

function extensionOf(baseLower: string): string {
	const dot = baseLower.lastIndexOf(".");
	return dot <= 0 ? "" : baseLower.slice(dot + 1);
}

/** Why this file is "probably skip", or undefined when it deserves normal attention. */
export function muteReasonOf(file: FileDiff): string | undefined {
	const { base, segments } = splitPath(file.name);
	const baseLower = base.toLowerCase();
	const dirs = segments.slice(0, -1);
	const ext = extensionOf(baseLower);
	if (LOCKFILES.has(baseLower)) return "lockfile";
	if (file.binary) return "binary";
	if (BINARY_ASSET_EXTENSIONS.has(ext)) return "binary asset";
	if (dirs.some((dir) => SNAPSHOT_DIRS.has(dir)) || ext === "snap" || baseLower.includes(".snapshot."))
		return "snapshot";
	if (ext === "map") return "source map";
	if (/\.min\.(?:css|c?js|mjs)$/.test(baseLower) || /\.bundle\.(?:css|js)$/.test(baseLower)) return "minified";
	if (dirs.some((dir) => VENDORED_DIRS.has(dir))) return "vendored";
	if (dirs.some((dir) => BUILD_DIRS.has(dir))) return "generated";
	if (
		/\.(?:generated|gen)\./.test(baseLower) ||
		/\.(?:pb|pbenum)\.(?:go|ts|js)$/.test(baseLower) ||
		/_pb2(?:_grpc)?\.py$/.test(baseLower) ||
		/\.(?:g|freezed|designer)\.(?:cs|dart)$/.test(baseLower)
	)
		return "generated";
	return undefined;
}

function kindOf(baseLower: string, segments: string[]): FileKind {
	const dirs = segments.slice(0, -1);
	const ext = extensionOf(baseLower);
	const stem = baseLower.slice(0, baseLower.length - (ext === "" ? 0 : ext.length + 1));
	if (
		dirs.some((dir) => TEST_DIRS.has(dir)) ||
		/\.(?:test|spec)\.[a-z0-9]+$/.test(baseLower) ||
		/_(?:test|spec)\.[a-z0-9]+$/.test(baseLower) ||
		/^test_.*\.py$/.test(baseLower)
	)
		return "tests";
	if (
		CONFIG_NAMES.has(baseLower) ||
		baseLower.startsWith(".env.") ||
		/^\..*rc(?:\.[a-z0-9]+)?$/.test(baseLower) ||
		/^(?:babel|eslint|prettier|stylelint|browserslist)rc(?:\.[a-z0-9]+)?$/.test(baseLower) ||
		/\.config\.[a-z0-9]+$/.test(baseLower) ||
		CONFIG_EXTENSIONS.has(ext)
	)
		return "config";
	if (DOC_EXTENSIONS.has(ext) || DOC_NAMES.has(stem) || dirs.some((dir) => DOC_DIRS.has(dir))) return "docs";
	if (SOURCE_EXTENSIONS.has(ext)) return "source";
	return "other";
}

/** Computes one file's triage facts. */
export function analyzeChangedFile(file: FileDiff): ChangedFile {
	const { folder, base, segments } = splitPath(file.name);
	const baseLower = base.toLowerCase();
	const mutedBy = muteReasonOf(file);
	const kind = kindOf(baseLower, segments);
	return {
		file,
		kind,
		rank: KIND_RANK[kind],
		muted: mutedBy !== undefined,
		muteReason: mutedBy,
		changed: file.additions + file.deletions,
		folder,
		base,
	};
}

function compareEntries(a: ChangedFile, b: ChangedFile): number {
	if (a.muted !== b.muted) return a.muted ? 1 : -1;
	if (!a.muted && a.rank !== b.rank) return a.rank - b.rank;
	if (a.changed !== b.changed) return b.changed - a.changed;
	if (a.file.name < b.file.name) return -1;
	if (a.file.name > b.file.name) return 1;
	return 0;
}

function groupOf(folder: string, files: readonly ChangedFile[]): FolderGroup {
	let additions = 0;
	let deletions = 0;
	for (const entry of files) {
		additions += entry.file.additions;
		deletions += entry.file.deletions;
	}
	return { folder, files, count: files.length, additions, deletions, changed: additions + deletions };
}

/** Groups important entries by folder in reading order; root sorts by its path as any other. */
export function groupByFolder(entries: readonly ChangedFile[]): readonly FolderGroup[] {
	const byFolder = new Map<string, ChangedFile[]>();
	for (const entry of entries) {
		if (entry.muted) continue;
		const list = byFolder.get(entry.folder);
		if (list === undefined) byFolder.set(entry.folder, [entry]);
		else list.push(entry);
	}
	const groups = [...byFolder].map(([folder, files]) => groupOf(folder, [...files].sort(compareEntries)));
	groups.sort((a, b) => {
		const bestA = Math.min(...a.files.map((one) => one.rank));
		const bestB = Math.min(...b.files.map((one) => one.rank));
		if (bestA !== bestB) return bestA - bestB;
		if (a.changed !== b.changed) return b.changed - a.changed;
		if (a.folder < b.folder) return -1;
		if (a.folder > b.folder) return 1;
		return 0;
	});
	return groups;
}

/** Classifies, ranks, groups and mutes a thread's changed files. */
export function analyzeChangedFiles(files: readonly FileDiff[]): DiffTriage {
	const entries = files.map(analyzeChangedFile).sort(compareEntries);
	const groups = groupByFolder(entries);
	const skipped = entries.filter((entry) => entry.muted);
	let additions = 0;
	let deletions = 0;
	for (const entry of entries) {
		additions += entry.file.additions;
		deletions += entry.file.deletions;
	}
	return {
		entries,
		groups,
		skipped,
		importantCount: entries.length - skipped.length,
		skippedCount: skipped.length,
		additions,
		deletions,
	};
}

/** The next/previous file in triage order, skipping muted files unless `includeMuted`. No wrap-around. */
export function neighborFile(
	entries: readonly ChangedFile[],
	current: string,
	direction: -1 | 1,
	includeMuted: boolean,
): ChangedFile | undefined {
	const at = entries.findIndex((entry) => entry.file.name === current);
	if (at < 0) return undefined;
	for (let index = at + direction; index >= 0 && index < entries.length; index += direction) {
		const entry = entries[index];
		if (entry !== undefined && (includeMuted || !entry.muted)) return entry;
	}
	return undefined;
}

/** Filters files by path for the file finder, best matches first (blank shows all in triage order). */
export function searchChangedFiles(entries: readonly ChangedFile[], query: string): readonly ChangedFile[] {
	if (query.trim() === "") return entries;
	const scored: { readonly entry: ChangedFile; readonly score: number; readonly order: number }[] = [];
	for (let order = 0; order < entries.length; order++) {
		const entry = entries[order];
		if (entry === undefined) continue;
		const score = rank(entry.file.name, query);
		if (score >= 0) scored.push({ entry, score, order });
	}
	scored.sort((a, b) => a.score - b.score || a.order - b.order);
	return scored.map((one) => one.entry);
}
