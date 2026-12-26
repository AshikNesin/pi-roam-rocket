// Request-aware task actions (`merge`, `requestChanges`, `stop`, `reply`): prefers answering the task's open Pi Roam
// request so Pi Roam's Inbox and Rocket's Inbox stay in lockstep, falling back cleanly to `task.can.edit`.

import { Request, type RequestId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { standOf } from "../../domain/task-view.ts";
import type { Task } from "../types.ts";

const EMPTY_READ = [] as const;

export function useTaskActions(task: Task) {
	const reqHold = useHeld(
		Request,
		task.request !== "" ? { request: task.request as RequestId } : undefined,
		EMPTY_READ,
	);
	const respond = reqHold.kind === "ready" ? reqHold.held.can.respond : undefined;
	const action = useAction(reqHold.kind === "ready" ? reqHold.held : (task.held as never));
	const stand = standOf(task);

	const merge = () =>
		action.run((ctx) => {
			if (respond !== undefined) {
				if (task.quick && task.status !== "merged") return respond.answer({ answer: { action: "done" } }, ctx);
				if (task.status === "ready") return respond.answer({ answer: { action: "merge" } }, ctx);
			}
			const edit = task.can.edit;
			if (edit === undefined) throw new Error("You can't change this task.");
			return edit.merge({}, ctx);
		});

	const requestChanges = (text: string) =>
		action.run((ctx) => {
			const trimmed = text.trim();
			if (respond !== undefined && task.status === "ready") {
				return respond.answer({ answer: { action: "changes", text: trimmed } }, ctx);
			}
			const edit = task.can.edit;
			if (edit === undefined) throw new Error("You can't change this task.");
			return edit.reply({ text: trimmed }, ctx);
		});

	const stop = () =>
		action.run((ctx) => {
			if (respond !== undefined && stand === "waiting") return respond.answer({ answer: { action: "stop" } }, ctx);
			const edit = task.can.edit;
			if (edit === undefined) throw new Error("You can't stop this task.");
			return edit.stop({}, ctx);
		});

	const reply = (text: string) =>
		action.run((ctx) => {
			const trimmed = text.trim();
			if (respond !== undefined && (stand === "waiting" || task.status === "stopped"))
				return respond.answer({ answer: { action: "reply", text: trimmed } }, ctx);
			const edit = task.can.edit;
			if (edit === undefined) throw new Error("You can't reply to this task.");
			return edit.reply({ text: trimmed }, ctx);
		});

	return { pending: action.pending, error: action.error, merge, requestChanges, stop, reply };
}
