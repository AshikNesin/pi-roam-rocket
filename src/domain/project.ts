// Pure project logic: what the coordinator is told when a thread reports, what is offered next, and how a thread's
// place in the list is worded. No I/O, so the server, the worker and the page share it.

import type {
	Changes,
	Note,
	Preset,
	Suggestion,
	ThreadFields,
	ThreadHow,
	ThreadStatus,
	Workflow,
} from "../project-contract.ts";
import { ago, pullOf } from "./readable.ts";
import { plain } from "./words.ts";

/** The workflows by name; `direct` is what a project starts with. */
export const WORKFLOWS: Readonly<Record<Preset, Workflow>> = {
	direct: { pullRequest: false, review: false, proof: false, merge: "ask" },
	"pull-request": { pullRequest: true, review: false, proof: false, merge: "ask" },
	reviewed: { pullRequest: true, review: true, proof: true, merge: "ask" },
	yolo: { pullRequest: true, review: true, proof: true, merge: "auto" },
};

/** `workflow` as it can be followed: a review, and merging by itself, need the pull request. */
export function soundWorkflow(workflow: Workflow): Workflow {
	return workflow.pullRequest ? workflow : { ...workflow, review: false, merge: "ask" };
}

/** The preset `workflow` matches exactly, merge rule included; undefined for one put together by hand. */
export function presetOf({ pullRequest, review, proof, merge }: Workflow): Preset | undefined {
	return (Object.keys(WORKFLOWS) as Preset[]).find((name) => {
		const one = WORKFLOWS[name];
		return one.pullRequest === pullRequest && one.review === review && one.proof === proof && one.merge === merge;
	});
}

/** The project's notes as every session of it is told them: their titles, the newest first, within `max` characters. */
export function memoryIndex(notes: readonly Note[], max = 2_000): string {
	const lines: string[] = [];
	let length = 0;
	for (const note of [...notes].reverse()) {
		const line = `- ${note.title} (${note.id})`;
		if (length + line.length > max) {
			lines.push(`- and ${notes.length - lines.length} older`);
			break;
		}
		lines.push(line);
		length += line.length + 1;
	}
	return lines.join("\n");
}

export const NO_CHANGES: Changes = { files: 0, added: 0, removed: 0 };

/** "3 files, +20 −4"; "" when nothing changed. */
export function changesText({ files, added, removed }: Changes): string {
	if (files === 0) return "";
	return `${files} ${files === 1 ? "file" : "files"}, +${added} −${removed}`;
}

/** Counts a `git diff --numstat` output; binary files count as changed with no lines. */
export function countChanges(numstat: string): Changes {
	let files = 0;
	let added = 0;
	let removed = 0;
	for (const line of numstat.split("\n")) {
		const found = /^(\d+|-)\t(\d+|-)\t/.exec(line);
		if (found === null) continue;
		files++;
		added += found[1] === "-" ? 0 : Number(found[1]);
		removed += found[2] === "-" ? 0 : Number(found[2]);
	}
	return { files, added, removed };
}

type Reported = Pick<ThreadFields, "title" | "type" | "status" | "report" | "changes" | "pr"> & {
	readonly id: string;
	readonly merged?: boolean;
	/** The titles of what it noted for the project this time. */
	readonly learned?: readonly string[];
};

/** What the coordinator reads when a thread's turn ends. */
export function reportText(thread: Reported): string {
	const how =
		thread.status === "needs"
			? "needs something before it can go on"
			: thread.type === "research"
				? "finished its research"
				: "is done";
	const facts = [
		thread.pr !== "" ? `Pull request${thread.merged === true ? " (merged)" : ""}: ${thread.pr}` : "",
		thread.changes.files > 0
			? `Changed ${changesText(thread.changes)}${thread.pr === "" ? ". The changes are only in the thread's own copy of the repository: nothing is pushed." : ""}`
			: "",
		thread.learned !== undefined && thread.learned.length > 0
			? `Noted for the project: ${thread.learned.join("; ")}`
			: "",
	].filter((line) => line !== "");
	return [
		`Thread "${thread.title}" (${thread.id}) ${how}.`,
		...facts,
		"",
		"Its report:",
		thread.report.trim() || "(it said nothing)",
	].join("\n");
}

/**
 * What the coordinator reads when a thread's pull request was merged by its person, or on GitHub. With the start of its
 * report: merged right after a review, the thread had not reported yet, and does not any more.
 */
export function mergedText(thread: Pick<ThreadFields, "title" | "pr" | "report"> & { readonly id: string }): string {
	const report = thread.report.trim();
	return [
		`The pull request of thread "${thread.title}" (${thread.id}) was merged by your person: ${thread.pr}`,
		"The thread is put away. Say something only if this leaves something to do.",
		...(report === "" ? [] : ["", "Its last report:", report.length > 600 ? `${report.slice(0, 600)}…` : report]),
	].join("\n");
}

/** What a person is likely to want next of a thread that just reported; the coordinator may offer better. */
export function suggestionsFor(thread: Reported): Suggestion[] {
	if (thread.status !== "done" || thread.merged === true) return [];
	const about = { thread: thread.id, title: thread.title };
	const make = (id: string, label: string, prompt: string): Suggestion => ({
		id: `${thread.id}:${id}`,
		label,
		prompt,
		...about,
	});
	const pull = pullOf(thread.pr);
	if (pull !== undefined)
		return [
			make("merge", `Merge #${pull}`, `Merge pull request ${thread.pr} from the thread "${thread.title}".`),
			make("explain", "Walk me through it", `Walk me through what pull request ${thread.pr} changes, and why.`),
		];
	if (thread.type === "work" && thread.changes.files > 0)
		return [
			make("pr", "Open a pull request", `Open a pull request with the changes from the thread "${thread.title}".`),
			make(
				"push",
				"Push to the main branch",
				`Commit the changes from the thread "${thread.title}" and push them straight to the main branch.`,
			),
			make("explain", "Walk me through it", `Walk me through what the thread "${thread.title}" changed, and why.`),
		];
	if (thread.type === "research")
		return [make("act", "Act on it", `Start on what the research "${thread.title}" recommends.`)];
	return [];
}

/** `fresh` first, then what is still offered about other threads; at most `max`. */
export function mergeSuggestions(
	fresh: readonly Suggestion[],
	offered: readonly Suggestion[],
	max: number,
): Suggestion[] {
	const about = new Set(fresh.map((one) => one.thread));
	return [...fresh, ...offered.filter((one) => !about.has(one.thread))].slice(0, max);
}

/** Whether the newest message of a request is a person's own (Pi Roam puts the sender's block first). */
export function fromPerson(text: string): boolean {
	return /^\s*<sender kind="person"/.test(text);
}

export type ThreadGroupName = "needs" | "working" | "done" | "resolved";

const GROUPS: readonly {
	readonly name: ThreadGroupName;
	readonly title: string;
	readonly has: readonly ThreadStatus[];
}[] = [
	{ name: "needs", title: "Needs you", has: ["needs"] },
	{ name: "working", title: "Working", has: ["working"] },
	{ name: "done", title: "Done", has: ["done", "stopped"] },
	{ name: "resolved", title: "Resolved", has: ["resolved"] },
];

/** A project's threads in their groups, newest first in each, empty groups left out. */
export function threadGroups<T extends Pick<ThreadFields, "status" | "updatedAt">>(threads: readonly T[]) {
	return GROUPS.map(({ name, title, has }) => ({
		name,
		title,
		threads: threads.filter((one) => has.includes(one.status)).sort((a, b) => b.updatedAt - a.updatedAt),
	})).filter((group) => group.threads.length > 0);
}

/** The one line under a thread's title: what it does now, else the start of its report. */
export function threadLine(
	thread: Pick<ThreadFields, "status" | "doing" | "report"> & Partial<Pick<ThreadHow, "stage" | "round">>,
): string {
	if (thread.stage === "reviewing") return (thread.round ?? 1) > 1 ? `In review · round ${thread.round}` : "In review";
	if (thread.status === "working") return thread.doing !== "" ? thread.doing : "Starting…";
	const first = plain(thread.report)
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line !== "");
	if (first !== undefined) return first;
	return thread.status === "stopped" ? "Stopped" : "";
}

/** "2 working · 1 needs you", or when it was last active. */
export function projectLine(
	threads: readonly Pick<ThreadFields, "status">[],
	activityAt: number,
	now = Date.now(),
): string {
	const working = threads.filter((one) => one.status === "working").length;
	const needs = threads.filter((one) => one.status === "needs").length;
	const parts = [
		working > 0 ? `${working} working` : "",
		needs > 0 ? `${needs} ${needs === 1 ? "needs" : "need"} you` : "",
	].filter((part) => part !== "");
	if (parts.length > 0) return parts.join(" · ");
	const age = ago(activityAt, now);
	return age === "now" ? "Active now" : `Active ${age} ago`;
}
