// A project's mark: its icon in its colour on a soft square of the same colour. Drawn here, one stroke weight, so every
// size and theme matches.

import type { ReactNode } from "react";
import type { ProjectColor, ProjectIcon as ProjectIconName } from "../../project-contract.ts";
import styles from "./project-icon.module.css";

const SHAPES: Readonly<Record<ProjectIconName, ReactNode>> = {
	box: <path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5zM4 7.5l8 4.5 8-4.5M12 12v9" />,
	rocket: (
		<path d="M12 15.5 8.5 12c1-4 3.5-7.5 10-8 .5 0 1 .5 1 1-.5 6.5-4 9-7.5 10.5zM8.5 12H5l2.5-3.5h2.7M12 15.5V19l3.5-2.5v-2.7M5.5 15.5c-1.2 1-1.5 4-1.5 4s3-.3 4-1.5" />
	),
	orbit: (
		<>
			<circle cx="12" cy="12" r="4" />
			<path d="M17.5 6.5c2.5-1 4-1.1 4.3-.4.5 1.3-3.6 4.5-9.2 7.1S2.7 16.9 2.2 15.6c-.3-.7.8-2 2.8-3.5" />
		</>
	),
	chart: <path d="M4 20h16M6.5 16v-5M12 16V5M17.5 16V9" />,
	book: <path d="M12 6.5C10.5 5 8 4.5 4 4.5v13c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-13c-4 0-6.5.5-8 2zM12 6.5v13" />,
	bolt: <path d="M13 3 5.5 13.5H12L11 21l7.5-10.5H12z" />,
	flask: <path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.2 1.2 0 0 0 1 1.8h12A1.2 1.2 0 0 0 19 19l-5.5-9.5v-6M7.7 14.5h8.6" />,
	globe: (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.3 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.3-3.5-8.5s1-6 3.5-8.5z" />
		</>
	),
	heart: <path d="M12 20s-7.5-4.5-7.5-10A4.2 4.2 0 0 1 12 7.5 4.2 4.2 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z" />,
	pen: <path d="m14.5 5.5 4 4L8 20H4v-4zM12.5 7.5l4 4" />,
};

export function ProjectIcon({
	icon,
	color,
	size = "small",
}: {
	readonly icon: ProjectIconName;
	readonly color: ProjectColor;
	/** `small` in a row, `large` on a card or a page's head. */
	readonly size?: "small" | "large";
}) {
	return (
		<span aria-hidden="true" className={styles.mark} data-color={color} data-size={size}>
			<svg viewBox="0 0 24 24">
				<title>{icon}</title>
				{SHAPES[icon]}
			</svg>
		</span>
	);
}
