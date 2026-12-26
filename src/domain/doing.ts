// Summarizes a session's latest model response into a short live status line (tool call or opening sentence).

type Part =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "toolCall"; readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }
	| { readonly type: string };

const VERBS: readonly (readonly [RegExp, string])[] = [
	[/bash|shell|exec|command|terminal/i, "Running"],
	[/read|view|cat|open/i, "Reading"],
	[/edit|write|patch|replace|create/i, "Editing"],
	[/grep|search|find|glob|list|ls/i, "Searching"],
	[/fetch|web|http|browse/i, "Fetching"],
];
const ARGUMENTS = ["command", "cmd", "path", "file_path", "filePath", "file", "pattern", "query", "url"] as const;

const brief = (text: string, most: number): string => {
	const line = text.trim().split("\n")[0]!.trim();
	return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};

/** Short human summary of what a response is doing; empty string when nothing meaningful is present. */
export function doingOf(parts: readonly Part[]): string {
	const call = parts.findLast(
		(part): part is Extract<Part, { type: "toolCall" }> => part.type === "toolCall" && "name" in part,
	);
	if (call !== undefined) {
		if (call.name === "rocket__task__done") return "Handing the pull request over for review";
		if (call.name === "rocket__task__review") return "Giving its verdict";
		const verb = VERBS.find(([names]) => names.test(call.name))?.[1];
		const given = ARGUMENTS.map((key) => call.arguments[key]).find(
			(value) => typeof value === "string" && value !== "",
		);
		const what = typeof given === "string" ? brief(given, 120) : "";
		if (verb !== undefined) return what === "" ? `${verb}…` : `${verb} ${what}`;
		return what === "" ? `Using ${call.name}` : `${call.name}: ${what}`;
	}
	const said = parts.map((part) => ("text" in part && part.type === "text" ? part.text : "")).join("");
	return brief(said, 140);
}
