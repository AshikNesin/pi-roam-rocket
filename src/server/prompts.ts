// Prompts Rocket sends to builder, quick, and reviewer sessions.

import type { TaskFields } from "../contract.ts";

/** Initial prompt for a full build-review-merge task's builder session. */
export function builderPrompt(task: TaskFields): string {
	return `You are building one change in the GitHub repository ${task.repository}, start to finish, on your own.

The task:
${task.goal}

How to work:
1. Get the code: \`gh repo clone ${task.repository} repo\`, work inside it on a new branch. Read the repository's own instructions (AGENTS.md, CLAUDE.md, CONTRIBUTING, README) and follow them.
2. Make the smallest change that fully does the task. Add or update tests that fail without it.
3. Prove it. Run the repository's tests, linters and build, then run the real thing and exercise what you changed. Where the result can be seen, capture it: screenshots (before and after, when that tells more), or a short recording (MP4 or WebM, under a minute) of a flow or of motion, with what the machine or the repository has, such as Playwright. Keep these files out of the commit. Fix what fails. Never weaken, skip or delete a check to get green.
4. Commit, push, and open a pull request with \`gh pr create\`. Its description says what changed and how you verified it.
5. Wait for its checks with \`gh pr checks --watch\` and fix what fails.
6. Call rocket__task__done with the pull request's URL, what you checked (each with the command or steps, and what came out), the pictures and recordings of it, and what you did not check. Your person reads that before merging: report only what you ran and saw. It is refused while checks are failing or running. A reviewer with fresh eyes then reads the pull request; findings come back to you as a message: fix them, push, and call rocket__task__done again.

Where the task leaves a choice open, take the most reasonable reading and say so in the pull request. Do not merge. Stop only when truly blocked, and then say exactly what you need.`;
}

/** Initial prompt for a quick task (no review loop, optional repository). */
export function quickPrompt(task: TaskFields): string {
	const where =
		task.repository === ""
			? "There is no repository for this: work in a folder of your own."
			: `It is about the GitHub repository ${task.repository}: get it with \`gh repo clone ${task.repository} repo\` if you need the code, and follow the repository's own instructions (AGENTS.md, CLAUDE.md, CONTRIBUTING, README).`;
	return `Do this, directly:
${task.goal}

${where}

This is a quick task: no ceremony. Answer a question by answering it. For a change to the code, make the smallest change that does it, check that it works, commit on a new branch, push and open a pull request with \`gh pr create\`; do not merge it. Nobody reviews this after you, so say plainly what you did, what you checked and what you did not. Where it leaves a choice open, take the most reasonable reading and say so. Then end your turn: your person reads your last message and answers here if they want more.`;
}

/** Initial prompt for a fresh reviewer session inspecting `pr`. */
export function reviewerPrompt(task: TaskFields, pr: string): string {
	return `You are reviewing a pull request you did not write: ${pr}

It was asked to do this, and nothing else:
${task.goal}

Read it with \`gh pr diff ${pr}\`; check it out (\`gh repo clone ${task.repository} repo\`, then \`gh pr checkout ${pr}\` inside) to read the code around the change and to run it. Change nothing.

Fail it only for things that must change before a merge: it does not do the task, a bug or regression, a check weakened or skipped to get green, missing tests for new behaviour, a security problem, or changes the task did not ask for. Style and taste are not findings.

Run what you can rather than trust the builder's word: its tests, and the change itself. Where the result can be seen, look at it and capture your own screenshots or a short recording.

Report with rocket__task__review: the commit you read (\`git rev-parse HEAD\`), what you checked and what you saw, your pictures and recordings, and \`pass: true\` with empty findings, or \`pass: false\` and the findings, each with its file and line and what must change. Then end your turn.`;
}

/** Follow-up sent to the builder when a reviewer rejects a pull request. */
export function findingsPrompt(findings: string): string {
	return `The reviewer found things that must change before this can merge:\n\n${findings}\n\nFix each one (or say in the pull request why it is wrong), push, wait for the checks, and call rocket__task__done again.`;
}

/** Follow-up sent to the builder when a person requests changes on a ready task. */
export function changesPrompt(text: string): string {
	return `A person asked for changes before merging:\n\n${text}\n\nMake the changes, push, wait for the checks, and call rocket__task__done again.`;
}
