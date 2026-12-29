// Rocket server facet entry point: composes the Pi-wide store (API keys, Pushover), the owner's admin remote, the
// HTTP/MCP API, and projects: the place, its coordinator, its threads and the remote its sessions report through.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { GithubAppThing } from "./contract.ts";
import { rocketPlugin } from "./plugin.ts";
import { PinnedProjects } from "./project-contract.ts";
import { serveAdminRemote } from "./server/admin-remote.ts";
import { serveGithubHttp } from "./server/github-http.ts";
import { serveGithubStore } from "./server/github-store.ts";
import { serveHttpApi } from "./server/http-api.ts";
import { serveProjects } from "./server/projects.ts";
import { serveGlobal, serveStore } from "./server/store.ts";

export default defineFacet((host, self) => {
	const apiBase = rocketPlugin.route("v1");
	serveStore(host);
	serveGlobal(host);
	serveGithubStore(host);
	thingServer(host, GithubAppThing, { implement: () => ({}) });
	serveAdminRemote(host, apiBase);
	serveHttpApi(host, apiBase);
	serveGithubHttp(host);
	serveProjects(host);
	self.contribute(Preferences, [PinnedProjects]);
});
