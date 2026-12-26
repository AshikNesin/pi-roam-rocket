// Rocket's command registered in Pi Roam's command system (`mod+k` opens Rocket's palette).

import { type Command, SearchIcon } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import { rocketPlugin } from "../plugin.ts";

/** Opens Rocket's palette: every page and project a few letters away. */
export const RocketSearch: Command = {
	id: rocketPlugin.id("search"),
	title: messages.message("search"),
	searchTerms: [messages.message("searchTerms")],
	icon: SearchIcon,
	keys: ["mod+k"],
	priority: 1,
};
