// Pure checks for visual proof in pull requests: which changed files are UI/visible, and whether a pull request
// description embeds screenshots or a recording.

const UI_EXTENSIONS: ReadonlySet<string> = new Set([
	".tsx",
	".jsx",
	".vue",
	".svelte",
	".html",
	".htm",
	".css",
	".scss",
	".sass",
	".less",
	".styl",
]);

const FRONTEND_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".js", ".mjs", ".cjs", ".mts", ".cts"]);

const FRONTEND_DIRS: ReadonlySet<string> = new Set([
	"web",
	"frontend",
	"client",
	"ui",
	"components",
	"pages",
	"views",
	"screens",
	"layouts",
	"styles",
]);

const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([
	"node_modules",
	"dist",
	"build",
	"coverage",
	"vendor",
	"test",
	"tests",
	"__tests__",
	"__snapshots__",
	"__mocks__",
	"fixtures",
	"__fixtures__",
	"docs",
]);

const IGNORED_FILE = /(?:^|\/)(?:[^/]+\.)?(?:test|spec|stories|story)\.[^/]+$|\/__snapshots__\/|\.d\.ts$/i;

function cleanPath(file: string): string {
	return file.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

/** Whether `file` is a UI or otherwise visible front-end file whose change should be shown in a pull request. */
export function isUiFile(file: string): boolean {
	const clean = cleanPath(file);
	if (clean === "" || IGNORED_FILE.test(clean)) return false;
	const segments = clean.toLowerCase().split("/");
	const dirs = segments.slice(0, -1);
	if (dirs.some((one) => IGNORED_SEGMENTS.has(one))) return false;
	const name = segments.at(-1) ?? "";
	const dot = name.lastIndexOf(".");
	const extension = dot === -1 ? "" : name.slice(dot);
	if (UI_EXTENSIONS.has(extension)) return true;
	return FRONTEND_EXTENSIONS.has(extension) && dirs.some((one) => FRONTEND_DIRS.has(one));
}

/** The UI/visible files among `files`, each once, in their original order. */
export function uiFilesIn(files: readonly string[]): string[] {
	const seen = new Set<string>();
	for (const file of files) {
		const clean = cleanPath(file);
		if (clean !== "" && isUiFile(clean)) seen.add(clean);
	}
	return [...seen];
}

const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]+\)/i;
const HTML_MEDIA = /<(?:img|video|source|picture)\b[^>]*>/i;
const ATTACHMENT_LINK =
	/(?:https?:\/\/)?github\.com\/user-attachments\/(?:assets|files)\/[^\s)"'<>]+|https?:\/\/(?:user-images|private-user-images)\.githubusercontent\.com\/[^\s)"'<>]+|https?:\/\/github\.com\/[^/\s)]+\/[^/\s)]+\/assets\/\d+/i;
const MEDIA_URL =
	/https?:\/\/[^\s)"'<>]+\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico|mp4|m4v|mov|webm)(?:[?#][^\s)"'<>]*)?/i;

/** Whether a pull request description embeds or links a screenshot, image or video. */
export function hasVisualMedia(body: string): boolean {
	if (body.trim() === "") return false;
	return MARKDOWN_IMAGE.test(body) || HTML_MEDIA.test(body) || ATTACHMENT_LINK.test(body) || MEDIA_URL.test(body);
}

/** The UI files `files` touches when `body` has no visual media; empty when the description passes or no UI changed. */
export function missingVisualProof(files: readonly string[], body: string): string[] {
	const ui = uiFilesIn(files);
	return ui.length > 0 && !hasVisualMedia(body) ? ui : [];
}

/** What a thread is told when its UI pull request has no screenshot or video in its description. */
export function missingVisualProofMessage(files: readonly string[], url: string): string {
	const shown = files.slice(0, 5).join(", ");
	const more = files.length > 5 ? ` and ${files.length - 5} more` : "";
	const target = url === "" ? "" : ` ${url}`;
	return `This pull request changes UI files (${shown}${more}) but its description has no embedded screenshots or video. Add before/after screenshots to the pull request description (and a short screen recording if interaction, motion or layout flow matters) with \`gh pr edit${target} --attach <file>\` or \`uploads.sh <file>\`, then report again.`;
}
