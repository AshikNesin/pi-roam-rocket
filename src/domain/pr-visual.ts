// Whether a pull request changes visible UI, and whether its description shows visual proof of the change.
//
// The heuristics are deliberately conservative and readable:
// - UI files are web-facing markup and styles (`.tsx`, `.jsx`, `.vue`, `.svelte`, `.html`, `.css`, `.scss`,
//   `.sass`, `.less`, and Astro) outside docs, screenshots, tests, snapshots, generated/vendored/build output and
//   minified files. Prefer asking for visual proof when a frontend file changes; backend-only changes (plain `.ts`,
//   Go, Python, docs, config, lockfiles) stay untouched.
// - Visual proof is something embedded or linked as media: a Markdown image, an HTML `<img>`/`<video>`/`<source>`,
//   a direct or linked video, a GitHub user attachment/image, or an uploaded asset (such as `uploads.sh`). Words like
//   "screenshot" or a plain URL to a repository file do not count. Fenced and inline code are ignored so examples in a
//   description do not count as proof.

const UI_EXTENSIONS = new Set(["astro", "css", "html", "htm", "jsx", "less", "sass", "scss", "svelte", "tsx", "vue"]);

const IGNORED_DIRS = new Set([
	".cache",
	".next",
	".nuxt",
	".output",
	".pnpm-store",
	".pr",
	".svelte-kit",
	".snapshots",
	".turbo",
	".yarn",
	"__generated__",
	"__mocks__",
	"__snapshots__",
	"__tests__",
	"bower_components",
	"build",
	"coverage",
	"dist",
	"doc",
	"docs",
	"documentation",
	"e2e",
	"gen",
	"generated",
	"node_modules",
	"out",
	"screenshots",
	"spec",
	"specs",
	"storybook-static",
	"target",
	"test",
	"tests",
	"third-party",
	"third_party",
	"vendor",
	"vendors",
]);

const VISUAL_HOSTS = new Set([
	"0x0.st",
	"catbox.moe",
	"giphy.com",
	"imgur.com",
	"loom.com",
	"streamable.com",
	"vimeo.com",
	"youtu.be",
	"youtube.com",
]);

const IMAGE_EXTENSIONS = new Set(["avif", "bmp", "gif", "jpeg", "jpg", "png", "webp"]);
const VIDEO_EXTENSIONS = new Set(["m4v", "mkv", "mov", "mp4", "ogv", "webm"]);

function extensionOf(base: string): string {
	const dot = base.lastIndexOf(".");
	return dot <= 0 ? "" : base.slice(dot + 1);
}

function isTestFile(base: string): boolean {
	return /(?:^|[._-])(?:test|spec)\.[a-z0-9]+$/.test(base) || /^test_[^/]*\.py$/.test(base);
}

function isGeneratedFile(base: string): boolean {
	return (
		/\.(?:generated|gen)\.[a-z0-9]+$/.test(base) ||
		/\.min\.(?:css|js|mjs)$/.test(base) ||
		/\.bundle\.(?:css|js)$/.test(base)
	);
}

function cleanPath(path: string): string {
	return path
		.trim()
		.replaceAll("\\", "/")
		.replace(/^\.?\/+/, "");
}

function isUiPath(path: string): boolean {
	const clean = cleanPath(path);
	if (clean === "") return false;
	const segments = clean.toLowerCase().split("/");
	const base = segments.at(-1) ?? "";
	const dirs = segments.slice(0, -1);
	if (!UI_EXTENSIONS.has(extensionOf(base))) return false;
	if (dirs.some((dir) => IGNORED_DIRS.has(dir))) return false;
	if (isTestFile(base) || isGeneratedFile(base)) return false;
	return true;
}

/** The changed paths that touch visible UI, in their original order (duplicates removed). */
export function uiChangedFiles(paths: readonly string[]): readonly string[] {
	const found: string[] = [];
	const seen = new Set<string>();
	for (const path of paths) {
		if (!isUiPath(path)) continue;
		const normalized = cleanPath(path);
		if (seen.has(normalized)) continue;
		seen.add(normalized);
		found.push(normalized);
	}
	return found;
}

/** Whether any changed path touches visible UI. */
export function isUiChange(paths: readonly string[]): boolean {
	return uiChangedFiles(paths).length > 0;
}

function withoutCode(body: string): string {
	const text = body.replace(/<!--[\s\S]*?-->/g, " ").replace(/\r\n?/g, "\n");
	const lines = text.split("\n");
	const kept: string[] = [];
	let fence: string | undefined;
	for (const line of lines) {
		const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
		if (fence === undefined) {
			if (marker !== undefined) fence = marker;
			else kept.push(line);
			continue;
		}
		if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker)
			fence = undefined;
	}
	return kept.join("\n").replace(/`[^`\n]*`/g, " ");
}

function trimUrl(raw: string): string {
	let url = raw.replace(/[.,;:!?]+$/, "");
	while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
		url = url.slice(0, -1);
		url = url.replace(/[.,;:!?]+$/, "");
	}
	return url;
}

function isVisualAssetUrl(raw: string): boolean {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return false;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return false;
	const host = url.hostname.toLowerCase();
	if (host === "uploads.sh" || host.endsWith(".uploads.sh")) return true;
	if (host === "github.com" || host === "www.github.com") {
		const path = url.pathname;
		if (/^\/user-attachments\/(?:assets|files)\//i.test(path)) return true;
		if (/^\/[^/]+\/[^/]+\/assets\/\d+\//i.test(path)) return true;
		return false;
	}
	if (host === "user-images.githubusercontent.com" || host === "private-user-images.githubusercontent.com")
		return true;
	if (host.endsWith(".githubusercontent.com")) return false;
	for (const known of VISUAL_HOSTS) {
		if (host === known || host.endsWith(`.${known}`)) return true;
	}
	const ext = extensionOf(url.pathname.toLowerCase());
	return IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext);
}

function hasMediaAttribute(attrs: string): boolean {
	return /\b(?:src|srcset)\s*=\s*(?:"[^"]+"|'[^']+'|[^\s>]+)/i.test(attrs);
}

/** Actual visual media references found in a pull request description. */
export function visualMediaIn(body: string): readonly string[] {
	if (body.trim() === "") return [];
	const text = withoutCode(body);
	const found: string[] = [];
	const add = (one: string) => {
		const clean = one.trim();
		if (clean !== "") found.push(clean);
	};

	for (const match of text.matchAll(/!\[[^\]\n]*\]\(\s*<?([^)\s>]+)[^)]*\)?/g)) add(match[0]);
	for (const match of text.matchAll(/<(?:img|video|source)\b([^>]*)>/gi)) {
		const tag = /^<(\w+)/.exec(match[0])?.[1]?.toLowerCase() ?? "";
		if ((tag === "img" || tag === "video" || tag === "source") && hasMediaAttribute(match[1] ?? "")) add(match[0]);
	}

	const references = new Map<string, string>();
	for (const match of text.matchAll(/^ {0,3}\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?[^\n]*$/gm)) {
		references.set(match[1]!.trim().toLowerCase(), match[2]!);
	}
	for (const match of text.matchAll(/!\[([^\]\n]*)\]\[([^\]\n]*)\]/g)) {
		const key = (match[2]!.trim() || match[1]!.trim()).toLowerCase();
		if (references.has(key)) add(match[0]);
	}

	for (const match of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)) {
		const url = trimUrl(match[0]);
		if (isVisualAssetUrl(url)) add(url);
	}

	return [...new Set(found)];
}

/** Whether a pull request description includes visual proof (screenshots or a video). */
export function hasVisualMedia(body: string): boolean {
	return visualMediaIn(body).length > 0;
}
