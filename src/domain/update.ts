// Release version checks and upgrade instructions, reading the running version directly from `plugin.json`.

import manifest from "../../plugin.json" with { type: "json" };

/** The version currently running, read from `plugin.json` (single source of truth). */
export const VERSION: string = manifest.version;

/** Rocket's install source for `pi-roam plugin install`. */
export const HOME = "git:github.com/AshikNesin/pi-roam-rocket";

/** Where the latest published version is checked: main's `package.json`. */
export const RELEASE = "https://raw.githubusercontent.com/AshikNesin/pi-roam-rocket/main/package.json";

/** Minimum interval between automatic release checks while Rocket is open. */
export const LOOK_EVERY = 10 * 60_000;

/** Subset of Pi Roam's `SourceRow` needed to decide how Rocket can update. */
export type Source = {
	readonly source: string;
	readonly label: string;
	readonly pinned: boolean;
	readonly running: { readonly kind: string } | null;
	readonly plugins: readonly string[];
	readonly update: {
		readonly result: { readonly kind: string; readonly why?: string; readonly needs?: string };
	} | null;
};

/** Upgrade strategy: one-click button through Pi Roam's plugin source, or a CLI command for folder/pinned installs. */
export type Way =
	| { readonly kind: "press"; readonly source: string }
	| { readonly kind: "command"; readonly why: string; readonly command: string };

/** Extracts a `major.minor.patch` version from a `package.json` string. */
export function versionIn(text: string): string | undefined {
	try {
		const { version } = JSON.parse(text) as { version?: unknown };
		return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : undefined;
	} catch {
		return undefined;
	}
}

/** Whether semantic version `one` is strictly newer than `other`. */
export function isNewer(one: string, other: string): boolean {
	const [a, b] = [one, other].map((version) => version.split(".").map(Number)) as [number[], number[]];
	for (let at = 0; at < 3; at++) if (a[at] !== b[at]) return (a[at] ?? 0) > (b[at] ?? 0);
	return false;
}

/** Finds Rocket's own plugin source among Pi Roam's sources. */
export const rocketIn = (sources: readonly Source[]): Source | undefined =>
	sources.find((one) => one.plugins?.includes("rocket"));

/** Decides how this Pi can upgrade Rocket. Folder and pinned installs show the exact CLI command. */
export function wayOf(source: Source | undefined): Way {
	if (source === undefined || source.running?.kind === "dir")
		return {
			kind: "command",
			why: "Rocket runs from a folder here. In that folder:",
			command: "git pull && pi-roam apply",
		};
	if (source.pinned)
		return {
			kind: "command",
			why: "Rocket is installed at a fixed version here. To follow new ones (your tasks stay):",
			command: `pi-roam plugin remove ${source.label} && pi-roam plugin install ${HOME} --yes`,
		};
	return { kind: "press", source: source.source };
}
