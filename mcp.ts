/**
 * Rocket as an MCP server: the HTTP API's operations as tools, over MCP's streamable HTTP transport without sessions
 * (one JSON-RPC message in a POST, its answer as JSON). The same API keys let a client in.
 */

/** An operation of the API, by name: what HTTP's endpoints and MCP's tools both run. */
export type Operation =
	| "tasks.list"
	| "tasks.get"
	| "tasks.start"
	| "tasks.reply"
	| "tasks.merge"
	| "tasks.stop"
	| "stats"
	| "automations.list"
	| "automations.run"
	| "projects.list"
	| "projects.set";

type Shape = Readonly<Record<string, { readonly type: "string" | "boolean"; readonly description: string }>>;
type Tool = {
	readonly name: string;
	readonly does: Operation;
	readonly scope: "read" | "write";
	readonly description: string;
	readonly properties: Shape;
	readonly required: readonly string[];
};

const ID = { id: { type: "string", description: "The task's id, as list_tasks gives it." } } as const;

/** The tools, in the order a client lists them. */
export const TOOLS: readonly Tool[] = [
	{
		name: "list_tasks",
		does: "tasks.list",
		scope: "read",
		description:
			"Lists Rocket's tasks, newest first, with their status, pull request and what each last said. `waiting: true` means a task is waiting on a person's answer.",
		properties: {
			repository: { type: "string", description: 'Only this project\'s tasks (owner/name; "" for Scratch).' },
		},
		required: [],
	},
	{
		name: "get_task",
		does: "tasks.get",
		scope: "read",
		description:
			"Reads one task: its goal, status, pull request, cost, what it last said, and its proof: what the builder and each reviewer checked and saw, and the pull request's checks.",
		properties: ID,
		required: ["id"],
	},
	{
		name: "start_task",
		does: "tasks.start",
		scope: "write",
		description:
			"Starts a task. By default an agent builds the goal in the repository, opens a pull request, a second agent reviews it, and a person merges. With `quick: true` the agent just does the small thing and comes back, with no review and nothing to merge; the repository is then optional.",
		properties: {
			goal: { type: "string", description: "What should be true when it is done." },
			repository: { type: "string", description: "The GitHub repository, as owner/name." },
			quick: { type: "boolean", description: "A small thing done directly, with no review and no merge." },
		},
		required: ["goal"],
	},
	{
		name: "reply_to_task",
		does: "tasks.reply",
		scope: "write",
		description: "Answers a task that is waiting on a person, or tells a working one something more. It carries on.",
		properties: { ...ID, text: { type: "string", description: "What to tell its agent." } },
		required: ["id", "text"],
	},
	{
		name: "merge_task",
		does: "tasks.merge",
		scope: "write",
		description: "Merges a reviewed task's pull request. For a quick task: closes it as done.",
		properties: ID,
		required: ["id"],
	},
	{
		name: "stop_task",
		does: "tasks.stop",
		scope: "write",
		description: "Stops a task's agents. A reply starts it again.",
		properties: ID,
		required: ["id"],
	},
	{
		name: "get_stats",
		does: "stats",
		scope: "read",
		description: "What Rocket did and spent: tasks started and merged, how many passed review first time, cost.",
		properties: {},
		required: [],
	},
	{
		name: "list_projects",
		does: "projects.list",
		scope: "read",
		description: "Lists the projects (repositories worked in, and Scratch) with their standing instructions.",
		properties: {},
		required: [],
	},
	{
		name: "set_project_instructions",
		does: "projects.set",
		scope: "write",
		description:
			"Sets the standing instructions every new task in a project is given besides its goal. Empty instructions remove them.",
		properties: {
			repository: { type: "string", description: 'The project, as owner/name ("" for Scratch).' },
			instructions: { type: "string", description: "The instructions, at most 16,000 characters." },
		},
		required: ["repository", "instructions"],
	},
	{
		name: "list_automations",
		does: "automations.list",
		scope: "read",
		description: "Lists the automations: goals that start a task on a schedule.",
		properties: {},
		required: [],
	},
	{
		name: "run_automation",
		does: "automations.run",
		scope: "write",
		description: "Starts an automation's task now.",
		properties: { id: { type: "string", description: "The automation's id, as list_automations gives it." } },
		required: ["id"],
	},
];

/** The protocol versions answered; the newest is offered to a client that asks for another. */
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type Message = {
	readonly jsonrpc?: unknown;
	readonly id?: unknown;
	readonly method?: unknown;
	readonly params?: unknown;
};
/** A JSON-RPC answer, or null for a notification, which gets none. */
export type Reply = Record<string, unknown> | null;

/**
 * Answers one JSON-RPC message. `run` does a tool's operation and gives its data, or throws with what went wrong; a
 * `read` key is refused the tools that write.
 */
export async function answerMcp(
	message: unknown,
	scope: "read" | "write",
	version: string,
	run: (does: Operation, args: Record<string, unknown>) => Promise<unknown>,
): Promise<Reply> {
	const { id, method, params } = (message ?? {}) as Message;
	const fail = (code: number, text: string): Reply => ({
		jsonrpc: "2.0",
		id: id ?? null,
		error: { code, message: text },
	});
	if (typeof method !== "string") return fail(-32600, "Not a JSON-RPC request.");
	// A notification (no id) is taken and not answered.
	if (id === undefined || id === null) return null;
	const done = (result: unknown): Reply => ({ jsonrpc: "2.0", id, result });
	const given = (params ?? {}) as { protocolVersion?: unknown; name?: unknown; arguments?: unknown };
	switch (method) {
		case "initialize":
			return done({
				protocolVersion: VERSIONS.includes(given.protocolVersion as string) ? given.protocolVersion : VERSIONS[0],
				capabilities: { tools: {} },
				serverInfo: { name: "rocket", title: "Rocket", version },
				instructions:
					"Rocket builds software changes with agents. Start a task with a goal; list or read tasks to follow it; reply to one that is waiting; merge one that is ready.",
			});
		case "ping":
			return done({});
		case "tools/list":
			return done({
				tools: TOOLS.map((tool) => ({
					name: tool.name,
					description: tool.description,
					inputSchema: { type: "object", properties: tool.properties, required: tool.required },
					annotations: { readOnlyHint: tool.scope === "read" },
				})),
			});
		case "tools/call": {
			const tool = TOOLS.find((one) => one.name === given.name);
			if (tool === undefined) return fail(-32602, `Unknown tool: ${String(given.name)}`);
			const said = (text: string, isError: boolean) => done({ content: [{ type: "text", text }], isError });
			if (tool.scope === "write" && scope !== "write")
				return said("This API key only reads. Make one that can write.", true);
			const args = (given.arguments ?? {}) as Record<string, unknown>;
			const missing = tool.required.filter((name) => args[name] === undefined);
			if (missing.length > 0) return said(`Missing: ${missing.join(", ")}`, true);
			try {
				return said(JSON.stringify(await run(tool.does, args), null, 2), false);
			} catch (error) {
				return said(error instanceof Error ? error.message : "It failed.", true);
			}
		}
		default:
			return fail(-32601, `Method not found: ${method}`);
	}
}
