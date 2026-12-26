// Live task list hook, concrete Pi workspace id resolution, and a React-scoped live ref for waiting on a newly started
// task's builder session (zero module-level mutable state).

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type AppProps, useHeldEach, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { createContext, type RefObject, useContext, useMemo } from "react";
import { type TaskId, TaskKind } from "../../contract.ts";
import type { Screen } from "../route.ts";
import { TASK_READ, type Task, type TaskCan } from "../types.ts";

const WORKSPACE_INFO = ["info"] as const;

/** Resolves Pi's `""` alias to its concrete workspace id (required by `useSessionModels` and Inbox filtering). */
export function useWorkspaceId(place: WorkspaceId): WorkspaceId | undefined {
	const pi = useWorkspace(place === PI_WORKSPACE ? PI_WORKSPACE : undefined, WORKSPACE_INFO);
	if (place !== PI_WORKSPACE) return place;
	return pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
}

/** Where Rocket tasks live: the app's root workspace, or the nearest non-session workspace above the address. */
export function placeOf(root: WorkspaceId | null, path: AppProps<Screen>["path"]): WorkspaceId {
	if (root !== null) return root;
	for (let at = path.length - 1; at >= 0; at--) {
		const row = path[at]!;
		if (row.kind !== "pi.sessions.session") return row.workspace;
	}
	return PI_WORKSPACE;
}

/** Holds all Rocket tasks in `place`, sorted newest first, memoized so unchanged renders keep stable array identity. */
export function useTasks(place: WorkspaceId): readonly Task[] {
	const listed = useThings(place, { kind: TaskKind });
	const rows = listed.kind === "ready" ? listed.rows : undefined;
	const params = useMemo(
		() => (rows ?? []).map((row) => ({ workspace: place, thing: row.thing as TaskId })),
		[place, rows],
	);
	const holds = useHeldEach(TaskKind.contract, params, TASK_READ);

	return useMemo(() => {
		if (rows === undefined) return [];
		const tasks: Task[] = [];
		for (let at = 0; at < rows.length; at++) {
			const row = rows[at]!;
			const hold = holds[at];
			if (hold?.kind === "ready") {
				tasks.push({
					...hold.held.data,
					id: row.thing,
					can: hold.held.can as unknown as TaskCan,
					held: hold.held,
				});
			}
		}
		return tasks.sort((a, b) => b.startedAt - a.startedAt);
	}, [rows, holds]);
}

/** Live ref to the current task list, provided by `RocketAppView` so composers can hand attached files to new sessions. */
export const TasksRefContext = createContext<RefObject<readonly Task[]> | null>(null);

/** Waits up to 30 seconds for a newly created task's builder session id to appear in the live task list. */
export function useWaitForTaskSession(): (taskId: string) => Promise<string> {
	const tasksRef = useContext(TasksRefContext);
	return async (taskId: string): Promise<string> => {
		for (let tries = 0; tries < 120; tries++) {
			const session = tasksRef?.current.find((one) => one.id === taskId)?.session ?? "";
			if (session !== "") return session;
			await new Promise((done) => setTimeout(done, 250));
		}
		return "";
	};
}
