// Primary sidebar (Home, Inbox, Projects, Board, projects, task list with quick actions) and Settings navigation sidebar.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowBackIcon,
	ChevronRightIcon,
	CloseIcon,
	ErrorLine,
	ExpandMoreIcon,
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
import { ago, isMoving, labelOf, nameOf, type Stand, standOf, titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import type { SwitchableApp } from "../hooks/use-apps.ts";
import { useTaskActions } from "../hooks/use-task-actions.ts";
import { SidebarProjects } from "../projects/sidebar-projects.tsx";
import { type Go, type Screen, SETTINGS_GROUPS, settingsLabel } from "../route.ts";
import { canCloseQuick, type Task } from "../types.ts";
import { AppSwitcher } from "./app-switcher.tsx";
import { Avatar } from "./avatar.tsx";
import { Doing } from "./doing.tsx";
import { PullBadge } from "./pull.tsx";

const SECTIONS: readonly { readonly key: string; readonly title: string; readonly has: readonly Stand[] }[] = [
	{ key: "ready", title: "Needs you", has: ["waiting", "ready", "stopped"] },
	{ key: "working", title: "Working", has: ["working", "reviewing"] },
	{ key: "merged", title: "Merged", has: ["merged"] },
];

/** One task row in the sidebar with hover quick-actions (`Merge`/`Done`/`Stop`) and inline error surfacing. */
function SideRow({ task, open, go }: { readonly task: Task; readonly open: boolean; readonly go: Go }) {
	const actions = useTaskActions(task);
	const stand = standOf(task);
	const quick =
		task.can.edit === undefined
			? null
			: stand === "ready" || canCloseQuick(task)
				? "merge"
				: isMoving(task)
					? "stop"
					: null;

	return (
		<div className={open ? `${styles.item} ${styles.itemOpen}` : styles.item}>
			<button
				className={styles.itemMain}
				data-rocket-task={task.status}
				onClick={() => go({ view: "home", task: task.id })}
				type="button"
			>
				<span className={styles.itemTitle}>{titleOf(task.goal)}</span>
				<span className={styles.about}>
					<i className={`${styles.dot} ${styles[stand]}`} />
					<Avatar repository={task.repository} />
					{isMoving(task) && task.doing !== "" ? (
						<Doing task={task} />
					) : (
						<span className={styles.word} data-tone={stand}>
							{`${nameOf(task.repository)} · ${labelOf(task)}`}
						</span>
					)}
				</span>
			</button>
			<span className={styles.age}>{ago(task.startedAt)}</span>
			{quick !== null ? (
				<button
					className={quick === "stop" ? `${styles.quick} ${styles.quickStop}` : styles.quick}
					data-rocket-quick={quick}
					disabled={actions.pending}
					onClick={() => void (quick === "stop" ? actions.stop() : actions.merge())}
					type="button"
				>
					{quick === "stop" ? "Stop" : task.quick ? "Done" : "Merge"}
				</button>
			) : null}
			<PullBadge task={task} />
			{actions.error !== undefined && actions.error !== "" ? (
				<div className={styles.sideError}>
					<ErrorLine text={actions.error} />
				</div>
			) : null}
		</div>
	);
}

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
	tasks,
	screen,
	go,
	compose,
	search,
	searchKeys,
	place,
	makeProject,
}: {
	readonly place: WorkspaceId;
	readonly makeProject: () => void;
	readonly apps: readonly SwitchableApp[];
	readonly waiting: number;
	readonly tasks: readonly Task[];
	readonly screen: Screen;
	readonly go: Go;
	readonly compose: (repository: string | null) => void;
	readonly search: () => void;
	readonly searchKeys: string | null;
}) {
	const [folded, setFolded] = useState<readonly string[]>(["merged"]);
	const [open, setOpen] = useState(false);
	// On a phone the extra lists fold back once a page is picked.
	const where = `${screen.view}/${screen.space ?? ""}/${screen.task ?? ""}/${screen.thread ?? ""}`;
	useEffect(() => {
		if (where !== "") setOpen(false);
	}, [where]);

	const fold = (key: string) =>
		setFolded(folded.includes(key) ? folded.filter((one) => one !== key) : [...folded, key]);

	const rows = (own: readonly Task[]) =>
		own.map((task) => <SideRow go={go} key={task.id} open={task.id === screen.task} task={task} />);

	const group = (section: (typeof SECTIONS)[number], big: boolean) => {
		const own = tasks.filter((task) => section.has.includes(standOf(task)));
		const closed = folded.includes(section.key);
		if (own.length === 0) return null;
		return (
			<section className={big ? styles.groupEnd : undefined} data-rocket-section={section.key} key={section.key}>
				<button
					aria-expanded={!closed}
					className={big ? `${styles.section} ${styles.sectionBig}` : styles.section}
					onClick={() => fold(section.key)}
					type="button"
				>
					<span>{section.title}</span>
					<span className={styles.count}>{own.length}</span>
					{closed ? <ChevronRightIcon /> : <ExpandMoreIcon />}
				</button>
				{rows(closed ? own.filter((task) => task.id === screen.task) : own)}
			</section>
		);
	};

	const inbox = tasks.filter((task) => SECTIONS[0]!.has.includes(standOf(task)));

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
					aria-label="New task"
					className={styles.navIcon}
					data-rocket-new=""
					onClick={() => compose(null)}
					title="New task (N)"
					type="button"
				>
					<AddIcon />
				</button>
				<button
					aria-label="Search tasks and commands"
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
					["feed", "Inbox", <InboxIcon key="feed" />, waiting] as const,
					["projects", "Projects", <FolderIcon key="projects" />, 0] as const,
					["board", "Board", <ViewAgendaIcon key="board" />, 0] as const,
				].map(([view, label, icon, badge]) => (
					<button
						className={
							screen.space === undefined && screen.task === null && screen.view === view
								? `${styles.nav} ${styles.navOpen}`
								: styles.nav
						}
						data-rocket-nav={view}
						key={view}
						onClick={() => {
							setOpen(false);
							go({ view, task: null });
						}}
						type="button"
					>
						{icon}
						<span>{label}</span>
						{badge > 0 ? <span className={styles.badge}>{badge}</span> : null}
					</button>
				))}
			</div>

			<div className={styles.sideMore} id="rocket-side-more">
				<SidebarProjects go={go} make={makeProject} place={place} screen={screen} />

				{tasks.length === 0 ? null : (
					<div className={styles.lists}>
						<h2 className={styles.section}>Tasks</h2>
						<section data-rocket-section="ready">
							{rows(inbox)}
							{inbox.length === 0 ? <p className={styles.none}>Nothing needs you.</p> : null}
						</section>
						{group(SECTIONS[1]!, false)}
						{group(SECTIONS[2]!, true)}
					</div>
				)}
			</div>

			<div className={styles.sideFoot}>
				<SideWho />
				<button
					aria-label="Settings"
					className={styles.navIcon}
					data-rocket-nav="settings"
					onClick={() => go({ view: "settings", task: null })}
					title="Settings: notifications, login, automations, stats, API"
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
								onClick={() => go({ view, task: null })}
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
