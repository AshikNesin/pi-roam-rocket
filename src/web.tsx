// Rocket web facet entry point: registers `TaskKind`, Pi Roam request forms, the Rocket app, a project's pieces in its
// coordinator's conversation, commands, and translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, command, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, entryRenderer, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { MergeRequest, QuestionRequest, RocketApp, StoppedRequest, TaskKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";
import { MERGE_THREAD, REMEMBER, ReportEntry, START_THREAD, TELL_THREAD } from "./project-contract.ts";
import { RocketNewTask, RocketSearch } from "./web/commands.ts";
import { RocketMark } from "./web/components/logo.tsx";
import { MergeRequestForm, QuestionRequestForm, StoppedRequestForm } from "./web/components/request-forms.tsx";
import { ComposerSuggestions } from "./web/projects/suggestions.tsx";
import { mergedCard, notedCard, startedCard, ThreadReport, toldCard } from "./web/projects/thread-chips.tsx";
import { RocketAppView } from "./web/rocket-app.tsx";
import { rocketRoute } from "./web/route.ts";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, { title: messages.message("task"), icon: RocketMark, views: [] });
	requestForm(self, MergeRequest, MergeRequestForm, { icon: RocketMark, keepDraft: true });
	requestForm(self, QuestionRequest, QuestionRequestForm, { icon: RocketMark, keepDraft: true });
	requestForm(self, StoppedRequest, StoppedRequestForm, { icon: RocketMark, keepDraft: true });
	appView(self, {
		id: RocketApp,
		title: messages.message("app"),
		icon: RocketMark,
		component: RocketAppView,
		route: rocketRoute,
		// Rocket draws its own full-window shell (`useChrome(false)` inside `RocketAppView`).
		chrome: "app",
	});
	toolCard(self, START_THREAD, startedCard);
	toolCard(self, TELL_THREAD, toldCard);
	toolCard(self, MERGE_THREAD, mergedCard);
	toolCard(self, REMEMBER, notedCard);
	entryRenderer(self, ReportEntry, ThreadReport);
	composerPart(self, { slot: "below", part: rocketPlugin.id("suggestions"), component: ComposerSuggestions });
	command(self, RocketSearch);
	command(self, RocketNewTask);
	self.contribute(Translations, messages.translations);
});
