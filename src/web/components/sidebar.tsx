// Primary sidebar (Home, Inbox, Board, Threads/Projects tabs, quick task actions with error feedback) and Settings
// navigation sidebar.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowBackIcon,
	ChevronRightIcon,
	ErrorLine,
	ExpandMoreIcon,
	FolderIcon,
	HomeIcon,
	InboxIcon,
	SearchIcon,
	SettingsIcon,
	useMe,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ago, isMoving, labelOf, nameOf, needsPerson, type Stand, standOf, titleOf } from "../../domain/task-view.ts";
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
import { RepoPicker } from "./repo-picker.tsx";

const SECTIONS: readonly { readonly key: string; readonly title: string; readonly has: readonly Stand[] }[] = [
	{ key: "ready", title: "Needs you", has: ["waiting", "ready", "stopped"] },
	{ key: "working", title: "Working", has: ["working", "reviewing"] },
	{ key: "merged", title: "Merged", has: ["merged"] },
];

/** One task row in the sidebar with hover quick-actions (`Merge`/`Done`/`Stop`) and inline error surfacing. */
function SideRow({
	task,
	open,
	go,
	inTree = false,
}: {
	readonly task: Task;
	readonly open: boolean;
	readonly go: Go;
	readonly inTree?: boolean;
}) {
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
					{inTree ? null : <Avatar repository={task.repository} />}
					{isMoving(task) && task.doing !== "" ? (
						<Doing task={task} />
					) : (
						<span className={styles.word} data-tone={stand}>
							{inTree ? labelOf(task) : `${nameOf(task.repository)} · ${labelOf(task)}`}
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
	projects,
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
	readonly projects: readonly string[];
	readonly screen: Screen;
	readonly go: Go;
	readonly compose: (repository: string | null) => void;
	readonly search: () => void;
	readonly searchKeys: string | null;
}) {
	const [tab, setTab] = useState<"threads" | "projects">("threads");
	const [folded, setFolded] = useState<readonly string[]>(["merged"]);
	const [adding, setAdding] = useState("");

	const fold = (key: string) =>
		setFolded(folded.includes(key) ? folded.filter((one) => one !== key) : [...folded, key]);

	const rows = (own: readonly Task[], inTree = false) =>
		own.map((task) => <SideRow go={go} inTree={inTree} key={task.id} open={task.id === screen.task} task={task} />);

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
	const weight = (task: Task) => (needsPerson(task) ? 0 : isMoving(task) ? 1 : 2);
	const trees = projects
		.map((repository) => {
			const own = tasks
				.filter((task) => task.repository === repository)
				.sort((a, b) => weight(a) - weight(b) || b.startedAt - a.startedAt);
			return { repository, own, need: own.filter(needsPerson).length, working: own.filter(isMoving).length };
		})
		.sort((a, b) => Number(b.need > 0) - Number(a.need > 0) || Number(b.working > 0) - Number(a.working > 0));

	return (
		<nav className={styles.side}>
			<div className={styles.brand}>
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
							screen.space === undefined &&
							screen.task === null &&
							(screen.project ?? null) === null &&
							screen.view === view
								? `${styles.nav} ${styles.navOpen}`
								: styles.nav
						}
						data-rocket-nav={view}
						key={view}
						onClick={() => go({ view, task: null })}
						type="button"
					>
						{icon}
						<span>{label}</span>
						{badge > 0 ? <span className={styles.badge}>{badge}</span> : null}
					</button>
				))}
			</div>

			<SidebarProjects go={go} make={makeProject} place={place} screen={screen} />

			<div className={styles.sideTabs} role="tablist">
				<button aria-selected={tab === "threads"} onClick={() => setTab("threads")} role="tab" type="button">
					Threads
				</button>
				<button
					aria-selected={tab === "projects"}
					data-rocket-tab="projects"
					onClick={() => setTab("projects")}
					role="tab"
					type="button"
				>
					Repositories
				</button>
			</div>

			{tab === "threads" ? (
				<div className={styles.lists}>
					<section data-rocket-section="ready">
						{rows(inbox)}
						{inbox.length === 0 ? <p className={styles.none}>Nothing needs you.</p> : null}
					</section>
					{group(SECTIONS[1]!, false)}
					{group(SECTIONS[2]!, true)}
				</div>
			) : (
				<>
					<div className={`${styles.lists} ${styles.listsFit}`} data-rocket-projects={projects.length}>
						{trees.map(({ repository, own, need, working }) => {
							const closed = folded.includes(repository);
							const open = closed ? own.filter((task) => task.id === screen.task) : own;
							return (
								<section className={styles.treeGroup} data-rocket-tree={repository} key={repository}>
									<div className={styles.treeHead}>
										<button
											aria-expanded={!closed}
											className={styles.treeFold}
											onClick={() => fold(repository)}
											title={closed ? "Show its threads" : "Hide its threads"}
											type="button"
										>
											{closed ? <ChevronRightIcon /> : <ExpandMoreIcon />}
										</button>
										<button
											className={
												screen.project === repository
													? `${styles.treeName} ${styles.treeOpen}`
													: styles.treeName
											}
											data-rocket-open-project={repository}
											onClick={() => go({ view: "home", task: null, project: repository })}
											title={`Open ${repository === "" ? "Scratch" : repository}`}
											type="button"
										>
											<Avatar repository={repository} />
											<span>{nameOf(repository)}</span>
											{need > 0 ? (
												<span className={styles.pill} data-tone="warning" title="Need you">
													{need}
												</span>
											) : null}
											{working > 0 ? (
												<span className={styles.pill} data-tone="info" title="Working">
													{working}
												</span>
											) : null}
											{need + working === 0 ? <span className={styles.count}>{own.length}</span> : null}
										</button>
										<button
											aria-label={`New task in ${nameOf(repository)}`}
											className={styles.treeNew}
											onClick={() => compose(repository)}
											title={`New task in ${repository}`}
											type="button"
										>
											<AddIcon />
										</button>
									</div>
									{open.length > 0 ? <div className={styles.tree}>{rows(open, true)}</div> : null}
								</section>
							);
						})}
						{projects.length === 0 ? <p className={styles.none}>No repositories yet.</p> : null}
					</div>
					<div className={styles.addProject} title="Open a repository's project page">
						<AddIcon />
						<RepoPicker
							className={styles.repo}
							known={[]}
							name="add-project"
							onChange={setAdding}
							onEnter={(event) => {
								const repository = adding
									.trim()
									.replace(/^https?:\/\/github\.com\//, "")
									.replace(/(\.git|\/)$/, "");
								if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) return;
								event.preventDefault();
								setAdding("");
								go({ view: "home", task: null, project: repository });
							}}
							onPick={(repository) => {
								setAdding("");
								go({ view: "home", task: null, project: repository });
							}}
							placeholder="Add a repository…"
							value={adding}
						/>
					</div>
				</>
			)}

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
