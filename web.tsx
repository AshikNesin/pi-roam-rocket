// Rocket on the page: its app and its kind's title.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, BoltIcon, command, thingPage } from "@earendil-works/pi-roam/v1/web";
import { RocketAppView, rocketRoute } from "./app.tsx";
import { RocketNewTask, RocketSearch } from "./commands.ts";
import { RocketApp, TaskKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, { title: messages.message("task"), icon: BoltIcon, views: [] });
	appView(self, {
		id: RocketApp,
		title: messages.message("app"),
		icon: BoltIcon,
		component: RocketAppView,
		route: rocketRoute,
		// Rocket draws to the top of the window; Pi Roam keeps only its account menu there, over the corner.
		extendIntoTitleBar: true,
	});
	command(self, RocketSearch);
	command(self, RocketNewTask);
	self.contribute(Translations, messages.translations);
});
