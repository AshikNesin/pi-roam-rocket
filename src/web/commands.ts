// Rocket's commands registered in Pi Roam's command system (`mod+k` opens Rocket's palette).

import { BoltIcon, type Command, SearchIcon } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import { rocketPlugin } from "../plugin.ts";

/** Opens Rocket's palette: every task, page, and project a few letters away. */
export const RocketSearch: Command = {
	id: rocketPlugin.id("search"),
	title: messages.message("search"),
	searchTerms: [messages.message("searchTerms")],
	icon: SearchIcon,
	keys: ["mod+k"],
	priority: 1,
};

/** Opens the new-task composer on Home. */
export const RocketNewTask: Command = {
	id: rocketPlugin.id("new-task"),
	title: messages.message("newTask"),
	icon: BoltIcon,
};
