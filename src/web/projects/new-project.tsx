import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Go } from "../route.ts";

export function NewProject(_props: { readonly place: WorkspaceId; readonly go: Go; readonly close: () => void }) {
	return <div data-rocket-new-project="" />;
}
