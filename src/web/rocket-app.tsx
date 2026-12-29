// Root Rocket app shell: provides page-scoped contexts (updates, repositories, live tasks ref), handles keyboard
// shortcuts, browser notifications, tab title badge, sidebar/settings rail switching, and page routing.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type AppProps, type Target, useCommand, useCommandKeys } from "@earendil-works/pi-roam/v1/web";
import { useChrome, useTitleRow } from "@earendil-works/pi-roam/v1/web/chrome";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { plain } from "../domain/words.ts";
import styles from "./app.module.css";
import { RocketSearch } from "./commands.ts";
import { HostStatus } from "./components/host-status.tsx";
import { Palette } from "./components/palette.tsx";
import { SettingsNav, Sidebar } from "./components/sidebar.tsx";
import { UpdateNotice } from "./components/update-notice.tsx";
import { useSwitchableApps } from "./hooks/use-apps.ts";
import { RepositoriesProvider } from "./hooks/use-repositories.tsx";
import { UpdatesProvider } from "./hooks/use-updates.tsx";
import { ApiPage } from "./pages/api.tsx";
import { GitHubPage } from "./pages/github.tsx";
import { HomePage } from "./pages/home.tsx";
import { InboxPage } from "./pages/inbox.tsx";
import { SchedulesPage } from "./pages/schedules.tsx";
import { GeneralSettingsPage, LoginPage, NotificationsPage } from "./pages/settings.tsx";
import { StatsPage } from "./pages/stats.tsx";
import { ThreadsPage } from "./pages/threads.tsx";
import { NewProject } from "./projects/new-project.tsx";
import { ProjectView } from "./projects/project-view.tsx";
import { ProjectsPage } from "./projects/projects-page.tsx";
import { useThreadCounts } from "./projects/thread-counts.tsx";
import { isUnderSettings, type Screen, type View } from "./route.ts";

/** Where Rocket's projects live: the app's root workspace, or the nearest non-session workspace above the address. */
function placeOf(root: WorkspaceId | null, path: AppProps<Screen>["path"]): WorkspaceId {
	if (root !== null) return root;
	for (let at = path.length - 1; at >= 0; at--) {
		const row = path[at]!;
		if (row.kind !== "pi.sessions.session") return row.workspace;
	}
	return PI_WORKSPACE;
}

/** The browser tab's page name for each of Rocket's pages. */
const PAGE_TITLES: Record<View, string> = {
	home: "Home",
	inbox: "Inbox",
	threads: "Threads",
	projects: "Projects",
	schedules: "Schedules",
	stats: "Stats",
	api: "API",
	github: "GitHub",
	settings: "Settings",
	notifications: "Notifications",
	login: "Login",
};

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
	const threads = useThreadCounts(place);
	const working = threads.working;
	const waiting = threads.needs;
	const rows = threads.rows;
	const { value: screen, go } = route;

	const [notify, setNotify] = useState(() =>
		typeof Notification === "undefined" ? "denied" : Notification.permission,
	);
	const told = useRef<ReadonlySet<string> | null>(null);

	const pageTitle = screen.space !== undefined ? "Projects" : PAGE_TITLES[screen.view];

	// The tab's title names the page and counts what needs its person.
	useEffect(() => {
		const base = `${pageTitle} · Rocket`;
		document.title = waiting > 0 ? `(${waiting}) ${base}` : base;
	}, [pageTitle, waiting]);

	useEffect(
		() => () => {
			document.title = document.title.replace(/^\(\d+\) /, "");
		},
		[],
	);

	// A thread that comes to need its person while the tab is hidden notifies.
	useEffect(() => {
		const calling = rows?.filter((one) => one.thread.status === "needs") ?? [];
		const before = told.current;
		told.current = new Set(calling.map((one) => `${one.space}:${one.thread.id}`));
		if (before === null || notify !== "granted" || !document.hidden) return;
		for (const one of calling) {
			const key = `${one.space}:${one.thread.id}`;
			if (before.has(key)) continue;
			const note = new Notification(`${one.name}: ${one.thread.title}`, {
				body: plain(one.thread.report).slice(0, 200),
				tag: key,
			});
			note.onclick = () => {
				window.focus();
				go({ view: "projects", space: one.space, thread: one.thread.id });
			};
		}
	}, [rows, notify, go]);

	const topEnd = useTopEnd();
	useChrome(false);

	const [palette, setPalette] = useState(false);
	const [making, setMaking] = useState(false);
	useCommand(RocketSearch, () => setPalette((isOpen) => !isOpen));
	const paletteKeys = useCommandKeys(RocketSearch);

	const settingsOpen = isUnderSettings(screen);
	const leftFrom = useRef<Screen>({ view: "home" });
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
			else if (event.key === "n") setMaking(true);
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [go, palette, settingsOpen]);

	return (
		<UpdatesProvider>
			<RepositoriesProvider>
				<div
					className={styles.app}
					data-rocket-app=""
					data-rocket-settings={settingsOpen ? "" : undefined}
					style={{ "--top-end": `${topEnd}px` } as CSSProperties}
				>
					{palette ? <Palette apps={apps} close={() => setPalette(false)} go={go} place={place} /> : null}

					{threads.watchers}
					{making ? <NewProject close={() => setMaking(false)} go={go} place={place} /> : null}

					{settingsOpen ? (
						<SettingsNav go={go} leave={() => go(leftFrom.current)} screen={screen} />
					) : (
						<Sidebar
							apps={apps}
							go={go}
							makeProject={() => setMaking(true)}
							place={place}
							rows={rows ?? []}
							screen={screen}
							search={() => setPalette(true)}
							searchKeys={paletteKeys}
							waiting={waiting}
						/>
					)}

					<div className={styles.stage}>
						<main className={settingsOpen ? `${styles.main} ${styles.settingsMain}` : styles.main}>
							{screen.space !== undefined ? (
								<ProjectView go={go} key={screen.space} place={place} screen={screen} space={screen.space} />
							) : screen.view === "inbox" ? (
								<InboxPage go={go} rows={rows} tab={screen.inbox ?? "needs"} />
							) : screen.view === "threads" ? (
								<ThreadsPage go={go} rows={rows} />
							) : screen.view === "projects" ? (
								<ProjectsPage go={go} make={() => setMaking(true)} place={place} />
							) : screen.view === "schedules" ? (
								<SchedulesPage go={go} place={place} />
							) : screen.view === "stats" ? (
								<StatsPage rows={rows} />
							) : screen.view === "api" ? (
								<ApiPage place={place} />
							) : screen.view === "github" ? (
								<GitHubPage />
							) : screen.view === "settings" ? (
								<GeneralSettingsPage />
							) : screen.view === "notifications" ? (
								<NotificationsPage notify={notify} setNotify={setNotify} />
							) : screen.view === "login" ? (
								<LoginPage />
							) : (
								<HomePage go={go} place={place} rows={rows} working={working} waiting={waiting} />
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
							<HostStatus />
							<UpdateNotice settings={() => go({ view: "settings" })} />
						</footer>
					</div>
				</div>
			</RepositoriesProvider>
		</UpdatesProvider>
	);
}
