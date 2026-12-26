// Root Rocket app shell: provides page-scoped contexts (updates, repositories, live tasks ref), handles keyboard
// shortcuts, browser notifications, tab title badge, sidebar/settings rail switching, and page routing.

import { type AppProps, type Target, useCommand, useCommandKeys } from "@earendil-works/pi-roam/v1/web";
import { useChrome, useTitleRow } from "@earendil-works/pi-roam/v1/web/chrome";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { isMoving, labelOf, nameOf, needsPerson, standOf, titleOf } from "../domain/task-view.ts";
import { plain } from "../domain/words.ts";
import styles from "./app.module.css";
import { RocketNewTask, RocketSearch } from "./commands.ts";
import { Palette } from "./components/palette.tsx";
import { SettingsNav, Sidebar } from "./components/sidebar.tsx";
import { UpdateNotice } from "./components/update-notice.tsx";
import { useFailures, useSavedProjects } from "./hooks/use-admin.ts";
import { useSwitchableApps } from "./hooks/use-apps.ts";
import { RepositoriesProvider } from "./hooks/use-repositories.tsx";
import { placeOf, TasksRefContext, useTasks, useWorkspaceId } from "./hooks/use-tasks.ts";
import { UpdatesProvider } from "./hooks/use-updates.tsx";
import { ApiPage } from "./pages/api.tsx";
import { AutomationsPage } from "./pages/automations.tsx";
import { BoardPage } from "./pages/board.tsx";
import { HomePage } from "./pages/home.tsx";
import { RocketInboxPage, useRocketInbox } from "./pages/inbox.tsx";
import { ProjectPage } from "./pages/project.tsx";
import { ProjectsPage as RepositoriesPage } from "./pages/projects.tsx";
import { GeneralSettingsPage, LoginPage, NotificationsPage } from "./pages/settings.tsx";
import { StatsPage } from "./pages/stats.tsx";
import { TaskPage } from "./pages/task.tsx";
import { NewProject } from "./projects/new-project.tsx";
import { ProjectView } from "./projects/project-view.tsx";
import { ProjectsPage } from "./projects/projects-page.tsx";
import { useThreadCounts } from "./projects/thread-counts.tsx";
import { isUnderSettings, type Screen } from "./route.ts";
import type { Task } from "./types.ts";

/** Width reserved at the end of Pi Roam's shared title row, if active. */
function useTopEnd(): number {
	const row = useTitleRow();
	const [end, setEnd] = useState(0);
	useEffect(() => {
		if (row === null) return setEnd(0);
		const read = () => {
			const last = row.free().at(-1);
			setEnd(last === undefined ? 0 : Math.max(0, Math.round(window.innerWidth - last.right)));
		};
		read();
		return row.watch(read);
	}, [row]);
	return end;
}

export function RocketAppView({ root, path, focus, route }: AppProps<Screen>) {
	const place = placeOf(root, path);
	const appTarget = useMemo<Target | null>(
		() => focus ?? (path.length > 0 ? { kind: "workspace", workspace: path[path.length - 1]!.workspace } : null),
		[focus, path],
	);
	const apps = useSwitchableApps(appTarget);
	const placeId = useWorkspaceId(place);
	const tasks = useTasks(place);
	const tasksRef = useRef<readonly Task[]>(tasks);
	tasksRef.current = tasks;

	const inbox = useRocketInbox(placeId, tasks);
	const [picked, setPicked] = useState<string | null>(null);
	const { value: screen, go } = route;
	const open = tasks.find((task) => task.id === screen.task);
	const inProject = screen.project ?? null;
	const savedProjects = useSavedProjects();
	// Repositories worked in, instructed, or open now: a project is visible before its first task.
	const projects = useMemo(
		() => [
			...new Set([
				...tasks.map((task) => task.repository),
				...savedProjects,
				...(inProject !== null ? [inProject] : []),
			]),
		],
		[tasks, savedProjects, inProject],
	);
	const threads = useThreadCounts(place);
	const working = tasks.filter(isMoving).length + threads.working;
	const failures = useFailures(place);
	/** What the Inbox holds; a project's threads ask in their project instead. */
	const asking = (inbox.count ?? 0) + failures.length;
	const waiting = asking + threads.needs;

	const [notify, setNotify] = useState(() =>
		typeof Notification === "undefined" ? "denied" : Notification.permission,
	);
	const told = useRef<ReadonlySet<string> | null>(null);

	useEffect(() => {
		const bare = document.title.replace(/^\(\d+\) /, "");
		document.title = waiting > 0 ? `(${waiting}) ${bare}` : bare;
		const calling = tasks.filter(needsPerson);
		const before = told.current;
		told.current = new Set(calling.map((task) => `${task.id}:${standOf(task)}`));
		if (before === null || notify !== "granted" || !document.hidden) return;
		for (const task of calling) {
			if (before.has(`${task.id}:${standOf(task)}`)) continue;
			const note = new Notification(`${labelOf(task)}: ${titleOf(task.goal)}`, {
				body: task.waiting ? plain(task.said).slice(0, 200) : nameOf(task.repository),
				tag: task.id,
			});
			note.onclick = () => {
				window.focus();
				go({ view: "home", task: task.id });
			};
		}
	}, [tasks, waiting, notify, go]);

	useEffect(
		() => () => {
			document.title = document.title.replace(/^\(\d+\) /, "");
		},
		[],
	);

	const compose = (repository: string | null) => {
		setPicked(repository);
		go({ view: "home", task: null });
	};

	const topEnd = useTopEnd();
	useChrome(false);

	const [palette, setPalette] = useState(false);
	const [making, setMaking] = useState(false);
	useCommand(RocketSearch, () => setPalette((isOpen) => !isOpen));
	useCommand(RocketNewTask, () => go({ view: "home", task: null }));
	const paletteKeys = useCommandKeys(RocketSearch);

	const settingsOpen = isUnderSettings(screen);
	const leftFrom = useRef<Screen>({ view: "home", task: null });
	useEffect(() => {
		if (!settingsOpen) leftFrom.current = screen;
	}, [screen, settingsOpen]);

	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const typing =
				event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]");
			// Pi Roam hides its own command dispatcher when chrome is off, so capture mod+K here too.
			if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
				if (event.defaultPrevented) return;
				event.preventDefault();
				setPalette((isOpen) => !isOpen);
				return;
			}
			if (settingsOpen && event.key === "Escape" && !palette) {
				if (document.querySelector('[role="menu"], [role="listbox"]')) return;
				event.preventDefault();
				go(leftFrom.current);
				return;
			}
			if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key === "/") setPalette(true);
			else if (event.key === "n") go({ view: "home", task: null });
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [go, palette, settingsOpen]);

	return (
		<UpdatesProvider>
			<RepositoriesProvider>
				<TasksRefContext.Provider value={tasksRef}>
					<div
						className={styles.app}
						data-rocket-app=""
						data-rocket-settings={settingsOpen ? "" : undefined}
						style={{ "--top-end": `${topEnd}px` } as CSSProperties}
					>
						{palette ? (
							<Palette
								apps={apps}
								close={() => setPalette(false)}
								compose={compose}
								go={go}
								projects={projects}
								tasks={tasks}
							/>
						) : null}

						{threads.watchers}
						{making ? <NewProject close={() => setMaking(false)} go={go} place={place} /> : null}

						{settingsOpen ? (
							<SettingsNav go={go} leave={() => go(leftFrom.current)} screen={screen} />
						) : (
							<Sidebar
								apps={apps}
								compose={compose}
								go={go}
								makeProject={() => setMaking(true)}
								place={place}
								projects={projects}
								screen={screen}
								search={() => setPalette(true)}
								searchKeys={paletteKeys}
								tasks={tasks}
								waiting={asking}
							/>
						)}

						<div className={styles.stage}>
							<main className={settingsOpen ? `${styles.main} ${styles.settingsMain}` : styles.main}>
								{screen.space !== undefined ? (
									<ProjectView go={go} key={screen.space} place={place} screen={screen} space={screen.space} />
								) : inProject !== null ? (
									<ProjectPage
										go={go}
										key={inProject}
										open={open}
										place={place}
										project={inProject}
										screen={screen}
										tasks={tasks}
									/>
								) : open !== undefined ? (
									<TaskPage go={(tab) => go({ ...screen, tab })} key={open.id} tab={screen.tab} task={open} />
								) : screen.view === "feed" ? (
									<RocketInboxPage
										failures={failures}
										inbox={inbox}
										openAutomations={() => go({ view: "automations", task: null })}
										openTask={(task) => go({ view: "home", task })}
									/>
								) : screen.view === "board" ? (
									<BoardPage go={go} tasks={tasks} />
								) : screen.view === "projects" ? (
									<ProjectsPage go={go} make={() => setMaking(true)} place={place} />
								) : screen.view === "repositories" ? (
									<RepositoriesPage projects={projects} />
								) : screen.view === "automations" ? (
									<AutomationsPage go={go} place={place} projects={projects} />
								) : screen.view === "stats" ? (
									<StatsPage tasks={tasks} />
								) : screen.view === "api" ? (
									<ApiPage place={place} />
								) : screen.view === "settings" ? (
									<GeneralSettingsPage />
								) : screen.view === "notifications" ? (
									<NotificationsPage notify={notify} setNotify={setNotify} />
								) : screen.view === "login" ? (
									<LoginPage />
								) : (
									<HomePage go={go} picked={picked} place={place} projects={projects} tasks={tasks} />
								)}
							</main>

							<footer className={styles.status}>
								<span>
									<span className={`${styles.dot} ${working > 0 ? styles.working : ""}`} />
									{working} working
								</span>
								<span className={waiting > 0 ? styles.need : undefined} data-rocket-need={waiting}>
									{waiting} {waiting === 1 ? "needs" : "need"} you
								</span>
								{notify === "default" ? (
									<button
										className={styles.link}
										onClick={() => void Notification.requestPermission().then(setNotify)}
										type="button"
									>
										Notify me
									</button>
								) : null}
								<UpdateNotice settings={() => go({ view: "settings", task: null })} />
							</footer>
						</div>
					</div>
				</TasksRefContext.Provider>
			</RepositoriesProvider>
		</UpdatesProvider>
	);
}
