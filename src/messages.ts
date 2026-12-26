// The texts Pi Roam's own pages show for Rocket: its app, its kind, its ticks, its commands, and pull request labels.

import { rocketPlugin } from "./plugin.ts";

export const messages = rocketPlugin.messages({
	en: {
		app: "Rocket",
		task: "Task",
		tickRead: "Read",
		tickEdit: "Merge and stop",
		tickOps: "Rocket's own writes",
		tickProject: "Change and talk to it",
		tickThread: "Reply and stop",
		space: "Project",
		project: "Project settings",
		thread: "Thread",
		search: "Rocket: Search tasks and commands",
		searchTerms: "Rocket palette, find task, jump to task",
		newTask: "Rocket: New task",
		pullMerged: "Merged",
		pullClosed: "Closed",
		pullFailing: "Failing",
		pullConflicts: "Conflicts",
		pullChanges: "Changes requested",
		pullRunning: "Checks running",
		pullDraft: "Draft",
		pullReview: "Waiting for review",
		pullApproved: "Approved",
		pullOpen: "Open",
		pullName: (number: number, status: string) =>
			status === "" ? `Pull request #${number}` : `Pull request #${number}: ${status}`,
		pullBadge: (number: number, status: string) =>
			status === "" ? `Pull request #${number}` : `Pull request #${number}: ${status}`,
		pullChecksFailing: (count: number) => `${count} failing`,
		pullChecksRunning: (count: number) => `${count} running`,
		pullChecksPassed: (count: number) => `${count} passed`,
		requestMergeTitle: "Ready to merge",
		requestQuestionTitle: "Waiting on you",
		requestStoppedTitle: "Stopped",
	},
});
