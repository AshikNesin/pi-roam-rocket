// Rocket web facet entry point: registers the Rocket app and its tile on Home, a project's pieces in its
// coordinator's conversation, its command, and translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, command } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { composerPart, entryRenderer, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { RocketApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";
import { MERGE_THREAD, REMEMBER, ReportEntry, START_THREAD, TELL_THREAD } from "./project-contract.ts";
import { RocketSearch } from "./web/commands.ts";
import { RocketMark } from "./web/components/logo.tsx";
import { RocketTile } from "./web/home-tile.tsx";
import { ComposerSuggestions } from "./web/projects/suggestions.tsx";
import { mergedCard, notedCard, startedCard, ThreadReport, toldCard } from "./web/projects/thread-chips.tsx";
import { RocketAppView } from "./web/rocket-app.tsx";
import { rocketRoute } from "./web/route.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: RocketApp,
		title: messages.message("app"),
		icon: RocketMark,
		component: RocketAppView,
		route: rocketRoute,
		// Rocket draws its own full-window shell (`useChrome(false)` inside `RocketAppView`).
		chrome: "app",
	});
	homePart(self, { slot: "tile", part: rocketPlugin.id("home-tile"), component: RocketTile });
	toolCard(self, START_THREAD, startedCard);
	toolCard(self, TELL_THREAD, toldCard);
	toolCard(self, MERGE_THREAD, mergedCard);
	toolCard(self, REMEMBER, notedCard);
	entryRenderer(self, ReportEntry, ThreadReport);
	composerPart(self, { slot: "below", part: rocketPlugin.id("suggestions"), component: ComposerSuggestions });
	command(self, RocketSearch);
	self.contribute(Translations, messages.translations);
});
