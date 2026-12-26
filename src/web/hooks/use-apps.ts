// Lists Pi Roam's switchable apps in plugin order and builds SPA navigation / link hrefs for switching out of Rocket.

import type { ViewId } from "@earendil-works/pi-roam/v1";
import {
	Apps,
	homePath,
	navigate,
	type Target,
	useLinkHref,
	useLinks,
	useMessageText,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useMemo } from "react";
import { RocketApp } from "../../contract.ts";

const HOME_APP_ID = "pi.home.app";

export type SwitchableApp = {
	readonly id: ViewId;
	readonly title: string;
	readonly icon: ComponentType;
	readonly current: boolean;
	readonly href: string;
	readonly open: () => void;
};

/** Listed Pi Roam apps with localized titles, icons, and navigation helpers preserving the current workspace path. */
export function useSwitchableApps(target: Target | null): readonly SwitchableApp[] {
	const registered = useRegistry(Apps);
	const links = useLinks();
	const linkHref = useLinkHref();
	const text = useMessageText();

	return useMemo(() => {
		if (registered === undefined) return [];
		const list: SwitchableApp[] = [];
		for (const entry of registered.byId.values()) {
			const app = entry.value;
			if (!app.listed) continue;
			const current = app.id === RocketApp;
			const useTarget = target !== null && app.id !== HOME_APP_ID;
			const path = homePath([], app.id);
			list.push({
				id: app.id,
				title: text(app.title),
				icon: app.icon,
				current,
				href: useTarget ? links.href(target, { kind: "app", app: app.id }) : linkHref(path),
				open: () => {
					if (current) return;
					if (useTarget) links.open(target, { kind: "app", app: app.id });
					else navigate(path);
				},
			});
		}
		return list;
	}, [registered, target, links, linkHref, text]);
}
