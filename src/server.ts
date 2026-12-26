// Rocket server facet entry point: composes the Pi-wide store, Pi Roam request coordinator, `TaskKind` server,
// agent dispatch remote, owner admin remote, and HTTP/MCP API.
//
//   made ──▶ working ──done (checks green)──▶ reviewing ──pass──▶ ready ──a person merges──▶ merged
//               ▲                                 │
//               └────────── findings ─────────────┘   (after REVIEW_ROUNDS the person decides)

import { defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { TaskKind } from "./contract.ts";
import { rocketPlugin } from "./plugin.ts";
import { PinnedProjects } from "./project-contract.ts";
import { serveAdminRemote } from "./server/admin-remote.ts";
import { serveDispatchRemote } from "./server/dispatch-remote.ts";
import { serveHttpApi } from "./server/http-api.ts";
import { serveProjects } from "./server/projects.ts";
import { changesPrompt } from "./server/prompts.ts";
import { serveRequests } from "./server/requests.ts";
import { actOnTask, SessionTracker, tell, withTask } from "./server/sessions.ts";
import { serveStore } from "./server/store.ts";
import { serveTaskKind } from "./server/task-server.ts";

export default defineFacet((host, self) => {
	const tracker = new SessionTracker();
	const apiBase = rocketPlugin.route("v1");

	serveStore(host);
	serveRequests(host, {
		merge: (root, workspace, task) => actOnTask(root, workspace, task, "merge"),
		requestChanges: async (root, workspace, task, text) => {
			await withTask(root, workspace, task, async (now, set) => {
				if (now.status !== "ready" || now.session === "") return;
				await tell(root, now.session, changesPrompt(text));
				await set({ status: "working", reviewer: "", note: text });
			});
		},
		reply: (root, workspace, task, text) => actOnTask(root, workspace, task, "reply", { text }),
		doneQuick: (root, workspace, task) => actOnTask(root, workspace, task, "merge"),
		stop: (root, workspace, task) => actOnTask(root, workspace, task, "stop"),
		noteError: async (root, workspace, task, note) => {
			await withTask(root, workspace, task, async (_now, set) => {
				await set({ note });
			});
		},
		attendError: async (root, workspace, task, said) => {
			const ref = await root.get(TaskKind.contract, { workspace, thing: task });
			try {
				await withTicks(ref, "ops")?.attend({ waiting: true, said }, root);
			} finally {
				ref.release();
			}
		},
	});
	serveTaskKind(host, tracker);
	serveDispatchRemote(host, tracker);
	serveAdminRemote(host, apiBase);
	serveHttpApi(host, apiBase);
	serveProjects(host);
	self.contribute(Preferences, [PinnedProjects]);
});
