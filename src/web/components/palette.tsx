// Command palette: jump to any page, task, or project composer via `/`, Cmd+K, or Ctrl+K.
// Uses unified `standOf` and `labelOf` from `src/domain/task-view.ts` so labels and status match the rest of Rocket.

import { type ComponentType, useMemo, useState } from "react";
import { rank } from "../../domain/rank.ts";
import { labelOf, nameOf, type Stand, standOf, titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import type { SwitchableApp } from "../hooks/use-apps.ts";
import type { Go, View } from "../route.ts";
import type { Task } from "../types.ts";
import { Avatar } from "./avatar.tsx";

type Command = {
	readonly id: string;
	readonly group: "Go to" | "New task" | "Switch app" | "Tasks";
	readonly label: string;
	readonly hint: string;
	readonly repository?: string;
	readonly stand?: Stand;
	readonly icon?: ComponentType;
	readonly run: () => void;
};

const PAGES: readonly (readonly [View, string])[] = [
	["home", "Home"],
	["feed", "Inbox"],
	["board", "Board"],
	["automations", "Automations"],
	["stats", "Stats"],
	["api", "API"],
	["projects", "Projects"],
	["repositories", "Repositories"],
	["notifications", "Notifications"],
	["login", "Login"],
	["settings", "Settings"],
];

const STAND_ORDER: readonly Stand[] = ["waiting", "ready", "stopped", "working", "reviewing", "merged"];
const MAX_SHOWN = 50;

export function Palette({
	apps,
	tasks,
	projects,
	go,
	compose,
	close,
}: {
	readonly apps: readonly SwitchableApp[];
	readonly tasks: readonly Task[];
	readonly projects: readonly string[];
	readonly go: Go;
	readonly compose: (repository: string | null) => void;
	readonly close: () => void;
}) {
	const [typed, setTyped] = useState("");
	const [at, setAt] = useState(0);

	const all = useMemo<readonly Command[]>(
		() => [
			{ id: "new", group: "New task", label: "New task", hint: "N", run: () => compose(null) },
			...projects.map((repository) => ({
				id: `new:${repository}`,
				group: "New task" as const,
				label: `New task in ${nameOf(repository)}`,
				hint: repository,
				repository,
				run: () => compose(repository),
			})),
			...PAGES.map(([view, label]) => ({
				id: `page:${view}`,
				group: "Go to" as const,
				label,
				hint: "Page",
				run: () => go({ view, task: null }),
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
			...[...tasks]
				.sort(
					(a, b) => STAND_ORDER.indexOf(standOf(a)) - STAND_ORDER.indexOf(standOf(b)) || b.startedAt - a.startedAt,
				)
				.map((task) => ({
					id: `task:${task.id}`,
					group: "Tasks" as const,
					label: titleOf(task.goal),
					hint: `${nameOf(task.repository)} · ${labelOf(task)}`,
					repository: task.repository,
					stand: standOf(task),
					run: () => go({ view: "home", task: task.id }),
				})),
		],
		[apps, tasks, projects, go, compose],
	);

	const shown = useMemo(
		() =>
			all
				.map((command, order) => ({
					command,
					order,
					score: rank(`${command.label} ${command.repository ?? ""}`, typed),
				}))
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
			<div aria-label="Commands" aria-modal="true" className={styles.palette} role="dialog">
				<input
					aria-activedescendant={shown[active] !== undefined ? `rocket-command-${active}` : undefined}
					aria-controls="rocket-commands"
					aria-expanded="true"
					aria-label="Search tasks, pages and commands"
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
						} else if (event.key === "Escape") {
							event.preventDefault();
							close();
						}
					}}
					placeholder="Search tasks, pages and commands"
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
								{command.repository !== undefined ? (
									<Avatar repository={command.repository} stand={command.stand} />
								) : command.icon !== undefined ? (
									<span className={styles.avatar}>
										<command.icon />
									</span>
								) : (
									<span className={styles.avatar} />
								)}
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
