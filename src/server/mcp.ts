// Rocket's MCP server: exposes the HTTP API operations as MCP tools over streamable HTTP (stateless JSON-RPC per POST),
// authenticated with the same Bearer API keys.

/** Operations shared between the HTTP v1 endpoints and MCP tools. */
export type Operation =
	| "stats"
	| "projects.list"
	| "projects.create"
	| "projects.message"
	| "projects.threads.list"
	| "projects.threads.start"
	| "threads.list"
	| "threads.start";

type Shape = Readonly<Record<string, { readonly type: "string" | "boolean"; readonly description: string }>>;
type Tool = {
	readonly name: string;
	readonly does: Operation;
	readonly scope: "read" | "write";
	readonly description: string;
	readonly properties: Shape;
	readonly required: readonly string[];
};

/** MCP tools in the order advertised to clients. */
export const TOOLS: readonly Tool[] = [
	{
		name: "get_stats",
		does: "stats",
		scope: "read",
		description:
			"What Rocket did and spent, counted from every project's threads: started and merged, how many passed review first time, cost.",
		properties: {},
		required: [],
	},
	{
		name: "list_projects",
		does: "projects.list",
		scope: "read",
		description: "Lists Rocket's projects: id, name, repositories, workflow, and recent activity.",
		properties: {},
		required: [],
	},
	{
		name: "create_project",
		does: "projects.create",
		scope: "write",
		description: "Creates a new project with a coordinator session.",
		properties: {
			name: { type: "string", description: "The project's name." },
			repository: { type: "string", description: "Optional primary repository, as owner/name." },
			instructions: { type: "string", description: "Optional standing instructions for the project." },
		},
		required: ["name"],
	},
	{
		name: "message_project",
		does: "projects.message",
		scope: "write",
		description: "Sends a message to a project's coordinator.",
		properties: {
			id: { type: "string", description: "The project's id, as list_projects gives it." },
			text: { type: "string", description: "The message to send to the coordinator." },
		},
		required: ["id", "text"],
	},
	{
		name: "list_project_threads",
		does: "projects.threads.list",
		scope: "read",
		description: "Lists threads in a project, newest first.",
		properties: { id: { type: "string", description: "The project's id, as list_projects gives it." } },
		required: ["id"],
	},
	{
		name: "start_project_thread",
		does: "projects.threads.start",
		scope: "write",
		description: "Starts a background thread in a project.",
		properties: {
			id: { type: "string", description: "The project's id, as list_projects gives it." },
			title: { type: "string", description: "Short title for the thread." },
			brief: { type: "string", description: "Self-contained brief for the thread." },
			repository: { type: "string", description: "Optional owner/name repository override." },
		},
		required: ["id", "title", "brief"],
	},
	{
		name: "start_thread",
		does: "threads.start",
		scope: "write",
		description:
			"Starts a background thread without a project of its own: it goes to the quick project, made the first time. Name a project to start it there instead.",
		properties: {
			brief: {
				type: "string",
				description: "What to do, self-contained. Its first line is the title when none is given.",
			},
			title: { type: "string", description: "Short title for the thread; the brief's first line when left out." },
			repository: { type: "string", description: "Optional owner/name repository to work in." },
			project: { type: "string", description: "Optional project's id, as list_projects gives it." },
		},
		required: ["brief"],
	},
	{
		name: "list_threads",
		does: "threads.list",
		scope: "read",
		description: "Lists threads across every project, newest first, each with its project.",
		properties: {},
		required: [],
	},
];

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type Message = {
	readonly jsonrpc?: unknown;
	readonly id?: unknown;
	readonly method?: unknown;
	readonly params?: unknown;
};

/** A JSON-RPC response object, or `null` for notifications. */
export type Reply = Record<string, unknown> | null;

/** Handles a single JSON-RPC MCP message against `run`, enforcing `scope`. */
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
					"Rocket runs projects, each one a coordinator you talk to. List projects, start a thread with a self-contained brief (in a project, or in the quick project when none is named), write to a coordinator, and read threads to follow what became of the work.",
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
