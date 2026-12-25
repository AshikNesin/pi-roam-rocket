// Which Rocket runs, which one is out, and how this Pi gets it: its own plugin source updates it, else a command does.

/** The version that runs, as `plugin.json` has it (a test keeps the two the same). */
export const VERSION = "2.18.0";

/** Rocket's source, as `pi-roam plugin install` takes it. */
export const HOME = "git:github.com/AshikNesin/pi-roam-rocket";

/** Where the version that is out is read: main's `package.json`. */
export const RELEASE = "https://raw.githubusercontent.com/AshikNesin/pi-roam-rocket/main/package.json";

/** How long an open Rocket goes before it looks again. */
export const LOOK_EVERY = 10 * 60_000;

/** What is read of a plugin source (Pi Roam's `SourceRow`, the parts used). */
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

/** How this Pi gets a newer Rocket: `press`, through its source; else `command`, what to run on the Pi's machine. */
export type Way =
	| { readonly kind: "press"; readonly source: string }
	| { readonly kind: "command"; readonly why: string; readonly command: string };

/** The version written in a `package.json`; undefined when it has none of the shape 1.2.3. */
export function versionIn(text: string): string | undefined {
	try {
		const { version } = JSON.parse(text) as { version?: unknown };
		return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : undefined;
	} catch {
		return undefined;
	}
}

/** Whether version `one` comes after `other`. */
export function isNewer(one: string, other: string): boolean {
	const [a, b] = [one, other].map((version) => version.split(".").map(Number)) as [number[], number[]];
	for (let at = 0; at < 3; at++) if (a[at] !== b[at]) return (a[at] ?? 0) > (b[at] ?? 0);
	return false;
}

/** Rocket's own plugin source among `sources`. */
export const rocketIn = (sources: readonly Source[]): Source | undefined =>
	sources.find((one) => one.plugins?.includes("rocket"));

/** How `source`, the one Rocket runs from, gets a newer one. Pi Roam updates no pinned source and no folder. */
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
