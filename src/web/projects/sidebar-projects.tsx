// The projects in the sidebar: the pinned ones in the person's own order (dragged, or moved with Alt and an arrow),
// then the last few with activity. A row says what waits for the person, else that something works.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ErrorLine,
	KeepIcon,
	KeepOffIcon,
	MoreHorizIcon,
} from "@earendil-works/pi-roam/v1/web";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Go, Screen } from "../route.ts";
import { ProjectIcon } from "./project-icon.tsx";
import { type MenuAt, type MenuItem, ProjectMenu, pointAt, pressed } from "./project-menu.tsx";
import { byActivity, type ListedProject, moved, pinnedOf, useListedProjects, usePinned } from "./projects-live.tsx";
import styles from "./sidebar-projects.module.css";
import { SidebarThreads } from "./sidebar-threads.tsx";
import type { Somewhere } from "./thread-counts.tsx";
import { useProject, useProjects, useProjectsAt, useThreads } from "./use-projects.ts";

/** The most projects shown under Recent. */
const RECENT = 5;
/** How far a press moves before it is a drag, in pixels. */
const SLOP = 4;

type Moves = {
	/** Moves the row by so many places; undefined where it can't go. */
	readonly up: (() => void) | undefined;
	readonly down: (() => void) | undefined;
};

function Row({
	row,
	open,
	pinned,
	enter,
	toggle,
	moves,
	drag,
	shift,
}: {
	readonly row: ListedProject;
	readonly open: boolean;
	readonly pinned: boolean;
	readonly enter: () => void;
	readonly toggle: () => void;
	/** Given for a row the person may put elsewhere in the list. */
	readonly moves?: Moves;
	readonly drag?: (event: PointerEvent<HTMLElement>) => void;
	/** While a row is dragged: how far this one stands from its place, and whether it is the one held. */
	readonly shift?: { readonly by: number; readonly held: boolean };
}) {
	const project = useProject(row.space);
	const threads = useThreads(row.space);
	const [menu, setMenu] = useState<MenuAt | null>(null);
	if (project === "missing") return null;

	const needs = threads?.filter((one) => one.status === "needs").length ?? 0;
	const working = threads?.some((one) => one.status === "working") ?? false;
	const items: MenuItem[] = [
		{ id: "pin", label: pinned ? "Unpin" : "Pin", icon: pinned ? KeepOffIcon : KeepIcon, run: toggle },
		...(moves?.up === undefined ? [] : [{ id: "up", label: "Move up", icon: ArrowUpwardIcon, run: moves.up }]),
		...(moves?.down === undefined
			? []
			: [{ id: "down", label: "Move down", icon: ArrowDownwardIcon, run: moves.down }]),
	];
	return (
		<li
			className={styles.row}
			data-held={shift?.held ? "" : undefined}
			data-menu={menu === null ? undefined : ""}
			data-open={open ? "" : undefined}
			data-rocket-side-project={row.space}
			data-rocket-side-name={row.name}
			onContextMenu={(event) => {
				event.preventDefault();
				setMenu(pointAt(event));
			}}
			style={shift === undefined ? undefined : { translate: `0 ${shift.by}px` }}
		>
			<button
				aria-current={open ? "page" : undefined}
				aria-keyshortcuts={moves === undefined ? undefined : "Alt+ArrowUp Alt+ArrowDown"}
				className={styles.main}
				onClick={enter}
				onKeyDown={(event) => {
					if (moves === undefined || !event.altKey) return;
					if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
					event.preventDefault();
					(event.key === "ArrowUp" ? moves.up : moves.down)?.();
				}}
				onPointerDown={drag}
				type="button"
			>
				{project === "loading" ? (
					<i className={styles.blank} />
				) : (
					<ProjectIcon color={project.color} icon={project.icon} />
				)}
				<span className={styles.name} title={row.name}>
					{row.name}
				</span>
				{needs > 0 ? (
					<span className={styles.needs} data-rocket-side-needs={needs}>
						<span aria-hidden="true">{needs}</span>
						<span className={styles.said}>
							{needs === 1 ? "1 thread needs you" : `${needs} threads need you`}
						</span>
					</span>
				) : working ? (
					<span className={styles.works} data-rocket-side-working="">
						<WorkingMark working />
						<span className={styles.said}>Working</span>
					</span>
				) : null}
			</button>
			<button
				aria-expanded={menu !== null}
				aria-haspopup="menu"
				aria-label={`More for ${row.name}`}
				className={styles.more}
				data-rocket-side-more=""
				onClick={(event) => setMenu(pressed(menu, event.currentTarget))}
				title="More"
				type="button"
			>
				<MoreHorizIcon />
			</button>
			{menu === null ? null : <ProjectMenu at={menu} close={() => setMenu(null)} items={items} label={row.name} />}
		</li>
	);
}

type Drag = { readonly from: number; readonly to: number; readonly by: number; readonly step: number };

/** The pinned rows, which the person puts in their own order. */
function Pinned({
	rows,
	arrange,
	row,
}: {
	readonly rows: readonly ListedProject[];
	readonly arrange: (order: readonly string[]) => void;
	readonly row: (
		one: ListedProject,
		more: Pick<Parameters<typeof Row>[0], "moves" | "drag" | "shift">,
	) => React.ReactNode;
}) {
	const list = useRef<HTMLUListElement>(null);
	const [drag, setDrag] = useState<Drag | null>(null);
	const [told, setTold] = useState("");
	const refocus = useRef<string | null>(null);
	const stop = useRef<(() => void) | null>(null);
	useEffect(() => () => stop.current?.(), []);

	const place = (from: number, to: number) => {
		if (to === from || to < 0 || to >= rows.length) return;
		arrange(moved(rows, from, to).map((one) => one.space));
		setTold(`${rows[from]!.name} moved to ${to + 1} of ${rows.length}`);
	};
	const step = (from: number, to: number) => () => {
		refocus.current = rows[from]!.space;
		place(from, to);
	};
	// A row moved in the page loses the focus: the keys go on from where the row is now.
	useLayoutEffect(() => {
		if (refocus.current === null || rows.length === 0) return;
		const main = list.current?.querySelector<HTMLElement>(`[data-rocket-side-project="${refocus.current}"] button`);
		refocus.current = null;
		if (main !== document.activeElement) main?.focus({ preventScroll: true });
	}, [rows]);

	const begin = (from: number) => (event: PointerEvent<HTMLElement>) => {
		// A finger scrolls the list; it moves a row from the menu.
		if (event.button !== 0 || event.pointerType === "touch" || rows.length < 2) return;
		const start = event.clientY;
		const button = event.currentTarget;
		const items = [...(list.current?.children ?? [])].map((one) => one.getBoundingClientRect());
		const height = items[1]!.top - items[0]!.top;
		// Side by side on a phone: nothing to drag along.
		if (height <= 0) return;
		let now: Drag | null = null;

		const move = (next: globalThis.PointerEvent) => {
			const far = next.clientY - start;
			if (now === null && Math.abs(far) < SLOP) return;
			const by = Math.max(-from * height, Math.min(far, (rows.length - 1 - from) * height));
			now = { from, to: from + Math.round(by / height), by, step: height };
			setDrag(now);
		};
		const end = (drop: boolean) => {
			stop.current?.();
			if (now === null) return;
			// The click that follows the release is the drag's end, not a press on the row.
			const swallow = (click: Event) => {
				click.stopPropagation();
				click.preventDefault();
			};
			button.ownerDocument.addEventListener("click", swallow, { capture: true, once: true });
			setTimeout(() => button.ownerDocument.removeEventListener("click", swallow, true), 0);
			setDrag(null);
			if (drop) place(from, now.to);
		};
		const up = () => end(true);
		const cancel = () => end(false);
		const key = (pressedKey: globalThis.KeyboardEvent) => {
			if (pressedKey.key !== "Escape") return;
			pressedKey.preventDefault();
			end(false);
		};
		stop.current = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
			window.removeEventListener("keydown", key, true);
			stop.current = null;
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		window.addEventListener("keydown", key, true);
	};

	const shift = (index: number) => {
		if (drag === null) return undefined;
		const { from, to, by, step: height } = drag;
		if (index === from) return { by, held: true };
		if (index > from && index <= to) return { by: -height, held: false };
		if (index < from && index >= to) return { by: height, held: false };
		return { by: 0, held: false };
	};

	return (
		<>
			<ul className={styles.rows} data-dragging={drag === null ? undefined : ""} ref={list}>
				{rows.map((one, index) =>
					row(one, {
						moves: {
							up: index === 0 ? undefined : step(index, index - 1),
							down: index === rows.length - 1 ? undefined : step(index, index + 1),
						},
						drag: begin(index),
						shift: shift(index),
					}),
				)}
			</ul>
			<span aria-live="polite" className={styles.said}>
				{told}
			</span>
		</>
	);
}

export function SidebarProjects({
	place,
	screen,
	go,
	make,
	rows,
}: {
	readonly place: WorkspaceId;
	readonly screen: Screen;
	readonly go: Go;
	readonly make: () => void;
	/** Every thread with its project, for the latest ones under the projects. */
	readonly rows: readonly Somewhere[];
}) {
	const { projects, watchers } = useListedProjects(useProjects(place));
	const { pins, toggle, arrange, error } = usePinned();
	const at = useProjectsAt(place);
	const mayMake = at.make !== undefined;

	const pinned = pinnedOf(projects ?? [], pins);
	const others = (projects ?? []).filter((one) => !pins.includes(one.space)).sort(byActivity);
	// The project that is open always has its row, also an old one.
	const recent = others.filter((one, index) => index < RECENT || one.space === screen.space);

	const row = (one: ListedProject, more?: Pick<Parameters<typeof Row>[0], "moves" | "drag" | "shift">) => (
		<Row
			enter={() => go({ view: "projects", space: one.space })}
			key={one.space}
			open={screen.space === one.space}
			pinned={pins.includes(one.space)}
			row={one}
			toggle={() => toggle(one.space)}
			{...more}
		/>
	);
	const heading = (title: string, first: boolean) => (
		<div className={styles.heading}>
			<h2>{title}</h2>
			{first && mayMake ? (
				<button
					aria-label="New project"
					className={styles.add}
					data-rocket-side-new=""
					onClick={make}
					title="New project"
					type="button"
				>
					<AddIcon />
				</button>
			) : null}
		</div>
	);

	return (
		<section aria-label="Projects" className={styles.projects} data-rocket-side-projects="">
			{watchers}
			{projects !== undefined && projects.length === 0 && mayMake ? (
				<button className={styles.first} data-rocket-side-new="" onClick={make} type="button">
					<AddIcon />
					New project
				</button>
			) : null}
			{pinned.length === 0 ? null : (
				<div data-rocket-side-pinned="">
					{heading("Pinned", true)}
					<Pinned arrange={arrange} row={row} rows={pinned} />
				</div>
			)}
			{recent.length === 0 ? null : (
				<div data-rocket-side-recent="">
					{heading("Recent", pinned.length === 0)}
					<ul className={styles.rows}>{recent.map((one) => row(one))}</ul>
				</div>
			)}
			<SidebarThreads go={go} rows={rows} screen={screen} />
			{error === undefined || error === "" ? null : (
				<div className={styles.error}>
					<ErrorLine text={error} />
				</div>
			)}
		</section>
	);
}
