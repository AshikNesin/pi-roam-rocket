// The texts Pi Roam's own pages show for the plugin: its app, its kind and the kind's ticks.

import { rocketPlugin } from "./plugin.ts";

export const messages = rocketPlugin.messages({
	en: {
		app: "Rocket",
		task: "Task",
		tickRead: "Read",
		tickEdit: "Merge and stop",
		tickOps: "Rocket's own writes",
		search: "Rocket: Search tasks and commands",
		searchTerms: "Rocket palette, find task, jump to task",
		newTask: "Rocket: New task",
	},
});
