// Rocket's tile on Pi Roam's Home, beside Coding's: Home shows no app by itself, so without it Rocket is reached only
// through the app switcher or its address.

import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { RocketApp } from "../contract.ts";
import { messages } from "../messages.ts";

/** Rocket's mark on Home's pixel grid: climbing to the upper right, a square of thrust behind it. */
const CLIMBING: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 3, "blue"],
		[0, 4, "coral"],
		[1, 1, "coral"],
		[1, 2, "blue"],
		[1, 3, "cyan"],
		[1, 4, "blue"],
		[2, 1, "blue"],
		[2, 2, "blue"],
		[2, 3, "blue"],
		[3, 2, "blue"],
		[3, 3, "coral"],
		[4, 0, "yellow"],
	],
};

/** Tells Home the tile before the page paints; draws nothing itself. */
export function RocketTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("app");
	useLayoutEffect(() => {
		onTile({ title, glyph: CLIMBING, path: homePath([], RocketApp) });
	}, [onTile, title]);
	return null;
}
