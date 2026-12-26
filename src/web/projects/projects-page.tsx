import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Go } from "../route.ts";

export function ProjectsPage(_props: { readonly place: WorkspaceId; readonly go: Go; readonly make: () => void }) {
	return <div data-rocket-projects-page="" />;
}
