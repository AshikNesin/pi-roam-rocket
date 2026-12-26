// How a repository, a thread's goal and a moment are put into words: normalization, a first line as a title, and
// relative time. Shared by the server, the worker and every page.

/** Normalizes a repository input (`owner/name` or GitHub URL) to `owner/name`; returns `undefined` if invalid. */
export function repositoryOf(given: string): string | undefined {
	const repository = given
		.trim()
		.replace(/^https?:\/\/github\.com\//, "")
		.replace(/(\.git|\/)$/, "");
	return /^[\w.-]+\/[\w.-]+$/.test(repository) ? repository : undefined;
}

/** First line of a goal, used as a thread's title and its session's name. */
export const titleOf = (goal: string): string => goal.trim().split("\n")[0] ?? "";

/** A thread's title from what its person wrote: the first line, cut short at a word; "Quick task" when nothing. */
export const quickTitle = (text: string): string => {
	const first = titleOf(text).trim();
	if (first === "") return "Quick task";
	if (first.length <= 80) return first;
	const cut = first.slice(0, 80);
	const word = cut.lastIndexOf(" ");
	return `${(word > 40 ? cut.slice(0, word) : cut).trimEnd()}…`;
};

/** Short repository name (`shop` for `acme/shop`, `Scratch` for `""`). */
export const nameOf = (repository: string): string =>
	repository === "" ? "Scratch" : (repository.split("/")[1] ?? repository);

/** Pull request number extracted from its URL, if present. */
export const pullOf = (pr: string): string | undefined => /\/pull\/(\d+)/.exec(pr)?.[1];

/** Compact relative age: "now", "5m", "3h", "2d". */
export function ago(at: number, now = Date.now()): string {
	const minutes = Math.max(0, Math.round((now - at) / 60_000));
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
	return `${Math.round(minutes / (60 * 24))}d`;
}
