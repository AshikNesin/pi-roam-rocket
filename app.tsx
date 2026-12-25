// The Rocket app, a shell around one loop: say what to build, watch it happen, merge it. A sidebar of every task by
// where it stands; Home, with the composer, what is ready and the projects; Feed, the tasks that wait for a decision
// with the decision on the card; and a task's own page, its chat and its diff.

import { PI_WORKSPACE, Request, type RequestId, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	AddIcon,
	type AppProps,
	ArrowBackIcon,
	ArrowUpwardIcon,
	BoltIcon,
	ChevronRightIcon,
	ErrorLine,
	ExpandMoreIcon,
	FolderIcon,
	HomeIcon,
	InboxIcon,
	type RouteShape,
	SearchIcon,
	SettingsIcon,
	useAction,
	useCommand,
	useCommandKeys,
	useComponent,
	useHeld,
	useHeldEach,
	useMe,
	useThings,
	useWorkspace,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useChrome, useTitleRow } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ComposerProps, Composer as PiComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import styles from "./app.module.css";
import { RocketNewTask, RocketSearch } from "./commands.ts";
import {
	type Activity,
	type Attention,
	type FileDiff,
	type Mode,
	type Proof,
	type TaskFields,
	TaskKind,
	type Usage,
} from "./contract.ts";
import { GrowingTextarea } from "./growing-textarea.tsx";
import { RocketInboxPage, useRocketInbox } from "./inbox.tsx";
import { RocketMark } from "./logo.tsx";
import { Palette } from "./palette.tsx";
import { ProjectThreads } from "./project-threads.tsx";
import { ProofPage } from "./proof.tsx";
import { PullBadge, PullChip } from "./pull.tsx";
import { RepoPicker } from "./repo-picker.tsx";
import { Said } from "./said.tsx";
import { costText, tokensText } from "./stats.ts";
import { type Stand, standOf } from "./threads.ts";
import { UpdateNotice } from "./update-notice.tsx";
import {
	ApiView,
	Automations,
	LoginView,
	NotificationsView,
	ProjectInstructions,
	ProjectsView,
	SettingsView,
	StatsView,
	useFailures,
} from "./views.tsx";
import { plain } from "./words.ts";

const VIEWS = [
	"home",
	"feed",
	"board",
	"projects",
	"automations",
	"stats",
	"api",
	"settings",
	"notifications",
	"login",
] as const;
type View = (typeof VIEWS)[number];

/** The app's piece of the address: nothing (Home), a view's name, or `t/<task>[/diff|/proof]`. */
export type Screen = {
	readonly view: View;
	readonly task: string | null;
	/** The project whose page shows: a repository (owner/name), or "" for Scratch. Left out: no project's page. */
	readonly project?: string | null;
	/** The open task's page beside its chat: left out, the chat. */
	readonly tab?: TaskTab;
};
/** An open task's pages besides its chat, each with its own address. */
const TASK_TABS = ["diff", "proof"] as const;
export type TaskTab = (typeof TASK_TABS)[number];
const tabOf = (segment: string | undefined) => TASK_TABS.find((one) => one === segment);
/** A project's piece of the address: `p/<owner>/<name>`, or `p/scratch`. */
const projectPath = (project: string) => (project === "" ? ["p", "scratch"] : ["p", ...project.split("/")]);

export const rocketRoute: RouteShape<Screen> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: { view: "home", task: null }, inner: [] };
		const view = VIEWS.find((one) => one !== "home" && one === segments[0]);
		if (view !== undefined && segments.length === 1) return { value: { view, task: null }, inner: [] };
		if (segments[0] === "t" && segments[1] !== undefined) {
			const tab = tabOf(segments[2]);
			if (segments.length === 2) return { value: { view: "home", task: segments[1] }, inner: [] };
			if (segments.length === 3 && tab !== undefined)
				return { value: { view: "home", task: segments[1], tab }, inner: [] };
		}
		if (segments[0] === "p") {
			// A project's page, and a thread open in it: p/<owner>/<name>[/t/<task>], p/scratch[/t/<task>].
			const names = segments[1] === "scratch" ? 2 : 3;
			const project = names === 2 ? "" : `${segments[1]}/${segments[2]}`;
			if (segments.length === names && segments[names - 1] !== undefined)
				return { value: { view: "home", task: null, project }, inner: [] };
			if (segments.length === names + 2 && segments[names] === "t")
				return { value: { view: "home", task: segments[names + 1] ?? null, project }, inner: [] };
			const tab = tabOf(segments[names + 2]);
			if (segments.length === names + 3 && segments[names] === "t" && tab !== undefined)
				return { value: { view: "home", task: segments[names + 1] ?? null, project, tab }, inner: [] };
		}
		return undefined;
	},
	format: (value) => {
		const task = value.task === null ? [] : ["t", value.task, ...(value.tab !== undefined ? [value.tab] : [])];
		if (value.project !== undefined && value.project !== null) return [...projectPath(value.project), ...task];
		return value.task !== null ? task : value.view === "home" ? [] : [value.view];
	},
};

const READ = [
	"goal",
	"repository",
	"model",
	"session",
	"reviewer",
	"status",
	"round",
	"pr",
	"note",
	"startedAt",
	"tokens",
	"micros",
	"endedAt",
	"waiting",
	"said",
	"doing",
	"quick",
	"proof",
	"request",
] as const;

// biome-ignore lint/suspicious/noExplicitAny: a held thing's ticks are read loosely on the page
export type Can = any;
export type Task = Pick<
	TaskFields & Usage & Attention & Activity & Mode & Proof & { readonly request: string },
	(typeof READ)[number]
> & {
	readonly id: string;
	readonly can: Can;
};
export type Go = (screen: Screen) => void;

/** Whether a task waits for its person: to merge, to answer, or to pick it up again. */
const needs = (task: Task) => ["ready", "waiting", "stopped"].includes(standOf(task));
const moves = (task: Task) => ["working", "reviewing"].includes(standOf(task));

const LABEL: Record<Stand, string> = {
	waiting: "Waiting on you",
	working: "Building",
	reviewing: "In review",
	ready: "Ready for you",
	merged: "Merged",
	stopped: "Stopped",
};
/** A quick task builds nothing to review or merge: it works, it is its person's turn, it is done. */
const QUICK_LABEL: Partial<Record<Stand, string>> = { working: "Working", waiting: "Your turn", merged: "Done" };
/** How a task stands, in its person's words. */
const labelOf = (task: Task): string => (task.quick ? QUICK_LABEL[standOf(task)] : undefined) ?? LABEL[standOf(task)];
/** Whether its person can close it now: a quick task that came back to them. */
const closes = (task: Task) => task.quick && standOf(task) === "waiting" && task.can.edit !== undefined;

/** The pages kept under Settings, each a section of its own. */
const UNDER_SETTINGS = [
	["settings", "General"],
	["notifications", "Notifications"],
	["login", "Login"],
	["projects", "Projects"],
	["automations", "Automations"],
	["stats", "Stats"],
	["api", "API"],
] as const satisfies readonly (readonly [View, string])[];

/** Settings sections, grouped as a column beside the page they open. */
const SETTINGS_GROUPS: readonly { readonly label: string; readonly views: readonly View[] }[] = [
	{ label: "You", views: ["settings", "notifications", "login"] },
	{ label: "Rocket", views: ["projects", "automations", "stats", "api"] },
];

const settingsLabel = (view: View) => UNDER_SETTINGS.find(([one]) => one === view)?.[1] ?? view;
const underSettings = (screen: Screen) =>
	(screen.project ?? null) === null && screen.task === null && UNDER_SETTINGS.some(([view]) => view === screen.view);

/** The sidebar's sections, the ones that want a person first. */
const SECTIONS: readonly { readonly key: string; readonly title: string; readonly has: readonly Stand[] }[] = [
	{ key: "ready", title: "Needs you", has: ["waiting", "ready", "stopped"] },
	{ key: "working", title: "Working", has: ["working", "reviewing"] },
	{ key: "merged", title: "Merged", has: ["merged"] },
];

/** The tasks of `place`, newest first. */
function useTasks(place: WorkspaceId): readonly Task[] {
	const listed = useThings(place, { kind: TaskKind as never });
	const rows = listed.kind === "ready" ? listed.rows : [];
	const holds = useHeldEach(
		TaskKind.contract,
		rows.map((row) => ({ workspace: place, thing: row.thing })),
		READ as never,
	) as readonly Can[];
	const tasks: Task[] = [];
	rows.forEach((row, at) => {
		const hold = holds[at];
		if (hold?.kind === "ready") tasks.push({ ...hold.held.data, id: row.thing, can: hold.held.can });
	});
	return tasks.sort((a, b) => b.startedAt - a.startedAt);
}

/** What a workspace's hold reads: its id (and no more). */
const WORKSPACE_INFO = ["info"] as const;

/**
 * The workspace's real id: Pi's alias `""` names Pi, but `SessionModels`' admission checks the id against the answers
 * `Gives` keys by Pi's id, so it refuses the alias as not present. Pi's own coding app resolves it the same way.
 */
export function useWorkspaceId(place: WorkspaceId): WorkspaceId | undefined {
	const pi = useWorkspace(place === PI_WORKSPACE ? PI_WORKSPACE : undefined, WORKSPACE_INFO);
	if (place !== PI_WORKSPACE) return place;
	return pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
}

/** Where tasks live: the place the app opens for, or the nearest place above the address that is no session. */
function placeOf(root: WorkspaceId | null, path: AppProps<Screen>["path"]): WorkspaceId {
	if (root !== null) return root;
	for (let at = path.length - 1; at >= 0; at--) {
		const row = path[at]!;
		if (row.kind !== "pi.sessions.session") return row.workspace;
	}
	return PI_WORKSPACE;
}

export const titleOf = (goal: string) => goal.split("\n")[0]!.slice(0, 80);
/** A project's short name; a task with no repository is in Scratch. */
export const nameOf = (repository: string) =>
	repository === "" ? "Scratch" : (repository.split("/")[1] ?? repository);

/** How long ago, in a sidebar's width: "now", "5m", "3h", "2d". */
export function ago(at: number): string {
	const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
	return `${Math.round(minutes / (60 * 24))}d`;
}

/** A project's colour, the same wherever its name shows: told apart at a glance. */
/** A project's two letters: the first of its name's first two words, or its first two letters. */
export function lettersOf(repository: string): string {
	const parts = nameOf(repository)
		.split(/[^\p{L}\p{N}]+/u)
		.filter((part) => part !== "");
	const letters = parts.length > 1 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? "?").slice(0, 2);
	return letters.toUpperCase();
}

/** A project's badge: its two letters in its own colour, and how a task of it stands, if given. */
export function Avatar({ repository, stand }: { readonly repository: string; readonly stand?: string }) {
	let hash = 0;
	for (const letter of repository) hash = (hash * 31 + letter.charCodeAt(0)) % 360;
	return (
		<span aria-hidden="true" className={styles.avatar} style={{ "--hue": String(hash) } as CSSProperties}>
			<span>{lettersOf(repository)}</span>
			{stand !== undefined ? <i className={`${styles.dot} ${styles[stand]}`} /> : null}
		</span>
	);
}

/** What a moving task's session is doing right now, shimmering while it works; nothing for a task that stands. */
export function Doing({ task }: { readonly task: Task }) {
	if (!moves(task) || task.doing === "") return null;
	return (
		<span className={styles.doing} data-rocket-doing="" title={task.doing}>
			{task.doing}
		</span>
	);
}

/**
 * How much of the window's top row Pi Roam keeps at its end (its account menu), in pixels, where Rocket shares that
 * row; 0 where Pi Roam draws its own bar above.
 */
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

/**
 * Runs a person's action on `task`, preferring to answer its open Pi Roam request so the request closes cleanly in the
 * Inbox; falls back to the task's own `edit` method when no open request can be answered.
 */
function useTaskActions(task: Task) {
	const action = useAction();
	const reqHold = useHeld(
		Request,
		task.request !== "" ? { request: task.request as RequestId } : undefined,
		[] as const,
	);
	const respond = reqHold.kind === "ready" ? reqHold.held.can.respond : undefined;
	const stand = standOf(task);

	const merge = () =>
		action.run((ctx) => {
			if (respond !== undefined) {
				if (task.quick && task.status !== "merged") return respond.answer({ answer: { action: "done" } }, ctx);
				if (task.status === "ready") return respond.answer({ answer: { action: "merge" } }, ctx);
			}
			return task.can.edit.merge({}, ctx);
		});

	const stop = () =>
		action.run((ctx) => {
			if (respond !== undefined && stand === "waiting") return respond.answer({ answer: { action: "stop" } }, ctx);
			return task.can.edit.stop({}, ctx);
		});

	const reply = (text: string) =>
		action.run((ctx) => {
			if (respond !== undefined && (stand === "waiting" || task.status === "stopped"))
				return respond.answer({ answer: { action: "reply", text } }, ctx);
			return task.can.edit.reply({ text }, ctx);
		});

	return { pending: action.pending, error: action.error, merge, stop, reply };
}

export function RocketAppView({ root, path, route }: AppProps<Screen>) {
	const place = placeOf(root, path);
	const placeId = useWorkspaceId(place);
	const tasks = useTasks(place);
	held = tasks;
	const inbox = useRocketInbox(placeId, tasks);
	const projects = useMemo(() => [...new Set(tasks.map((task) => task.repository))], [tasks]);
	// The project a new task is for: the one picked on Home or in the sidebar, else the one worked in last.
	const [picked, setPicked] = useState<string | null>(null);
	const { value: screen, go } = route;
	const open = tasks.find((task) => task.id === screen.task);
	const inProject = screen.project ?? null;
	const working = tasks.filter(moves).length;
	// An automation that could not start has no task and so no request: it waits in the Inbox beside them.
	const failures = useFailures(place);
	const waiting = (inbox.count ?? 0) + failures.length;
	// What needs the person shows where they look when Rocket is not in front of them: the tab's title, and a
	// notification if they asked for one.
	const [notify, setNotify] = useState(() =>
		typeof Notification === "undefined" ? "denied" : Notification.permission,
	);
	const told = useRef<ReadonlySet<string> | null>(null);
	useEffect(() => {
		const bare = document.title.replace(/^\(\d+\) /, "");
		document.title = waiting > 0 ? `(${waiting}) ${bare}` : bare;
		const calling = tasks.filter(needs);
		const before = told.current;
		told.current = new Set(calling.map((task) => `${task.id}:${standOf(task)}`));
		// Nothing on the first look: only what starts to need the person while the page is open.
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
	// N starts a task and / searches, from anywhere that isn't a text field.
	const search = useRef<HTMLInputElement>(null);
	// Rocket's palette opens on its command's key (mod+P; mod+K is Pi Roam's own menu, which lists the command too).
	const topEnd = useTopEnd();
	useChrome(false);
	const [palette, setPalette] = useState(false);
	useCommand(RocketSearch, () => setPalette((open) => !open));
	useCommand(RocketNewTask, () => go({ view: "home", task: null }));
	const paletteKeys = useCommandKeys(RocketSearch);
	const settingsOpen = underSettings(screen);
	// Where Back from Settings goes: the last page that was not Settings.
	const leftFrom = useRef<Screen>({ view: "home", task: null });
	useEffect(() => {
		if (!settingsOpen) leftFrom.current = screen;
	}, [screen, settingsOpen]);
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const typing =
				event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]");
			// With Pi Roam's chrome hidden its page commands are off, so the palette's key is read here too.
			if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "p") {
				if (event.defaultPrevented) return;
				event.preventDefault();
				setPalette((open) => !open);
				return;
			}
			if (settingsOpen && event.key === "Escape" && !palette) {
				if (document.querySelector('[role="menu"], [role="listbox"]')) return;
				event.preventDefault();
				go(leftFrom.current);
				return;
			}
			if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key === "/") search.current?.focus();
			else if (event.key === "n") go({ view: "home", task: null });
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [go, palette, settingsOpen]);
	return (
		<div
			className={styles.app}
			data-rocket-app=""
			data-rocket-settings={settingsOpen ? "" : undefined}
			style={{ "--top-end": `${topEnd}px` } as CSSProperties}
		>
			{palette ? (
				<Palette close={() => setPalette(false)} compose={compose} go={go} projects={projects} tasks={tasks} />
			) : null}
			{settingsOpen ? (
				<SettingsNav go={go} leave={() => go(leftFrom.current)} screen={screen} />
			) : (
				<Sidebar
					compose={compose}
					go={go}
					projects={projects}
					screen={screen}
					search={search}
					tasks={tasks}
					waiting={waiting}
				/>
			)}
			<div className={styles.stage}>
				<main className={settingsOpen ? `${styles.main} ${styles.settingsMain}` : styles.main}>
					{inProject !== null ? (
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
						<TaskView go={(tab) => go({ ...screen, tab })} key={open.id} tab={screen.tab} task={open} />
					) : screen.view === "feed" ? (
						<RocketInboxPage
							failures={failures}
							inbox={inbox}
							openAutomations={() => go({ view: "automations", task: null })}
							openTask={(task) => go({ view: "home", task })}
						/>
					) : screen.view === "board" ? (
						<Board go={go} tasks={tasks} />
					) : screen.view === "projects" ? (
						<ProjectsView projects={projects} />
					) : screen.view === "automations" ? (
						<Automations go={go} place={place} projects={projects} />
					) : screen.view === "stats" ? (
						<StatsView tasks={tasks} />
					) : screen.view === "api" ? (
						<ApiView place={place} />
					) : screen.view === "settings" ? (
						<SettingsView />
					) : screen.view === "notifications" ? (
						<NotificationsView notify={notify} setNotify={setNotify} />
					) : screen.view === "login" ? (
						<LoginView />
					) : (
						<Home go={go} picked={picked} place={place} projects={projects} tasks={tasks} />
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
					<span className={styles.keys}>
						<button className={styles.keyHint} onClick={() => setPalette(true)} type="button">
							<kbd>{paletteKeys ?? "Search"}</kbd> tasks and commands
						</button>
						<kbd>N</kbd> new task <kbd>/</kbd> search
					</span>
					<UpdateNotice settings={() => go({ view: "settings", task: null })} />
				</footer>
			</div>
		</div>
	);
}

/**
 * A task in the sidebar, on two lines: what it is and how old, then how it stands and where. Under the pointer its age
 * gives way to the one thing to do with it: Merge a ready one, Stop a moving one.
 */
function SideRow({
	task,
	open,
	go,
	inTree = false,
}: {
	readonly task: Task;
	readonly open: boolean;
	readonly go: Go;
	/** Under its project's header: the project is not said again. */
	readonly inTree?: boolean;
}) {
	const actions = useTaskActions(task);
	const stand = standOf(task);
	const quick =
		task.can.edit === undefined ? null : stand === "ready" || closes(task) ? "merge" : moves(task) ? "stop" : null;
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
					{moves(task) && task.doing !== "" ? (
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
		</div>
	);
}

/**
 * The sidebar, an inbox for the factory: what needs you at the top with no header, what is working under it, and
 * merged work folded at the bottom. The Projects tab holds the same tasks by repository. The pages are the icons at
 * its foot.
 */
function Sidebar({
	waiting,
	tasks,
	projects,
	screen,
	go,
	compose,
	search,
}: {
	/** How many things wait for this person: the Inbox's count. */
	readonly waiting: number;
	readonly tasks: readonly Task[];
	readonly projects: readonly string[];
	readonly screen: Screen;
	readonly go: Go;
	readonly compose: (repository: string | null) => void;
	readonly search: React.RefObject<HTMLInputElement | null>;
}) {
	const [query, setQuery] = useState("");
	const [tab, setTab] = useState<"threads" | "projects">("threads");
	const [folded, setFolded] = useState<readonly string[]>(["merged"]);
	const [adding, setAdding] = useState("");
	const words = query.trim().toLowerCase();
	const shown = tasks.filter(
		(task) => words === "" || `${task.goal} ${task.repository}`.toLowerCase().includes(words),
	);
	const fold = (key: string) =>
		setFolded(folded.includes(key) ? folded.filter((one) => one !== key) : [...folded, key]);
	const rows = (own: readonly Task[], inTree = false) =>
		own.map((task) => <SideRow go={go} inTree={inTree} key={task.id} open={task.id === screen.task} task={task} />);

	const group = (section: (typeof SECTIONS)[number], big: boolean) => {
		const own = shown.filter((task) => section.has.includes(standOf(task)));
		// A search opens every group; the open task shows even in a folded one.
		const closed = folded.includes(section.key) && words === "";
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
	const inbox = shown.filter((task) => SECTIONS[0]!.has.includes(standOf(task)));
	// Projects with something that needs you lead, then the ones at work; inside one, the same order.
	const weight = (task: Task) => (needs(task) ? 0 : moves(task) ? 1 : 2);
	const trees = projects
		.map((repository) => {
			const own = shown
				.filter((task) => task.repository === repository)
				.sort((a, b) => weight(a) - weight(b) || b.startedAt - a.startedAt);
			return { repository, own, need: own.filter(needs).length, working: own.filter(moves).length };
		})
		.filter((tree) => tree.own.length > 0)
		.sort((a, b) => Number(b.need > 0) - Number(a.need > 0) || Number(b.working > 0) - Number(a.working > 0));
	return (
		<nav className={styles.side}>
			<div className={styles.brand}>
				<span className={styles.mark}>
					<RocketMark />
				</span>
				<strong>Rocket</strong>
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
			</div>
			<label className={styles.search}>
				<SearchIcon />
				<input
					aria-label="Search tasks"
					onChange={(event) => setQuery(event.currentTarget.value)}
					placeholder="Search"
					ref={search}
					type="search"
					value={query}
				/>
				<kbd>/</kbd>
			</label>
			{/* The two places a person works from, by name; the other pages are the icons at the foot. */}
			<div className={styles.sideNav}>
				{[
					["home", "Home", <HomeIcon key="home" />, 0] as const,
					["feed", "Inbox", <InboxIcon key="feed" />, waiting] as const,
					["board", "Board", <ViewAgendaIcon key="board" />, 0] as const,
				].map(([view, label, icon, badge]) => (
					<button
						className={
							screen.task === null && (screen.project ?? null) === null && screen.view === view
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
					Projects
				</button>
			</div>
			{tab === "threads" ? (
				<div className={styles.lists}>
					<section data-rocket-section="ready">
						{rows(inbox)}
						{inbox.length === 0 && words === "" ? <p className={styles.none}>Nothing needs you.</p> : null}
					</section>
					{group(SECTIONS[1]!, false)}
					{group(SECTIONS[2]!, true)}
					{tasks.length > 0 && shown.length === 0 ? <p className={styles.none}>No task matches.</p> : null}
				</div>
			) : (
				<div className={styles.lists} data-rocket-projects={projects.length}>
					{trees.map(({ repository, own, need, working }) => {
						const closed = folded.includes(repository) && words === "";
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
					{projects.length === 0 ? <p className={styles.none}>No projects yet.</p> : null}
					<div className={styles.addProject} title="Open a repository's project page">
						<AddIcon />
						<RepoPicker
							className={styles.repo}
							known={[]}
							name="add-project"
							onChange={setAdding}
							onPick={(repository) => {
								setAdding("");
								go({ view: "home", task: null, project: repository });
							}}
							placeholder="Add a project…"
							value={adding}
						/>
					</div>
				</div>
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

/** The signed-in person's name, from Pi Roam; nothing while it loads or when there is no name. */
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

/** Settings takes over the sidebar: Back, then the sections in a column. */
function SettingsNav({ screen, go, leave }: { readonly screen: Screen; readonly go: Go; readonly leave: () => void }) {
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

/** A row of a list of tasks: what it is, where, how it stands, how old. */
function Row({ task, go, children }: { readonly task: Task; readonly go: Go; readonly children?: ReactNode }) {
	return (
		<div className={styles.row} data-rocket-row={task.status}>
			<button className={styles.rowMain} onClick={() => go({ view: "home", task: task.id })} type="button">
				<span className={`${styles.dot} ${styles[standOf(task)]}`} />
				<span className={styles.rowTitle}>{titleOf(task.goal)}</span>
				<span className={styles.rowMeta}>
					<Avatar repository={task.repository} />
					{nameOf(task.repository)}
				</span>
				<span className={styles.rowMeta}>{labelOf(task)}</span>
				<span className={styles.age}>{ago(task.startedAt)}</span>
			</button>
			{children}
		</div>
	);
}

function Home({
	place,
	tasks,
	projects,
	picked,
	go,
}: {
	readonly place: WorkspaceId;
	readonly tasks: readonly Task[];
	readonly projects: readonly string[];
	readonly picked: string | null;
	readonly go: Go;
}) {
	const lists = [
		{ key: "ready", title: "Needs you", rows: tasks.filter(needs) },
		{
			key: "working",
			title: "Working",
			rows: tasks.filter(moves),
		},
		{ key: "recent", title: "All recent", rows: tasks.slice(0, 8) },
	] as const;
	const [tab, setTab] = useState<string | null>(null);
	// The tab that has something to say, until the person picks one.
	const list = lists.find((one) => one.key === tab) ?? lists.find((one) => one.rows.length > 0) ?? lists[0];
	const hour = new Date().getHours();
	const working = lists[1].rows.length;
	const ready = lists[0].rows.length;
	return (
		<div className={styles.home}>
			<h1 className={styles.hero}>What should we build?</h1>
			<p className={styles.lede}>
				Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}.{" "}
				{working + ready === 0
					? "Nothing running."
					: `${working} building${ready > 0 ? `, ${ready} ${ready === 1 ? "needs" : "need"} you` : ""}.`}
			</p>
			<Composer
				key={picked ?? ""}
				onStarted={(task) => go({ view: "home", task })}
				place={place}
				repositories={[...new Set([...(picked !== null ? [picked] : []), ...projects])]}
			/>
			{tasks.length > 0 ? (
				<>
					<div className={styles.tabsLine}>
						{lists.map((one) => (
							<button
								aria-pressed={one === list}
								className={styles.tab}
								key={one.key}
								onClick={() => setTab(one.key)}
								type="button"
							>
								{one.title} <span>{one.rows.length}</span>
							</button>
						))}
					</div>
					{list.rows.length === 0 ? <p className={styles.none}>Nothing here.</p> : null}
					{list.rows.map((task) => (
						<Row go={go} key={task.id} task={task} />
					))}
					<h2 className={styles.heading}>Projects</h2>
					<div className={styles.cards}>
						{projects.map((repository) => {
							const own = tasks.filter((task) => task.repository === repository);
							const count = (has: readonly Stand[]) => own.filter((task) => has.includes(standOf(task))).length;
							const need = count(["waiting", "ready", "stopped"]);
							const working = count(["working", "reviewing"]);
							const merged = count(["merged"]);
							return (
								<button
									className={styles.card}
									data-rocket-project={repository}
									key={repository}
									onClick={() => go({ view: "home", task: null, project: repository })}
									title={`Open ${repository === "" ? "Scratch" : repository}`}
									type="button"
								>
									<span className={styles.cardName}>
										<Avatar repository={repository} />
										<span className={styles.cardTitle}>
											{nameOf(repository)}
											<small>{repository.split("/")[0]}</small>
										</span>
										<span className={styles.cardNew}>
											<AddIcon />
										</span>
									</span>
									<span className={styles.cardStats}>
										{need > 0 ? (
											<span className={styles.pill} data-tone="warning">
												{need} {need === 1 ? "needs" : "need"} you
											</span>
										) : null}
										{working > 0 ? (
											<span className={styles.pill} data-tone="info">
												{working} working
											</span>
										) : null}
										<span className={styles.cardMeta}>
											{merged} merged · last {ago(Math.max(...own.map((task) => task.startedAt)))}
										</span>
									</span>
								</button>
							);
						})}
					</div>
				</>
			) : null}
		</div>
	);
}

/** The board's columns, in the order a task crosses them. */
const COLUMNS: readonly { readonly key: string; readonly title: string; readonly has: readonly Stand[] }[] = [
	{ key: "waiting", title: "Waiting on you", has: ["waiting", "stopped"] },
	{ key: "working", title: "Building", has: ["working"] },
	{ key: "reviewing", title: "In review", has: ["reviewing"] },
	{ key: "ready", title: "Ready to merge", has: ["ready"] },
	{ key: "merged", title: "Merged", has: ["merged"] },
];

function BoardTicket({ task, go }: { readonly task: Task; readonly go: Go }) {
	const actions = useTaskActions(task);
	const words = plain(standOf(task) === "waiting" ? task.said : task.note);
	return (
		<article className={styles.ticket} data-rocket-ticket={standOf(task)}>
			<button className={styles.ticketMain} onClick={() => go({ view: "home", task: task.id })} type="button">
				<span className={styles.ticketTitle}>{titleOf(task.goal)}</span>
				{words !== "" ? <span className={styles.ticketWords}>{words}</span> : null}
				<Doing task={task} />
				<span className={styles.itemMeta}>
					<Avatar repository={task.repository} />
					{nameOf(task.repository)}
					{standOf(task) === "stopped" ? " · Stopped" : ""}
					{task.round > 1 ? ` · round ${task.round}` : ""}
					{task.tokens > 0 ? ` · ${tokensText(task.tokens)}` : ""}
					<span className={styles.ticketAge}>{ago(task.startedAt)}</span>
				</span>
			</button>
			{standOf(task) === "ready" && task.can.edit !== undefined ? (
				<div className={styles.ticketActions}>
					{task.pr !== "" ? (
						<a href={task.pr} rel="noreferrer" target="_blank">
							Pull request ↗
						</a>
					) : null}
					<button
						className={styles.primary}
						disabled={actions.pending}
						onClick={() => void actions.merge()}
						type="button"
					>
						Merge
					</button>
				</div>
			) : null}
			<ErrorLine text={actions.error} />
		</article>
	);
}

/**
 * Every task by where it stands, a column a stage. Tasks cross the board by themselves (the loop moves them, not a
 * drag); the one move that is a person's, Merge, is on the card.
 */
function Board({ tasks, go }: { readonly tasks: readonly Task[]; readonly go: Go }) {
	return (
		<div className={styles.boardPage}>
			<div className={styles.board} data-rocket-board="">
				{COLUMNS.map((column) => {
					const own = tasks.filter((task) => column.has.includes(standOf(task)));
					return (
						<section className={styles.column} data-rocket-column={column.key} key={column.key}>
							<h2 className={styles.columnHead}>
								<span className={`${styles.dot} ${styles[column.has[0]!]}`} />
								{column.title}
								<span className={styles.badge}>{own.length}</span>
							</h2>
							{own.map((task) => (
								<BoardTicket go={go} key={task.id} task={task} />
							))}
							{own.length === 0 ? <p className={styles.columnNone}>Nothing here</p> : null}
						</section>
					);
				})}
			</div>
		</div>
	);
}

/** The answer to a waiting task, typed where the question shows: Enter sends it to the session that waits. */
function Reply({ task }: { readonly task: Task }) {
	const actions = useTaskActions(task);
	const [text, setText] = useState("");
	const send = async () => {
		if (text.trim() === "" || actions.pending) return;
		const sent = await actions.reply(text.trim());
		if (sent.kind === "done") setText("");
	};
	return (
		<div className={styles.reply}>
			<GrowingTextarea
				aria-label="Your answer"
				data-rocket-reply=""
				onChange={(event) => setText(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
					event.preventDefault();
					void send();
				}}
				placeholder="Answer, and it carries on…"
				rows={1}
				value={text}
			/>
			<button
				aria-label="Send"
				className={styles.send}
				disabled={text.trim() === "" || actions.pending}
				onClick={send}
				type="button"
			>
				<ArrowUpwardIcon />
			</button>
			<ErrorLine text={actions.error} />
		</div>
	);
}

/** The tasks the page holds now, for a send that waits for its task's session after its composer has gone. */
let held: readonly Task[] = [];

/** The session `task`'s builder works in, once the server made it; "" if it didn't within half a minute. */
async function sessionOfTask(task: string): Promise<string> {
	for (let tries = 0; tries < 120; tries++) {
		const session = held.find((one) => one.id === task)?.session ?? "";
		if (session !== "") return session;
		await new Promise((done) => setTimeout(done, 250));
	}
	return "";
}

/** What the composer takes of Pi Roam's own: its field and the button that attaches files. */
const SLOTS = ["attach"] as const;

function Composer({
	place,
	repositories,
	onStarted,
}: {
	readonly place: WorkspaceId;
	readonly repositories: readonly string[];
	readonly onStarted: (task: string) => void;
}) {
	const Field = useComponent(PiComposer);
	const [typed, setTyped] = useState<string | null>(null);
	const [model, setModel] = useState<ModelChoice | null>(null);
	// Quick: just do it and come back, for the small things. Remembered, since a person mostly works one way.
	const [chosen, setQuick] = useState(() => localStorage.getItem("rocket.quick") === "1");
	// Scratch has no repository to build in: its threads are quick.
	const quick = chosen || (repositories.length === 1 && repositories[0] === "");
	const flip = () => {
		localStorage.setItem("rocket.quick", quick ? "0" : "1");
		setQuick(!quick);
	};
	// The project picked, else the one worked in last, until the person types another: a task needs only its goal.
	const repository = typed ?? repositories[0] ?? "";
	const hold = useWorkspace(place, [] as const);
	const make = hold.kind === "ready" ? (hold.held.can as Can).make : undefined;
	const offered = useSessionModels(useWorkspaceId(place), "new");
	// The picker draws a loading shape for `undefined`, so only a list still loading is that: one this place doesn't
	// give, or that failed, is an empty list, with why said under the box.
	const models = offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : [];
	const noModel = useModelNotice(models, model);
	const why = offered.kind === "unavailable" ? offered.why : offered.kind === "failed" ? offered.error : noModel;
	const where = useMemo(() => ({ workspace: place }), [place]);

	// The goal is the message's words, and the builder gets it in its prompt. A message holding files or mentions is also
	// handed over to the builder's session, the only place they can go; one of words alone is not, or the builder would
	// be told its goal twice and answer twice. In `parts` a held file is only its name, so whether the message holds one
	// is read off the field, before the press or key that sends it empties it.
	const box = useRef<HTMLDivElement>(null);
	const holds = useRef(false);
	const lookForFiles = () => {
		holds.current = box.current?.querySelector('[data-chip-kind="upload"]') != null;
	};
	const send: ComposerProps["send"] = async (parts, _how, context, handOver) => {
		const files = holds.current || parts.some((part) => typeof part !== "string");
		const goal = parts
			.map((part) => (typeof part === "string" ? part : `@${part.label}`))
			.join("")
			.trim();
		if (!quick && repository.trim() === "") throw new Error("Pick a repository first.");
		if (make === undefined) throw new Error("You can't start tasks here.");
		const input = { goal, repository: repository.trim(), quick, ...(model !== null ? { model } : {}) };
		const made = await make.makeThing({ kind: TaskKind.name, name: titleOf(goal), input }, context);
		const task = (made as { thing: string }).thing;
		onStarted(task);
		if (handOver === undefined || !files) return;
		const session = await sessionOfTask(task);
		if (session !== "") handOver(session as SessionId);
	};

	return (
		<div
			className={styles.composer}
			data-rocket-composer=""
			onClickCapture={lookForFiles}
			onKeyDownCapture={lookForFiles}
			ref={box}
		>
			{Field === undefined ? null : (
				<Field
					draft={`rocket.new/${place}`}
					placeholder={
						quick
							? "Ask for something small. It gets done and comes back to you: no review, nothing to merge."
							: "Describe the change. Rocket builds it, tests it, has it reviewed and hands you a pull request."
					}
					send={send}
					slots={SLOTS}
					where={where}
				/>
			)}
			{/* Under the box: where it builds, at the start; which model builds it, at the end. */}
			<div className={styles.under}>
				<div className={styles.where} title="The repository it builds in">
					<FolderIcon />
					<RepoPicker
						className={styles.repo}
						known={repositories}
						name="repo"
						onChange={setTyped}
						placeholder={quick ? "No repository" : "Pick a repository"}
						value={repository}
					/>
				</div>
				<button
					aria-pressed={quick}
					className={styles.mode}
					data-rocket-quick-mode=""
					onClick={flip}
					title={
						quick
							? "Quick: it just does it and comes back. Press for a built, reviewed pull request."
							: "Build: a reviewed pull request to merge. Press for quick, small things."
					}
					type="button"
				>
					<BoltIcon />
					Quick
				</button>
				<ModelPicker
					addProvidersAt={PI_WORKSPACE}
					models={models}
					onChange={setModel}
					onNone={() => setModel(null)}
					value={model}
					variant="ghost"
				/>
			</div>
			{why !== undefined ? (
				<p className={styles.modelNote} data-rocket-model-note="">
					{why}
				</p>
			) : null}
		</div>
	);
}

/**
 * A project's own page: its conversation in the middle (a thread's chat, or the composer for a new one), and at the
 * side its repository, its threads and the standing instructions every thread in it is given.
 */
function ProjectPage({
	project,
	place,
	tasks,
	open,
	go,
	screen,
}: {
	readonly screen: Screen;
	readonly project: string;
	readonly place: WorkspaceId;
	readonly tasks: readonly Task[];
	readonly open: Task | undefined;
	readonly go: Go;
}) {
	const own = tasks.filter((task) => task.repository.toLowerCase() === project.toLowerCase());
	const within: Go = (screen) => go(screen.task !== null ? { ...screen, project } : screen);
	const [panel, setPanel] = useState<"threads" | "about">("threads");
	const name = project === "" ? "Scratch" : project;
	return (
		<div className={styles.projectPage} data-rocket-project-page={project}>
			<div className={styles.projectMain}>
				{open !== undefined ? (
					<TaskView go={(tab) => go({ ...screen, tab })} key={open.id} tab={screen.tab} task={open} />
				) : (
					<div className={styles.home}>
						<h1 className={styles.hero}>{nameOf(project)}</h1>
						<p className={styles.lede}>
							{own.length === 0 ? "No threads yet. Start one." : "Start a thread, or open one at the side."}
						</p>
						<Composer
							key={project}
							onStarted={(task) => go({ view: "home", task, project })}
							place={place}
							repositories={[project]}
						/>
					</div>
				)}
			</div>
			<aside className={styles.projectSide}>
				<header className={styles.projectHead}>
					<Avatar repository={project} />
					<span className={styles.projectTitle}>
						<strong>{nameOf(project)}</strong>
						{project === "" ? (
							<small>Quick threads with no repository</small>
						) : (
							<a href={`https://github.com/${project}`} rel="noreferrer" target="_blank" title="Open on GitHub">
								{name} ↗
							</a>
						)}
					</span>
					<button
						aria-label="New thread"
						className={styles.navIcon}
						data-rocket-project-new=""
						onClick={() => go({ view: "home", task: null, project })}
						title="New thread"
						type="button"
					>
						<AddIcon />
					</button>
				</header>
				<div className={styles.sideTabs} role="tablist">
					{(["threads", "about"] as const).map((one) => (
						<button
							aria-selected={panel === one}
							data-rocket-project-tab={one}
							key={one}
							onClick={() => setPanel(one)}
							role="tab"
							type="button"
						>
							{one === "threads" ? `Threads ${own.length}` : "Instructions"}
						</button>
					))}
				</div>
				{panel === "threads" ? (
					<ProjectThreads go={within} openId={open?.id} tasks={own} />
				) : (
					<div className={styles.lists}>
						<p className={styles.projectNote}>
							Given to every thread in this project besides its goal: how to run and test it, conventions to
							keep, what to leave alone.
						</p>
						<ProjectInstructions repository={project} />
					</div>
				)}
			</aside>
		</div>
	);
}

function TaskView({
	task,
	tab,
	go,
}: {
	readonly task: Task;
	readonly tab: TaskTab | undefined;
	readonly go: (tab: TaskTab | undefined) => void;
}) {
	const actions = useTaskActions(task);
	const Frame = useComponent(SessionFrame);
	const busy = task.status === "working" || task.status === "reviewing";
	return (
		<div
			className={styles.task}
			data-rocket-open={task.status}
			data-rocket-reviewer={task.reviewer}
			data-rocket-session={task.session}
		>
			<header className={styles.head}>
				<div className={styles.meta}>
					<h1 className={styles.title} title={task.goal}>
						{titleOf(task.goal)}
					</h1>
					<span className={`${styles.dot} ${styles[standOf(task)]}`} />
					<span data-rocket-status="">
						{labelOf(task)}
						{task.status === "working" && task.round > 0 ? ` · fixing review round ${task.round}` : ""}
					</span>
					<Avatar repository={task.repository} />
					<span>{task.repository}</span>
					<PullChip task={task} />
					{task.tokens > 0 ? (
						<span data-rocket-spent={task.tokens} title="Tokens and cost of this task's sessions">
							{tokensText(task.tokens)} tokens{task.micros > 0 ? ` · ${costText(task.micros)}` : ""}
						</span>
					) : null}
				</div>
				<div className={styles.tabs}>
					<button aria-pressed={tab === undefined} onClick={() => go(undefined)} type="button">
						Chat
					</button>
					<button
						aria-pressed={tab === "diff"}
						data-rocket-diff-tab=""
						disabled={task.pr === ""}
						onClick={() => go("diff")}
						type="button"
					>
						Diff
					</button>
					{task.quick ? null : (
						<button
							aria-pressed={tab === "proof"}
							data-rocket-proof-tab=""
							onClick={() => go("proof")}
							title="What shows that this was done right"
							type="button"
						>
							Proof
						</button>
					)}
				</div>
				{busy && task.can.edit !== undefined ? (
					<button
						className={`${styles.quiet} ${styles.danger}`}
						disabled={actions.pending}
						onClick={() => void actions.stop()}
						type="button"
					>
						Stop
					</button>
				) : null}
				{task.status === "ready" && task.can.edit !== undefined ? (
					<button
						className={styles.primary}
						data-rocket-merge=""
						disabled={actions.pending}
						onClick={() => void actions.merge()}
						type="button"
					>
						{actions.pending ? "Merging…" : "Merge"}
					</button>
				) : null}
				{task.quick && task.status !== "merged" && task.can.edit !== undefined ? (
					<button
						className={closes(task) ? styles.primary : styles.quiet}
						data-rocket-done=""
						disabled={actions.pending}
						onClick={() => void actions.merge()}
						title="Close this quick task"
						type="button"
					>
						Done
					</button>
				) : null}
			</header>
			{moves(task) && task.doing !== "" ? (
				<p className={styles.now}>
					<Doing task={task} />
				</p>
			) : null}
			{standOf(task) === "waiting" ? (
				<div className={styles.note} data-rocket-waiting="">
					<Said text={task.said} />
					{task.can.edit !== undefined ? <Reply task={task} /> : null}
				</div>
			) : task.note !== "" ? (
				<div className={styles.note} data-rocket-note="">
					<Said text={task.note} />
				</div>
			) : null}
			<ErrorLine text={actions.error} />
			<div className={styles.body}>
				{tab === "diff" ? (
					<Diff task={task} />
				) : tab === "proof" ? (
					<ProofPage task={task} />
				) : task.session === "" || Frame === undefined ? (
					<p className={styles.empty}>{task.status === "stopped" ? "" : "Starting the builder…"}</p>
				) : (
					<Frame session={task.session as SessionId} />
				)}
			</div>
		</div>
	);
}

/** Diffs' stylesheets by their text: every file's diff brings the same ones. */
const sheets = new Map<string, CSSStyleSheet>();

/**
 * One file's diff: the server's HTML in a shadow root, so its styles stay its own. Pi Roam's pages allow no inline
 * style, so the styles go in as constructed sheets and each element's own style through the CSS object model.
 */
function FileView({ html }: { readonly html: string }) {
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = host.current;
		if (element === null) return;
		const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
		const parsed = new DOMParser().parseFromString(html, "text/html");
		root.adoptedStyleSheets = [...parsed.querySelectorAll("style")].map((style) => {
			const text = style.textContent ?? "";
			let sheet = sheets.get(text);
			if (sheet === undefined) {
				sheet = new CSSStyleSheet();
				sheet.replaceSync(text);
				sheets.set(text, sheet);
			}
			style.remove();
			return sheet;
		});
		root.replaceChildren(...parsed.head.childNodes, ...parsed.body.childNodes);
		for (const styled of root.querySelectorAll<HTMLElement>("[style]"))
			styled.style.cssText = styled.getAttribute("style") ?? "";
	}, [html]);
	return <div className={styles.file} ref={host} />;
}

/** The pull request's diff, drawn by Diffs (diffs.com). Read again whenever the task moves: a new push shows. */
function Diff({ task }: { readonly task: Task }) {
	const action = useAction();
	const [files, setFiles] = useState<readonly FileDiff[] | null>(null);
	const { run } = action;
	const read = task.can.read?.diff;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the task's status and round are what tell of a new push
	useEffect(() => {
		if (read === undefined) return;
		let current = true;
		void run((ctx) => read({}, ctx)).then((got) => {
			if (current && got.kind === "done") setFiles(got.value as readonly FileDiff[]);
		});
		return () => {
			current = false;
		};
	}, [read, run, task.pr, task.status, task.round]);
	if (action.error !== undefined && action.error !== "") return <ErrorLine text={action.error} />;
	if (files === null) return <p className={styles.empty}>Reading the diff…</p>;
	if (files.length === 0) return <p className={styles.empty}>The pull request changes nothing yet.</p>;
	return (
		<div className={styles.diff} data-rocket-diff={files.length}>
			{files.map((file) => (
				<FileView html={file.html} key={file.name} />
			))}
		</div>
	);
}
