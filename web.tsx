// Rocket on the page: its app, its kind's title, and its request forms.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, BoltIcon, command, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { RocketAppView, rocketRoute } from "./app.tsx";
import { RocketNewTask, RocketSearch } from "./commands.ts";
import { MergeRequest, QuestionRequest, RocketApp, StoppedRequest, TaskKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { MergeRequestForm, QuestionRequestForm, StoppedRequestForm } from "./request-forms.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, { title: messages.message("task"), icon: BoltIcon, views: [] });
	requestForm(self, MergeRequest, MergeRequestForm, { icon: BoltIcon, keepDraft: true });
	requestForm(self, QuestionRequest, QuestionRequestForm, { icon: BoltIcon, keepDraft: true });
	requestForm(self, StoppedRequest, StoppedRequestForm, { icon: BoltIcon, keepDraft: true });
	appView(self, {
		id: RocketApp,
		title: messages.message("app"),
		icon: BoltIcon,
		component: RocketAppView,
		route: rocketRoute,
		// Rocket draws the whole window: no Pi Roam bar and no account menu over it (`useChrome(false)` in the view).
		chrome: "app",
	});
	command(self, RocketSearch);
	command(self, RocketNewTask);
	self.contribute(Translations, messages.translations);
});
