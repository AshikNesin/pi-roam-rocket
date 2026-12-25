// Rocket's commands in Pi Roam's own Cmd+K, with keys a person can change there. Cmd+K is Pi Roam's, so Rocket's own
// palette of tasks and pages opens on Cmd+P.

import { BoltIcon, type Command, SearchIcon } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { rocketPlugin } from "./plugin.ts";

/** Opens Rocket's palette: every task, page and project, a few letters away. */
export const RocketSearch: Command = {
	id: rocketPlugin.id("search"),
	title: messages.message("search"),
	searchTerms: [messages.message("searchTerms")],
	icon: SearchIcon,
	keys: ["mod+p"],
	priority: 1,
};

/** Opens the composer. */
export const RocketNewTask: Command = {
	id: rocketPlugin.id("new-task"),
	title: messages.message("newTask"),
	icon: BoltIcon,
};
