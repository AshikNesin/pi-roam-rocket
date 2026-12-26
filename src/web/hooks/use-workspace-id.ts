// The concrete id of a place, where Pi's `""` alias may have been given.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";

const WORKSPACE_INFO = ["info"] as const;

/** Resolves Pi's `""` alias to its concrete workspace id (as `useSessionModels` and keys need it). */
export function useWorkspaceId(place: WorkspaceId): WorkspaceId | undefined {
	const pi = useWorkspace(place === PI_WORKSPACE ? PI_WORKSPACE : undefined, WORKSPACE_INFO);
	if (place !== PI_WORKSPACE) return place;
	return pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
}
