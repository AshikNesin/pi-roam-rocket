// What a newer Rocket looks like in Pi Roam's list of plugin sources: found here, shown by the page's Update notice.

/** What the notice reads of a plugin source (Pi Roam's `SourceRow`, the parts used). */
export type Source = {
	readonly source: string;
	readonly plugins: readonly string[];
	readonly state: { readonly kind: string };
	readonly update: { readonly result: { readonly kind: string; readonly to?: unknown } } | null;
};

/** A newer version of a plugin: the source to update and the version's name, as short as it has one. */
export type Newer = { readonly source: string; readonly version: string; readonly working: boolean };

/** How old Pi Roam's last update check may be before an open Rocket asks for another. Its own runs are a day apart. */
export const CHECK_EVERY = 30 * 60_000;

/** Whether to ask for an update check now: the last is old, none is running, and its owner has not turned them off. */
export function checkDue(
	checks: { readonly lastRunAt: number; readonly automatic: boolean; readonly running: boolean },
	now: number,
): boolean {
	return checks.automatic && !checks.running && now - checks.lastRunAt >= CHECK_EVERY;
}

/** The newer `plugin` its source's last check found, among `sources`; none while it runs the newest. */
export function newerOf(sources: readonly Source[], plugin: string): Newer | undefined {
	const source = sources.find((one) => one.plugins?.includes(plugin));
	const result = source?.update?.result;
	if (source === undefined || result?.kind !== "available") return undefined;
	return { source: source.source, version: versionOf(result.to), working: source.state.kind === "working" };
}

/** An artifact's version in a few characters: npm's version, git's tag, else its commit's start; "" for none. */
function versionOf(to: unknown): string {
	if (typeof to !== "object" || to === null) return "";
	const artifact = to as {
		readonly kind?: string;
		readonly version?: string;
		readonly commit?: string;
		readonly ref?: { readonly kind?: string; readonly name?: string };
	};
	if (artifact.kind === "npm") return artifact.version ?? "";
	if (artifact.ref?.kind === "tag") return artifact.ref.name ?? "";
	return (artifact.commit ?? "").slice(0, 7);
}
