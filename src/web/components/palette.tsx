// Command palette: jump to any page or project via `/`, Cmd+K, or Ctrl+K.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ComponentType, useEffect, useMemo, useRef, useState } from "react";
import { rank } from "../../domain/rank.ts";
import styles from "../app.module.css";
import type { SwitchableApp } from "../hooks/use-apps.ts";
import { ProjectIcon } from "../projects/project-icon.tsx";
import { useProjects } from "../projects/use-projects.ts";
import type { Go, View } from "../route.ts";

type Command = {
	readonly id: string;
	readonly group: "Go to" | "Switch app" | "Projects";
	readonly label: string;
	readonly hint: string;
	readonly icon?: ComponentType;
	readonly run: () => void;
};

const PAGES: readonly (readonly [View, string])[] = [
	["home", "Home"],
	["inbox", "Inbox"],
	["threads", "Threads"],
	["projects", "Projects"],
	["schedules", "Schedules"],
	["stats", "Stats"],
	["api", "API"],
	["notifications", "Notifications"],
	["login", "Login"],
	["settings", "Settings"],
];

const MAX_SHOWN = 50;
const FOCUSABLE =
	'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export function Palette({
	apps,
	place,
	go,
	close,
}: {
	readonly apps: readonly SwitchableApp[];
	readonly place: WorkspaceId;
	readonly go: Go;
	readonly close: () => void;
}) {
	const [typed, setTyped] = useState("");
	const [at, setAt] = useState(0);
	const projects = useProjects(place);
	const dialog = useRef<HTMLDivElement>(null);
	const previous = useRef<HTMLElement | null>(
		document.activeElement instanceof HTMLElement ? document.activeElement : null,
	);

	// Escape dismisses from anywhere while open; Tab stays inside the dialog; closing gives focus back.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				if (event.defaultPrevented || event.isComposing) return;
				event.preventDefault();
				event.stopPropagation();
				close();
				return;
			}
			if (event.key !== "Tab") return;
			const root = dialog.current;
			if (root === null) return;
			const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
				(one) => one.tabIndex >= 0 && !one.hasAttribute("disabled"),
			);
			if (stops.length === 0) {
				event.preventDefault();
				root.focus();
				return;
			}
			const active = document.activeElement;
			const first = stops[0]!;
			const last = stops.at(-1)!;
			if (!(active instanceof Node) || !root.contains(active)) {
				event.preventDefault();
				(event.shiftKey ? last : first).focus();
			} else if (event.shiftKey && (active === first || active === root)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && active === last) {
				event.preventDefault();
				first.focus();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [close]);

	useEffect(
		() => () => {
			const back = previous.current;
			if (back?.isConnected) back.focus({ preventScroll: true });
		},
		[],
	);

	const all = useMemo<readonly Command[]>(
		() => [
			...PAGES.map(([view, label]) => ({
				id: `page:${view}`,
				group: "Go to" as const,
				label,
				hint: "Page",
				run: () => go({ view }),
			})),
			...apps
				.filter((app) => !app.current)
				.map((app) => ({
					id: `app:${app.id}`,
					group: "Switch app" as const,
					label: app.title,
					hint: "App",
					icon: app.icon,
					run: () => app.open(),
				})),
			...(projects ?? []).map((project) => ({
				id: `project:${project.space}`,
				group: "Projects" as const,
				label: project.name,
				hint: "Project",
				run: () => go({ view: "projects", space: project.space }),
			})),
		],
		[apps, projects, go],
	);

	const shown = useMemo(
		() =>
			all
				.map((command, order) => ({ command, order, score: rank(command.label, typed) }))
				.filter((row) => row.score >= 0)
				.sort((a, b) => (typed.trim() === "" ? 0 : a.score - b.score) || a.order - b.order)
				.slice(0, MAX_SHOWN)
				.map((row) => row.command),
		[all, typed],
	);

	const active = Math.min(at, shown.length - 1);
	const run = (command: Command | undefined) => {
		if (command === undefined) return;
		close();
		command.run();
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: backdrop click dismisses the palette alongside Escape
		<div
			className={styles.veil}
			data-rocket-palette={shown.length}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) close();
			}}
			role="presentation"
		>
			<div
				aria-label="Commands"
				aria-modal="true"
				className={styles.palette}
				ref={dialog}
				role="dialog"
				tabIndex={-1}
			>
				<input
					aria-activedescendant={shown[active] !== undefined ? `rocket-command-${active}` : undefined}
					aria-controls="rocket-commands"
					aria-expanded="true"
					aria-label="Search projects, pages and commands"
					autoComplete="off"
					// biome-ignore lint/a11y/noAutofocus: the palette opens specifically for immediate typing
					autoFocus
					className={styles.paletteInput}
					data-rocket-palette-input=""
					onChange={(event) => {
						setTyped(event.currentTarget.value);
						setAt(0);
					}}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing) return;
						if (event.key === "ArrowDown" || event.key === "ArrowUp") {
							event.preventDefault();
							const step = event.key === "ArrowDown" ? 1 : -1;
							const next = (active + step + shown.length) % Math.max(1, shown.length);
							setAt(next);
							document.getElementById(`rocket-command-${next}`)?.scrollIntoView({ block: "nearest" });
						} else if (event.key === "Enter") {
							event.preventDefault();
							run(shown[active]);
						}
					}}
					placeholder="Search projects, pages and commands"
					role="combobox"
					spellCheck={false}
					value={typed}
				/>
				<div className={styles.paletteList} id="rocket-commands" role="listbox">
					{shown.map((command, index) => (
						<div key={command.id}>
							{index === 0 || shown[index - 1]!.group !== command.group ? (
								<p className={styles.paletteGroup}>{command.group}</p>
							) : null}
							<button
								aria-selected={index === active}
								className={index === active ? `${styles.option} ${styles.optionLit}` : styles.option}
								data-rocket-command={command.id}
								id={`rocket-command-${index}`}
								onClick={() => run(command)}
								onMouseMove={() => setAt(index)}
								role="option"
								tabIndex={-1}
								type="button"
							>
								<span className={styles.avatar}>
									{command.icon !== undefined ? (
										<command.icon />
									) : command.id.startsWith("project:") ? (
										<ProjectIcon color="gray" icon="box" />
									) : null}
								</span>
								<span className={styles.optionName}>{command.label}</span>
								<span className={styles.optionAbout} />
								<span className={styles.paletteHint}>{command.hint}</span>
							</button>
						</div>
					))}
					{shown.length === 0 ? <p className={styles.optionNone}>Nothing matches.</p> : null}
				</div>
				<p className={styles.paletteFoot}>
					<kbd>↑</kbd>
					<kbd>↓</kbd> to move <kbd>↵</kbd> to open <kbd>esc</kbd> to close{" "}
				</p>
			</div>
		</div>
	);
}
