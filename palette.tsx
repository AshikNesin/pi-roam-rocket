// The command palette: every page, every task and every project's new task, a few letters and Enter away.

import { useMemo, useState } from "react";
import styles from "./app.module.css";
import { Avatar, type Go, nameOf, type Task, titleOf } from "./app.tsx";
import { rank } from "./rank.ts";

type Command = {
	readonly id: string;
	readonly group: "Go to" | "New task" | "Tasks";
	readonly label: string;
	readonly hint: string;
	/** The project its mark shows, if it is about one. */
	readonly repository?: string;
	readonly stand?: string;
	readonly run: () => void;
};

const PAGES = [
	["home", "Home"],
	["feed", "Inbox"],
	["board", "Board"],
	["automations", "Automations"],
	["stats", "Stats"],
	["api", "API"],
	["projects", "Projects"],
	["notifications", "Notifications"],
	["login", "Login"],
	["settings", "Settings"],
] as const;
const STANDS: Record<string, string> = {
	working: "Building",
	reviewing: "In review",
	ready: "Ready for you",
	merged: "Merged",
	stopped: "Stopped",
};
/** Tasks that wait for the person come first, then the moving ones, then the rest. */
const ORDER = ["waiting", "ready", "stopped", "working", "reviewing", "merged"];
const standOf = (task: Task) => (task.waiting && task.status !== "ready" ? "waiting" : task.status);
const MOST = 50;

export function Palette({
	tasks,
	projects,
	go,
	compose,
	close,
}: {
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
			...[...tasks]
				.sort((a, b) => ORDER.indexOf(standOf(a)) - ORDER.indexOf(standOf(b)) || b.startedAt - a.startedAt)
				.map((task) => ({
					id: `task:${task.id}`,
					group: "Tasks" as const,
					label: titleOf(task.goal),
					hint: `${nameOf(task.repository)} · ${standOf(task) === "waiting" ? "Waiting on you" : STANDS[task.status]}`,
					repository: task.repository,
					stand: standOf(task),
					run: () => go({ view: "home", task: task.id }),
				})),
		],
		[tasks, projects, go, compose],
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
				// Untyped, the list keeps its own order; typed, the best match leads.
				.sort((a, b) => (typed.trim() === "" ? 0 : a.score - b.score) || a.order - b.order)
				.slice(0, MOST)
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
		// biome-ignore lint/a11y/noStaticElementInteractions: a click beside the palette closes it; Escape does too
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
					// biome-ignore lint/a11y/noAutofocus: the palette is opened to be typed in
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
