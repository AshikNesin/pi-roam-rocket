import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Go, Screen } from "../route.ts";

export function ProjectView(_props: {
	readonly place: WorkspaceId;
	readonly space: string;
	readonly screen: Screen;
	readonly go: Go;
}) {
	return <div data-rocket-project-view="" />;
}
