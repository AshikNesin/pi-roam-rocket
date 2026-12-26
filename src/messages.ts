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
		threadStarted: (title: string) => (title === "" ? "Started a thread" : `Started ${title}`),
		threadStarting: (title: string) => (title === "" ? "Starting a thread" : `Starting ${title}`),
		threadsStarted: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Started" : "started"} ${count === 1 ? "a thread" : `${count} threads`}`,
		threadTold: "Wrote to a thread",
		threadTelling: "Writing to a thread",
		threadsTold: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Wrote" : "wrote"} to ${count === 1 ? "a thread" : `threads ${count} times`}`,
		threadMergeAsked: "Asked to merge a thread",
		threadMerging: "Merging a thread",
		threadsMergeAsked: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Asked" : "asked"} to merge ${count === 1 ? "a thread" : `${count} threads`}`,
		noted: (title: string) => (title === "" ? "Noted something" : `Noted ${title}`),
		noting: (title: string) => (title === "" ? "Noting something" : `Noting ${title}`),
		notesKept: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Noted" : "noted"} ${count === 1 ? "something" : `${count} things`}`,
		requestMergeTitle: "Ready to merge",
		requestQuestionTitle: "Waiting on you",
		requestStoppedTitle: "Stopped",
	},
});
