// Primary sidebar (Home, Inbox, Threads, Projects, then the projects and the latest threads) and Settings navigation
// sidebar.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowBackIcon,
	CloseIcon,
	FolderIcon,
	HomeIcon,
	InboxIcon,
	MenuIcon,
	SearchIcon,
	SettingsIcon,
	useMe,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "../app.module.css";
import type { SwitchableApp } from "../hooks/use-apps.ts";
import { SidebarProjects } from "../projects/sidebar-projects.tsx";
import type { Somewhere } from "../projects/thread-counts.tsx";
import { type Go, type Screen, SETTINGS_GROUPS, settingsLabel } from "../route.ts";
import { AppSwitcher } from "./app-switcher.tsx";

/** Signed-in person's display name in the sidebar footer. */
function SideWho() {
	const me = useMe();
	const name = me?.kind === "person" ? me.name.trim() : "";
	if (name === "") return <span className={styles.sideWho} />;
	return (
		<span className={styles.sideWho} data-rocket-who={name} title={name}>
			{name}
		</span>
	);
}

export function Sidebar({
	apps,
	waiting,
	screen,
	go,
	search,
	searchKeys,
	place,
	makeProject,
	rows,
}: {
	readonly place: WorkspaceId;
	readonly makeProject: () => void;
	/** Every thread with its project; the latest ones show under the projects. */
	readonly rows: readonly Somewhere[];
	readonly apps: readonly SwitchableApp[];
	/** How many threads need their person, on the Inbox. */
	readonly waiting: number;
	readonly screen: Screen;
	readonly go: Go;
	readonly search: () => void;
	readonly searchKeys: string | null;
}) {
	const [open, setOpen] = useState(false);
	// On a phone the projects fold back once a page is picked.
	const where = `${screen.view}/${screen.space ?? ""}/${screen.thread ?? ""}`;
	useEffect(() => {
		if (where !== "home//") setOpen(false);
	}, [where]);

	return (
		<nav className={styles.side} data-open={open ? "" : undefined}>
			<div className={styles.brand}>
				<button
					aria-controls="rocket-side-more"
					aria-expanded={open}
					aria-label={open ? "Close sidebar" : "Open sidebar"}
					className={`${styles.navIcon} ${styles.sideToggle}`}
					data-rocket-side-toggle=""
					onClick={() => setOpen((was) => !was)}
					title={open ? "Close sidebar" : "Open sidebar"}
					type="button"
				>
					{open ? <CloseIcon /> : <MenuIcon />}
				</button>
				<AppSwitcher apps={apps} />
				<button
					aria-label="New project"
					className={styles.navIcon}
					data-rocket-new=""
					onClick={makeProject}
					title="New project (N)"
					type="button"
				>
					<AddIcon />
				</button>
				<button
					aria-label="Search projects and commands"
					className={styles.navIcon}
					data-rocket-search=""
					onClick={search}
					title={`Search (${searchKeys ?? "/"})`}
					type="button"
				>
					<SearchIcon />
				</button>
			</div>

			<div className={styles.sideNav}>
				{[
					["home", "Home", <HomeIcon key="home" />, 0] as const,
					["inbox", "Inbox", <InboxIcon key="inbox" />, waiting] as const,
					["threads", "Threads", <ViewAgendaIcon key="threads" />, rows.length] as const,
					["projects", "Projects", <FolderIcon key="projects" />, 0] as const,
				].map(([view, label, icon, badge]) => {
					const current = screen.space === undefined && screen.thread === undefined && screen.view === view;
					return (
						<button
							aria-current={current ? "page" : undefined}
							className={current ? `${styles.nav} ${styles.navOpen}` : styles.nav}
							data-rocket-nav={view}
							key={view}
							onClick={() => {
								setOpen(false);
								go({ view });
							}}
							type="button"
						>
							{icon}
							<span>{label}</span>
							{badge > 0 ? (
								<span className={view === "inbox" ? styles.badge : `${styles.badge} ${styles.badgeCount}`}>
									{badge}
								</span>
							) : null}
						</button>
					);
				})}
			</div>

			<div className={styles.sideMore} id="rocket-side-more">
				<SidebarProjects go={go} make={makeProject} place={place} rows={rows} screen={screen} />
			</div>

			<div className={styles.sideFoot}>
				<SideWho />
				<button
					aria-label="Settings"
					className={styles.navIcon}
					data-rocket-nav="settings"
					onClick={() => go({ view: "settings" })}
					title="Settings: notifications, login, schedules, stats, API"
					type="button"
				>
					<SettingsIcon />
				</button>
			</div>
		</nav>
	);
}

/** Settings sidebar replacing the main rail while a Settings page is open. */
export function SettingsNav({
	screen,
	go,
	leave,
}: {
	readonly screen: Screen;
	readonly go: Go;
	readonly leave: () => void;
}) {
	return (
		<nav aria-label="Settings" className={`${styles.side} ${styles.settingsSide}`}>
			<button className={styles.settingsBack} data-rocket-settings-back="" onClick={leave} type="button">
				<ArrowBackIcon />
				Back
			</button>
			<div className={styles.settingsNav}>
				{SETTINGS_GROUPS.map((group) => (
					<section aria-label={group.label} key={group.label}>
						<h2 className={styles.settingsGroup}>{group.label}</h2>
						{group.views.map((view) => (
							<button
								aria-current={screen.view === view ? "page" : undefined}
								className={screen.view === view ? `${styles.nav} ${styles.navOpen}` : styles.nav}
								data-rocket-nav={view === "settings" ? "settings-general" : view}
								key={view}
								onClick={() => go({ view })}
								type="button"
							>
								<span>{settingsLabel(view)}</span>
							</button>
						))}
					</section>
				))}
			</div>
		</nav>
	);
}
