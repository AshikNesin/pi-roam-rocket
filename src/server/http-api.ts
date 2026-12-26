// Rocket's HTTP v1 API and MCP endpoint (`/x/rocket/v1/*`): projects, threads (in one, or the quick project), stats,
// to an API key.

import {
	type Context,
	contribute,
	type FacetHost,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { quickTitle } from "../domain/readable.ts";
import { statsOf } from "../domain/stats.ts";
import { VERSION } from "../domain/update.ts";
import { rocketPlugin } from "../plugin.ts";
import { answerMcp, type Operation } from "./mcp.ts";
import {
	createProject,
	listProjects,
	listProjectThreads,
	listThreads,
	messageProjectCoordinator,
	startThreadAnywhere,
	threadStats,
} from "./projects.ts";
import { placeOf, RocketStore } from "./store.ts";

/** Every endpoint: its method, its pattern, and the scope a key needs. */
const ENDPOINTS = [
	["POST", "/mcp", "read"],
	["GET", "/stats", "read"],
	["GET", "/threads", "read"],
	["POST", "/threads", "write"],
	["GET", "/projects", "read"],
	["POST", "/projects", "write"],
	["POST", "/projects/:id/message", "write"],
	["GET", "/projects/:id/threads", "read"],
	["POST", "/projects/:id/threads", "write"],
] as const;

function jsonAnswer(status: number, value: unknown): HttpResponse {
	return {
		kind: "json",
		status,
		headers: { "cache-control": "no-store" },
		value: value as never,
	};
}

const refuseHttp = (status: number, code: string, message: string) => jsonAnswer(status, { error: { code, message } });

export function serveHttpApi(host: FacetHost<PiRoamPrincipal>, apiBase: string): void {
	contribute(host, rocketPlugin.id("http-v1"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(RocketStore, {});

		const handler = async (request: HttpRequest, ctx: Context): Promise<HttpResponse> => {
			const site = request.headers.get("sec-fetch-site");
			if (site !== null && site !== "same-origin" && site !== "none")
				return refuseHttp(403, "cross_site", "Rocket's API is not for other sites' pages.");
			const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
			if (token === undefined) return refuseHttp(401, "no_key", "Send an API key as Authorization: Bearer <key>.");
			const key = await store.verify({ token }, ctx);
			if (!key.ok) return refuseHttp(401, "bad_key", "That API key is unknown or was removed.");

			const path = (request.params["*"] ?? "").split("/").filter((part) => part !== "");
			const route = `${request.method.toUpperCase()} /${path.map((part, at) => (at === 1 ? ":id" : part)).join("/")}`;
			const known = ENDPOINTS.find(([method, pattern]) => `${method} ${pattern}` === route);
			if (known === undefined)
				return refuseHttp(404, "not_found", `No such endpoint: ${request.method} /${path.join("/")}`);
			if (known[2] === "write" && key.scope !== "write")
				return refuseHttp(403, "read_only", "This key only reads. Make one that can write.");

			const text = (value: unknown) => (typeof value === "string" ? value : "");

			const run = (does: Operation, args: Record<string, unknown>): Promise<unknown> =>
				runtime.value.host.root(async (root): Promise<unknown> => {
					const workspace = await placeOf(root, key.workspace);
					// REST names the project in its path, which `args` is given; MCP's tools name it in their arguments.
					const id = text(args.id);
					switch (does) {
						case "stats":
							return statsOf(await threadStats(root, workspace), Date.now());
						case "projects.list": {
							const all = await listProjects(root, workspace);
							return all.map((one) => ({
								id: one.space,
								name: one.name,
								icon: one.fields.icon,
								color: one.fields.color,
								repositories: one.fields.repositories,
								workflow: one.fields.workflow,
								connections: one.fields.connections,
								activityAt: one.fields.activityAt,
								createdAt: one.fields.createdAt,
							}));
						}
						case "projects.create": {
							const name = text(args.name).trim();
							if (name === "") throw invalid("args", "rocket: give { name }");
							const repos = Array.isArray(args.repositories)
								? args.repositories.filter((r): r is string => typeof r === "string")
								: typeof args.repository === "string" && args.repository.trim() !== ""
									? [args.repository.trim()]
									: [];
							const made = await createProject(
								root,
								workspace,
								name,
								{
									...(repos.length > 0 ? { repositories: repos } : {}),
									...(typeof args.instructions === "string" ? { instructions: args.instructions } : {}),
								},
								key.owner as PersonId,
							);
							return {
								id: made.space,
								name: made.name,
								repositories: made.fields.repositories,
								workflow: made.fields.workflow,
								createdAt: made.fields.createdAt,
							};
						}
						case "projects.message": {
							if (id === "" || text(args.text).trim() === "") throw invalid("args", "rocket: give { id, text }");
							return messageProjectCoordinator(root, id as WorkspaceId, text(args.text), key.owner as PersonId);
						}
						case "projects.threads.list": {
							// No project named: every project's threads.
							if (id === "") return listThreads(root, workspace);
							return listProjectThreads(root, id as WorkspaceId);
						}
						case "projects.threads.start":
						case "threads.start": {
							const brief = text(args.brief).trim();
							if (brief === "") throw invalid("args", "rocket: give { brief }");
							const title = text(args.title).trim() || quickTitle(brief);
							const repositories = Array.isArray(args.repositories)
								? args.repositories.filter((r): r is string => typeof r === "string")
								: undefined;
							return startThreadAnywhere(
								root,
								workspace,
								{
									title,
									brief,
									...(args.type === "research" ? { type: "research" } : {}),
									...(typeof args.repository === "string" ? { repository: args.repository } : {}),
									...(repositories !== undefined ? { repositories } : {}),
									// REST names the project in its path; MCP's tools and Home's quick start in `project`.
									...(typeof args.project === "string" && args.project.trim() !== ""
										? { project: args.project.trim() }
										: id !== ""
											? { project: id }
											: {}),
								},
								key.owner as PersonId,
								store,
								ctx,
							);
						}
						case "threads.list":
							return listThreads(root, workspace);
					}
				}, ctx);

			try {
				if (route === "POST /mcp") {
					const reply = await answerMcp(await request.json(), key.scope, VERSION, run);
					return reply === null ? jsonAnswer(202, {}) : jsonAnswer(200, reply);
				}
				// REST names the project in its path; MCP's tools name it in their arguments.
				const body = request.method.toUpperCase() === "POST" ? await request.json().catch(() => ({})) : {};
				const sent = {
					...(typeof body === "object" && body !== null ? body : {}),
					id: path[1],
				} as Record<string, unknown>;
				switch (route) {
					case "GET /stats":
						return jsonAnswer(200, { data: await run("stats", {}) });
					case "GET /threads":
						return jsonAnswer(200, { data: await run("threads.list", {}) });
					case "POST /threads":
						return jsonAnswer(201, { data: await run("threads.start", sent) });
					case "GET /projects":
						return jsonAnswer(200, { data: await run("projects.list", sent) });
					case "POST /projects":
						return jsonAnswer(201, { data: await run("projects.create", sent) });
					case "POST /projects/:id/message":
						return jsonAnswer(200, { data: await run("projects.message", sent) });
					case "GET /projects/:id/threads":
						return jsonAnswer(200, { data: await run("projects.threads.list", sent) });
					default:
						return jsonAnswer(201, { data: await run("projects.threads.start", sent) });
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : "The request failed.";
				return refuseHttp(/no such|not found|can't be opened/i.test(message) ? 404 : 400, "failed", message);
			}
		};

		const route = { public: true as const, handler };
		self.contribute(Http, { routes: { [`GET ${apiBase}/*`]: route, [`POST ${apiBase}/*`]: route } });
	});
}
