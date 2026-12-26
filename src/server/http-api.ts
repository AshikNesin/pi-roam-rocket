// Rocket's HTTP v1 API and MCP endpoint (`/x/rocket/v1/*`) plus CSP contribution for blob proof media.

import {
	type Context,
	contribute,
	type FacetHost,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	Http,
	type HttpRequest,
	type HttpResponse,
	makeThing,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { TaskKind } from "../contract.ts";
import { statsOf } from "../domain/stats.ts";
import { titleOf } from "../domain/task-view.ts";
import { VERSION } from "../domain/update.ts";
import { rocketPlugin } from "../plugin.ts";
import { answerMcp, type Operation } from "./mcp.ts";
import {
	createProject,
	listProjects,
	listProjectThreads,
	messageProjectCoordinator,
	startProjectThread,
} from "./projects.ts";
import { actOnTask, snapshot, snapshots } from "./sessions.ts";
import { placeOf, RocketStore } from "./store.ts";

const ENDPOINTS = [
	["GET", "/tasks", "read"],
	["POST", "/tasks", "write"],
	["GET", "/tasks/:id", "read"],
	["POST", "/tasks/:id/merge", "write"],
	["POST", "/tasks/:id/stop", "write"],
	["POST", "/tasks/:id/reply", "write"],
	["POST", "/mcp", "read"],
	["GET", "/stats", "read"],
	["GET", "/automations", "read"],
	["POST", "/automations/:id/run", "write"],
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
	// Proof screenshots and recordings render from Blob URLs assembled in the browser from `task.evidence`.
	contribute(host, rocketPlugin.id("proof-media"), (self) =>
		self.contribute(Http, { csp: { "img-src": ["blob:"], "media-src": ["blob:"] } }),
	);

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

			const id = path[1] ?? "";
			const text = (value: unknown) => (typeof value === "string" ? value : "");

			const run = (does: Operation, args: Record<string, unknown>): Promise<unknown> =>
				runtime.value.host.root(async (root): Promise<unknown> => {
					const workspace = await placeOf(root, key.workspace);
					const task = text(args.id);
					switch (does) {
						case "tasks.list": {
							const all = await snapshots(root, workspace);
							const only = typeof args.repository === "string" ? args.repository.toLowerCase() : null;
							// Omit proof arrays on list reads to keep payloads compact; `tasks.get` returns full proof.
							return all
								.filter((one) => only === null || one.repository.toLowerCase() === only)
								.map(({ proof: _proof, ...one }) => one);
						}
						case "stats":
							return statsOf(await snapshots(root, workspace), Date.now());
						case "tasks.get":
							return snapshot(root, workspace, task);
						case "tasks.start": {
							const goal = text(args.goal).trim();
							const quick = args.quick === true;
							if (goal === "" || (!quick && typeof args.repository !== "string"))
								throw invalid(
									"args",
									"rocket: give { goal, repository }; the repository is optional with quick: true",
								);
							const made = await makeThing(
								await root.get(Things, {}),
								TaskKind,
								{
									workspace,
									name: titleOf(goal),
									input: { goal, repository: text(args.repository), ...(quick ? { quick } : {}) },
									by: { kind: "person", person: key.owner as PersonId },
								},
								root,
							);
							return snapshot(root, workspace, made.thing);
						}
						case "tasks.reply":
							if (text(args.text).trim() === "") throw invalid("args", "rocket: give { text }");
							await actOnTask(root, workspace, task, "reply", { text: text(args.text) });
							return snapshot(root, workspace, task);
						case "tasks.merge":
						case "tasks.stop":
							await actOnTask(root, workspace, task, does === "tasks.merge" ? "merge" : "stop");
							return snapshot(root, workspace, task);
						case "automations.list":
							return store.automations.value.filter((one) => one.workspace === key.workspace);
						case "automations.run": {
							const one = store.automations.value.find((other) => other.id === task);
							if (one === undefined || one.workspace !== key.workspace)
								throw invalid("args", "rocket: no such automation");
							return store.run({ id: task }, root);
						}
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
							if (task === "" || text(args.text).trim() === "")
								throw invalid("args", "rocket: give { id, text }");
							return messageProjectCoordinator(
								root,
								task as WorkspaceId,
								text(args.text),
								key.owner as PersonId,
							);
						}
						case "projects.threads.list": {
							if (task === "") throw invalid("args", "rocket: give project id");
							return listProjectThreads(root, task as WorkspaceId);
						}
						case "projects.threads.start": {
							const title = text(args.title).trim();
							const brief = text(args.brief).trim();
							if (task === "" || title === "" || brief === "")
								throw invalid("args", "rocket: give { title, brief }");
							const repositories = Array.isArray(args.repositories)
								? args.repositories.filter((r): r is string => typeof r === "string")
								: undefined;
							return startProjectThread(
								root,
								task as WorkspaceId,
								{
									title,
									brief,
									...(args.type === "research" ? { type: "research" } : {}),
									...(typeof args.repository === "string" ? { repository: args.repository } : {}),
									...(repositories !== undefined ? { repositories } : {}),
								},
								key.owner as PersonId,
							);
						}
					}
				}, ctx);

			try {
				if (route === "POST /mcp") {
					const reply = await answerMcp(await request.json(), key.scope, VERSION, run);
					return reply === null ? jsonAnswer(202, {}) : jsonAnswer(200, reply);
				}
				const body = request.method.toUpperCase() === "POST" ? await request.json().catch(() => ({})) : {};
				const args = { ...(typeof body === "object" && body !== null ? body : {}), id } as Record<string, unknown>;
				switch (route) {
					case "GET /tasks": {
						const repository = request.query.get("repository");
						return jsonAnswer(200, {
							data: await run("tasks.list", repository === null ? {} : { repository }),
						});
					}
					case "GET /stats":
						return jsonAnswer(200, { data: await run("stats", {}) });
					case "GET /tasks/:id":
						return jsonAnswer(200, { data: await run("tasks.get", args) });
					case "POST /tasks":
						return jsonAnswer(201, { data: await run("tasks.start", args) });
					case "POST /tasks/:id/merge":
						return jsonAnswer(200, { data: await run("tasks.merge", args) });
					case "POST /tasks/:id/stop":
						return jsonAnswer(200, { data: await run("tasks.stop", args) });
					case "POST /tasks/:id/reply":
						return jsonAnswer(200, { data: await run("tasks.reply", args) });
					case "GET /automations":
						return jsonAnswer(200, { data: await run("automations.list", {}) });
					case "POST /automations/:id/run":
						return jsonAnswer(201, { data: await run("automations.run", args) });
					case "GET /projects":
						return jsonAnswer(200, { data: await run("projects.list", {}) });
					case "POST /projects":
						return jsonAnswer(201, { data: await run("projects.create", args) });
					case "POST /projects/:id/message":
						return jsonAnswer(200, { data: await run("projects.message", args) });
					case "GET /projects/:id/threads":
						return jsonAnswer(200, { data: await run("projects.threads.list", args) });
					default:
						return jsonAnswer(201, { data: await run("projects.threads.start", args) });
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
