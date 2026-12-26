import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Go, Screen } from "../route.ts";

export function SidebarProjects(_props: {
	readonly place: WorkspaceId;
	readonly screen: Screen;
	readonly go: Go;
	readonly make: () => void;
}) {
	return <div data-rocket-side-projects="" />;
}
