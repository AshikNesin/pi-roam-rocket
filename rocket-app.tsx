// biome-ignore-all lint/a11y/noSvgWithoutTitle: the inline icons are decorative
// Rocket's operator console (`rocket.app`): Board, Queue, Run, Run log, Misses, Rules.
// The run page is the product: done-when checks left, observed result right, Chat and Changes tabs below.

import { PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type AppProps,
	ErrorLine,
	type RouteShape,
	useAction,
	useComponent,
	useHeld,
	useHeldEach,
	useLinks,
	useMe,
	useMessages,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useEffect, useMemo, useRef, useState } from "react";
import { GithubRepos, Launchpad, MissKind, ProjectKind, RunKind, TaskKind, type Tier } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./rocket-app.module.css";

// biome-ignore lint/suspicious/noExplicitAny: held thing data and tick capabilities are read loosely on the page
type Loose = any;

export type RocketScreen =
	| { readonly kind: "board" }
	| { readonly kind: "queue" }
	| { readonly kind: "run"; readonly run: string }
	| { readonly kind: "log" }
	| { readonly kind: "misses" }
	| { readonly kind: "rules" };

export const rocketRoute: RouteShape<RocketScreen> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: { kind: "queue" }, inner: [] };
		const head = segments[0];
		if (head === "board" && segments.length === 1) return { value: { kind: "board" }, inner: [] };
		if (head === "queue" && segments.length === 1) return { value: { kind: "queue" }, inner: [] };
		if (head === "log" && segments.length === 1) return { value: { kind: "log" }, inner: [] };
		if (head === "misses" && segments.length === 1) return { value: { kind: "misses" }, inner: [] };
		if (head === "rules" && segments.length === 1) return { value: { kind: "rules" }, inner: [] };
		if (head === "run" && segments[1] !== undefined) return { value: { kind: "run", run: segments[1] }, inner: [] };
		return undefined;
	},
	format: (value) => {
		if (value.kind === "queue") return [];
		if (value.kind === "board") return ["board"];
		if (value.kind === "run") return ["run", value.run];
		return [value.kind];
	},
};

const TASK_READ = [
	"goal",
	"doneWhen",
	"outOfScope",
	"project",
	"projectName",
	"repository",
	"owner",
	"status",
	"tier",
] as const;
const RUN_READ = [
	"task",
	"project",
	"projectName",
	"title",
	"repository",
	"session",
	"machine",
	"model",
	"station",
	"round",
	"failedRounds",
	"reviewRound",
	"restated",
	"stamp",
	"checkEvidence",
	"commands",
	"screenshots",
	"files",
	"tier",
	"tierRaisedBy",
	"pr",
	"prNumber",
	"headSha",
	"ci",
	"ciUrl",
	"findings",
	"outcome",
	"awaiting",
	"cost",
	"changesOpened",
	"revertedAt",
	"startedAt",
	"endedAt",
	"stopReason",
] as const;
const PROJECT_READ = ["repository", "machine", "folder", "model", "protectedPaths", "rulesPath", "allowHost"] as const;
const MISS_READ = ["sourceRun", "whatWentWrong", "level", "constraintTask", "proof", "status"] as const;
/** The This device machine id on this Pi: the default sandbox for a quick local try (needs Allow This device). */
const DEFAULT_MACHINE_ID = "01a2a6b3-6596-753f-a420-b1bf7fc03a97";

interface Item {
	readonly id: string;
	readonly name: string;
	readonly hold: Loose;
	readonly data: Record<string, Loose>;
	readonly can: Record<string, Loose>;
}

/** Every thing of `Kind` in `root` with its fields and ticks. */
function useStates(root: WorkspaceId, Kind: Loose, read: readonly string[]): readonly Item[] {
	const listed = useThings(root, { kind: Kind as never });
	const rows = listed.kind === "ready" ? listed.rows : [];
	const holds = useHeldEach(
		Kind.contract,
		rows.map((row) => ({ workspace: root, thing: row.thing })),
		read as never,
	) as readonly Loose[];
	return rows.map((row, at) => {
		const hold = holds[at];
		const ready = hold?.kind === "ready" ? hold.held : undefined;
		return {
			id: row.thing,
			name: row.name,
			hold,
			data: (ready?.data ?? {}) as Record<string, Loose>,
			can: (ready?.can ?? {}) as Record<string, Loose>,
		};
	});
}

function hrefOf(links: ReturnType<typeof useLinks>, root: WorkspaceId, piece: string[]): string {
	return links.href({ kind: "workspace", workspace: root }, { kind: "piece", piece: piece });
}

type IconName =
	| "board"
	| "queue"
	| "log"
	| "misses"
	| "rules"
	| "inbox"
	| "play"
	| "check"
	| "alert"
	| "arrow"
	| "revert"
	| "plus"
	| "arrowUp"
	| "folder"
	| "shield"
	| "chevron"
	| "dot";

function Icon({ name }: { readonly name: IconName }) {
	const common = {
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.8,
		strokeLinecap: "round" as const,
		strokeLinejoin: "round" as const,
		"aria-hidden": true,
	};
	if (name === "board")
		return (
			<svg {...common}>
				<rect x="3" y="4" width="7" height="16" rx="1.5" />
				<rect x="14" y="4" width="7" height="9" rx="1.5" />
			</svg>
		);
	if (name === "queue")
		return (
			<svg {...common}>
				<path d="M4 6h16M4 12h16M4 18h10" />
			</svg>
		);
	if (name === "log")
		return (
			<svg {...common}>
				<path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5" />
			</svg>
		);
	if (name === "misses")
		return (
			<svg {...common}>
				<path d="M12 3 2.8 19h18.4L12 3zM12 9v5M12 17h.01" />
			</svg>
		);
	if (name === "rules")
		return (
			<svg {...common}>
				<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0" />
				<circle cx="16" cy="6" r="2" />
				<circle cx="8" cy="12" r="2" />
				<circle cx="18" cy="18" r="2" />
			</svg>
		);
	if (name === "inbox")
		return (
			<svg {...common}>
				<path d="M3 13 5 5h14l2 8v6H3v-6zM3 13h5l1 2h6l1-2h5" />
			</svg>
		);
	if (name === "play")
		return (
			<svg {...common}>
				<path d="M7 5l12 7-12 7V5z" />
			</svg>
		);
	if (name === "check")
		return (
			<svg {...common}>
				<path d="M5 12l4.5 4.5L19 7" />
			</svg>
		);
	if (name === "alert")
		return (
			<svg {...common}>
				<path d="M12 8v5M12 16h.01" />
			</svg>
		);
	if (name === "arrow")
		return (
			<svg {...common}>
				<path d="M15 6l-6 6 6 6" />
			</svg>
		);
	if (name === "revert")
		return (
			<svg {...common}>
				<path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12h-2" />
			</svg>
		);
	if (name === "plus")
		return (
			<svg {...common}>
				<path d="M12 5v14M5 12h14" />
			</svg>
		);
	if (name === "arrowUp")
		return (
			<svg {...common}>
				<path d="M12 19V5M6 11l6-6 6 6" />
			</svg>
		);
	if (name === "folder")
		return (
			<svg {...common}>
				<path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
			</svg>
		);
	if (name === "shield")
		return (
			<svg {...common}>
				<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
			</svg>
		);
	if (name === "chevron")
		return (
			<svg {...common}>
				<path d="M6 9l6 6 6-6" />
			</svg>
		);
	return (
		<svg {...common}>
			<circle cx="12" cy="12" r="3" />
		</svg>
	);
}

function TimeAgo({ at }: { readonly at: number }) {
	const { t } = useMessages(messages);
	const minutes = Math.floor(Math.max(0, Date.now() - at) / 60000);
	const label =
		minutes < 1
			? t("justNow")
			: minutes < 60
				? t("minutesAgo", minutes)
				: minutes < 1440
					? t("hoursAgo", Math.floor(minutes / 60))
					: t("daysAgo", Math.floor(minutes / 1440));
	return <span>{label}</span>;
}

function TierTag({ tier }: { readonly tier: string }) {
	const cls = tier === "low" ? styles.tierLow : tier === "high" ? styles.tierHigh : styles.tierMedium;
	return <span className={`${styles.tag} ${cls}`}>{tier || "medium"}</span>;
}

function OutcomeBadge({ outcome }: { readonly outcome: string }) {
	const cls =
		outcome === "merged"
			? styles.badgePositive
			: outcome === "reverted" || outcome === "stopped" || outcome === "failed"
				? styles.badgeNegative
				: outcome === "awaiting-human"
					? styles.badgeWarning
					: styles.badgeMuted;
	return <span className={`${styles.badge} ${cls}`}>{outcome}</span>;
}

/** Board column of runs, by where the run is. */
function runColumn(data: Record<string, Loose>): "progress" | "review" | "waiting" | "done" | "stopped" {
	const station = String(data.station ?? "spec");
	const outcome = String(data.outcome ?? "running");
	if (outcome === "merged" || outcome === "reverted") return "done";
	if (station === "stopped") return "stopped";
	if (data.awaiting === true) return "waiting";
	if (station === "gates" || station === "review" || station === "human-gate") return "review";
	return "progress";
}

// ---- App ---------------------------------------------------------------------------------------------------------

export function RocketAppView({ root, path, route }: AppProps<RocketScreen>) {
	if (root !== null) return <RocketScreenView root={root} route={route} />;
	return <Landing path={path} route={route} />;
}

function RocketScreenView({
	root,
	route,
}: {
	readonly root: WorkspaceId;
	readonly route: AppProps<RocketScreen>["route"];
}) {
	const screen = route.value;
	return (
		<div className={styles.app} data-rocket-app="">
			<Rail root={root} screen={screen} />
			<main className={styles.main}>
				{screen.kind === "board" ? <Board root={root} /> : null}
				{screen.kind === "queue" ? <QueueScreen root={root} /> : null}
				{screen.kind === "run" ? <RunScreen root={root} runId={screen.run} /> : null}
				{screen.kind === "log" ? <LogScreen root={root} /> : null}
				{screen.kind === "misses" ? <MissesScreen root={root} /> : null}
				{screen.kind === "rules" ? <RulesScreen root={root} /> : null}
			</main>
		</div>
	);
}

/** Where the app opens at home (or anywhere the address names no launchpad): the nearest place above the address,
 * its children; the rocket it holds when it has one (its dashboard shows right there), or the way to make one. */
function placeOf(path: readonly { readonly workspace: WorkspaceId; readonly kind: string }[]): WorkspaceId {
	for (let at = path.length - 1; at >= 0; at--) {
		const row = path[at];
		if (row !== undefined && row.kind !== "pi.sessions.session") return row.workspace;
	}
	return PI_WORKSPACE;
}

type ChildRow = {
	readonly workspace: WorkspaceId;
	readonly kind: string;
	readonly name: string;
	readonly presence: { readonly kind: "present"; readonly touchedAt: number } | { readonly kind: "inert" };
};

function Landing({
	path,
	route,
}: {
	readonly path: readonly { readonly workspace: WorkspaceId; readonly kind: string }[];
	readonly route: AppProps<RocketScreen>["route"];
}) {
	const { t } = useMessages(messages);
	const place = useMemo(() => placeOf(path), [path]);
	const hold = useWorkspace(place, ["children"] as const);
	const rows =
		hold.kind === "ready" ? ((hold.held.data as Loose).children?.rows as ChildRow[] | undefined) : undefined;
	const rocket = useMemo(() => {
		const found = (rows ?? []).filter((row) => row.kind === Launchpad.name && row.presence.kind === "present");
		found.sort((a, b) => {
			const at = a.presence.kind === "present" ? a.presence.touchedAt : 0;
			const bt = b.presence.kind === "present" ? b.presence.touchedAt : 0;
			return bt - at;
		});
		return found[0]?.workspace;
	}, [rows]);
	if (rocket !== undefined) return <RocketScreenView root={rocket} route={route} />;
	if (hold.kind === "loading") {
		return (
			<div className={styles.center} data-rocket-loading="">
				<p className={styles.centerText}>{t("loading")}</p>
			</div>
		);
	}
	return <NoLaunchpad place={place} />;
}

function NoLaunchpad({ place: given }: { readonly place?: WorkspaceId }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const links = useLinks();
	const place = given ?? PI_WORKSPACE;
	const hold = useWorkspace(place, ["children"] as const);
	const canMake = hold.kind === "ready" ? (hold.held.can as Loose).make : undefined;
	const create = async () => {
		if (canMake === undefined) return;
		const made = await action.run((ctx) =>
			canMake.makeWorkspace({ kind: "rocket.launchpad", name: t("newRocketName"), input: {} }, ctx),
		);
		if (made.kind === "done") links.open({ kind: "workspace", workspace: made.value.workspace });
	};
	return (
		<div className={styles.center} data-rocket-none="">
			<span className={styles.centerMark}>🚀</span>
			<h2 className={styles.centerTitle}>{t("rocket")}</h2>
			<p className={styles.centerText}>{t("noRocketLine")}</p>
			{canMake !== undefined ? (
				<button
					className={`${styles.button} ${styles.primary}`}
					data-rocket-create=""
					onClick={create}
					type="button"
				>
					{action.pending ? t("creating") : t("createRocket")}
				</button>
			) : (
				<p className={styles.centerText}>{t("cannotCreate")}</p>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

function Rail({ root, screen }: { readonly root: WorkspaceId; readonly screen: RocketScreen }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const runs = useStates(root, RunKind, RUN_READ);
	const tasks = useStates(root, TaskKind, TASK_READ);
	const misses = useStates(root, MissKind, MISS_READ);
	const projects = useStates(root, ProjectKind, PROJECT_READ);
	const active = runs.find((run) => {
		const outcome = String(run.data.outcome ?? "");
		return outcome === "running" || outcome === "awaiting-human";
	});
	const queued = tasks.filter((task) => String(task.data.status) === "queued").length;
	const waiting = runs.filter((run) => runColumn(run.data) === "waiting").length;
	const openMisses = misses.filter((miss) => String(miss.data.status ?? "open") === "open").length;

	const items: readonly {
		readonly kind: RocketScreen["kind"];
		readonly icon: IconName;
		readonly label: string;
		readonly piece: string[];
		readonly count: number;
		readonly warn: boolean;
	}[] = [
		{ kind: "queue", icon: "plus", label: t("queue"), piece: [], count: queued, warn: false },
		{ kind: "board", icon: "board", label: t("board"), piece: ["board"], count: waiting, warn: true },
		{ kind: "log", icon: "log", label: t("runLog"), piece: ["log"], count: 0, warn: false },
		{
			kind: "misses",
			icon: "misses",
			label: t("misses"),
			piece: ["misses"],
			count: openMisses,
			warn: openMisses > 0,
		},
		{ kind: "rules", icon: "rules", label: t("rules"), piece: ["rules"], count: 0, warn: false },
	];
	return (
		<nav className={styles.nav} data-rocket-nav="">
			<a className={styles.brand} href={hrefOf(links, root, [])}>
				<span className={styles.brandMark}>🚀</span>
				<span>{t("rocket")}</span>
			</a>
			<div className={styles.navSection}>Factory</div>
			{items.map((one) => (
				<a
					className={screen.kind === one.kind ? `${styles.navLink} ${styles.navActive}` : styles.navLink}
					href={hrefOf(links, root, one.piece)}
					key={one.kind}
				>
					<span className={styles.navIcon}>
						<Icon name={one.icon} />
					</span>
					<span className={styles.navLabel}>{one.label}</span>
					{one.count > 0 ? (
						<span className={one.warn ? `${styles.navPill} ${styles.navPillWarn}` : styles.navPill}>
							{one.count}
						</span>
					) : null}
				</a>
			))}
			<div className={styles.navSection}>Projects</div>
			<div className={styles.projects}>
				{projects.length === 0 ? (
					<span className={`${styles.projectLink} ${styles.small}`}>{t("none")}</span>
				) : (
					projects.map((project) => (
						<span className={styles.projectLink} key={project.id} title={String(project.data.repository ?? "")}>
							<span className={styles.projectDot} />
							<span className={styles.navLabel}>{project.name}</span>
						</span>
					))
				)}
			</div>
			<div className={styles.navSection}>Inbox</div>
			<a
				className={styles.navLink}
				href={links.href(
					{ kind: "workspace", workspace: root },
					{ kind: "app", app: "pi.coding.app" as never, piece: ["~inbox"] },
				)}
			>
				<span className={styles.navIcon}>
					<Icon name="inbox" />
				</span>
				<span className={styles.navLabel}>{t("inbox")}</span>
			</a>
			<div className={styles.navGap} />
			<div
				className={active === undefined ? styles.runner : `${styles.runner} ${styles.runnerBusy}`}
				data-rocket-runner=""
			>
				<span className={styles.runnerDot} />
				<span className={styles.navLabel}>
					{active === undefined
						? t("runnerFree")
						: t("runnerBusy", String(active.data.title ?? active.name).slice(0, 40))}
				</span>
			</div>
		</nav>
	);
}

// ---- Board -------------------------------------------------------------------------------------------------------

function Board({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const tasks = useStates(root, TaskKind, TASK_READ);
	const runs = useStates(root, RunKind, RUN_READ);
	const projects = useStates(root, ProjectKind, PROJECT_READ);
	const [filter, setFilter] = useState<string>("all");
	const keep = (project: unknown) => filter === "all" || project === filter;
	const queued = tasks.filter((task) => String(task.data.status) === "queued" && keep(task.data.project));
	const stopped = runs.filter((run) => runColumn(run.data) === "stopped" && keep(run.data.project));
	const columns: readonly {
		readonly key: string;
		readonly label: string;
		readonly dot: string;
	}[] = [
		{ key: "progress", label: t("colInProgress"), dot: styles.colProgress },
		{ key: "review", label: t("colInReview"), dot: styles.colReview },
		{ key: "waiting", label: t("colWaiting"), dot: styles.colWaiting },
		{ key: "done", label: t("colDone"), dot: styles.colDone },
	];
	return (
		<div data-rocket-board="">
			<div className={styles.boardHead}>
				<div className={styles.titleWrap}>
					<h2 className={styles.title}>{t("board")}</h2>
					<span className={styles.subtitle}>
						One run at a time. The diff sets the tier; the tier sets your attention.
					</span>
				</div>
				<div className={styles.filters}>
					<a className={`${styles.button} ${styles.primary}`} href={hrefOf(links, root, [])}>
						<Icon name="plus" /> {t("newTaskShort")}
					</a>
					<button
						className={filter === "all" ? `${styles.tag} ${styles.tagActive}` : styles.tag}
						onClick={() => setFilter("all")}
						type="button"
					>
						{t("allProjects")}
					</button>
					{projects.map((project) => (
						<button
							className={filter === project.id ? `${styles.tag} ${styles.tagActive}` : styles.tag}
							key={project.id}
							onClick={() => setFilter(project.id)}
							type="button"
						>
							{project.name}
						</button>
					))}
				</div>
			</div>
			<div className={styles.columns}>
				<div className={styles.column}>
					<div className={styles.columnTitle}>
						<span className={`${styles.colDot} ${styles.colTodo}`} />
						<span>{t("colTodo")}</span>
						<span>{queued.length}</span>
					</div>
					{queued.length === 0 ? <div className={styles.emptyCol}>{t("noTasks")}</div> : null}
					{queued.map((task) => (
						<TaskCard key={task.id} task={task} root={root} />
					))}
				</div>
				{columns.map((column) => {
					const items = runs.filter((run) => runColumn(run.data) === column.key && keep(run.data.project));
					return (
						<div className={styles.column} key={column.key}>
							<div className={styles.columnTitle}>
								<span className={`${styles.colDot} ${column.dot}`} />
								<span>{column.label}</span>
								<span>{items.length}</span>
							</div>
							{items.map((run) => (
								<RunCard key={run.id} run={run} root={root} />
							))}
						</div>
					);
				})}
			</div>
			{stopped.length > 0 ? (
				<details className={styles.stoppedBox}>
					<summary>
						{t("colStopped")} ({stopped.length})
					</summary>
					<div className={styles.stoppedGrid}>
						{stopped.map((run) => (
							<RunCard key={run.id} run={run} root={root} />
						))}
					</div>
				</details>
			) : null}
		</div>
	);
}

function TaskCard({ task, root }: { readonly task: Item; readonly root: WorkspaceId }) {
	const action = useAction();
	const links = useLinks();
	const goal = String(task.data.goal ?? "");
	const first = goal.split("\n")[0] ?? "";
	const checks = Array.isArray(task.data.doneWhen) ? task.data.doneWhen.length : 0;
	const start = async () => {
		if (task.can.start === undefined) return;
		const made = await action.run((ctx) => task.can.start.startRun({}, ctx));
		if (made.kind === "done" && made.value.run)
			links.open({ kind: "workspace", workspace: root }, { kind: "piece", piece: ["run", made.value.run] });
	};
	return (
		<div className={styles.card} data-rocket-task-card={task.id}>
			<span className={styles.cardTitle}>{first.slice(0, 90)}</span>
			<div className={styles.cardMeta}>
				<span className={styles.tag}>{String(task.data.projectName ?? "")}</span>
				<span>
					{checks} check{checks === 1 ? "" : "s"}
				</span>
			</div>
			<div className={styles.cardFoot}>
				<span>{t_status(task.data.status)}</span>
				{task.can.start !== undefined ? (
					<button className={`${styles.button} ${styles.primary}`} onClick={start} type="button">
						<Icon name="play" /> Start
					</button>
				) : null}
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

function t_status(status: unknown): string {
	return String(status ?? "queued");
}

function RunCard({ run, root }: { readonly run: Item; readonly root: WorkspaceId }) {
	const links = useLinks();
	const href = hrefOf(links, root, ["run", run.id]);
	const column = runColumn(run.data);
	const station = String(run.data.station ?? "");
	const prNumber = Number(run.data.prNumber ?? 0);
	const className =
		column === "waiting"
			? `${styles.card} ${styles.cardWaiting}`
			: column === "stopped"
				? `${styles.card} ${styles.cardStopped}`
				: styles.card;
	return (
		<a className={className} data-rocket-run-card={run.id} href={href}>
			<span className={styles.cardTitle}>{String(run.data.title ?? run.name)}</span>
			<div className={styles.cardMeta}>
				<span className={styles.tag}>{String(run.data.projectName ?? "")}</span>
				<TierTag tier={String(run.data.tier ?? "medium")} />
			</div>
			<div className={styles.cardFoot}>
				<span>
					{stationLabel(station)} · {t_round(run.data.round)}
				</span>
				<span className={styles.row}>
					{prNumber > 0 ? <span className={styles.mono}>#{prNumber}</span> : null}
					{Number(run.data.startedAt ?? 0) > 0 ? <TimeAgo at={Number(run.data.startedAt)} /> : null}
				</span>
			</div>
		</a>
	);
}

function t_round(round: unknown): string {
	return `${String(round ?? 1)}/3`;
}

// ---- Queue (the composer) ----------------------------------------------------------------------------------------

function QueueScreen({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const projects = useStates(root, ProjectKind, PROJECT_READ);
	const tasks = useStates(root, TaskKind, TASK_READ);
	const queued = tasks.filter((task) => String(task.data.status) === "queued");
	return (
		<div className={styles.composerPage} data-rocket-queue="">
			<TaskComposer root={root} projects={projects} />
			<div className={styles.composerQueue}>
				<div className={styles.composerQueueHead}>
					<span>{t("queuedTasks")}</span>
					<span className={styles.tag}>{queued.length}</span>
				</div>
				{queued.length === 0 ? (
					<div className={styles.empty}>{t("noQueued")}</div>
				) : (
					<div className={styles.list}>
						{queued.map((task) => (
							<QueuedTask key={task.id} task={task} root={root} />
						))}
					</div>
				)}
			</div>
		</div>
	);
}

function QueuedTask({ task, root }: { readonly task: Item; readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const links = useLinks();
	const goal = String(task.data.goal ?? "");
	const checks: string[] = Array.isArray(task.data.doneWhen) ? (task.data.doneWhen as string[]) : [];
	const start = async () => {
		if (task.can.start === undefined) return;
		const made = await action.run((ctx) => task.can.start.startRun({}, ctx));
		if (made.kind === "done" && made.value.run)
			links.open({ kind: "workspace", workspace: root }, { kind: "piece", piece: ["run", made.value.run] });
	};
	const cancel = async () => {
		if (task.can.edit?.cancel === undefined) return;
		await action.run((ctx) => task.can.edit.cancel({}, ctx));
	};
	return (
		<div className={styles.listItem} data-rocket-queued={task.id}>
			<div className={styles.grow}>
				<div className={styles.listItemTitle}>{goal.split("\n")[0]}</div>
				<div className={`${styles.row} ${styles.small}`} style={{ marginTop: "0.25rem" }}>
					<span className={styles.tag}>{String(task.data.projectName ?? "")}</span>
					<span>
						{checks.length} check{checks.length === 1 ? "" : "s"}
					</span>
				</div>
			</div>
			<button className={`${styles.button} ${styles.primary}`} onClick={start} type="button">
				<Icon name="play" /> {t("start")}
			</button>
			<button className={`${styles.button} ${styles.ghost}`} onClick={cancel} type="button">
				{t("cancel")}
			</button>
			<ErrorLine text={action.error} />
		</div>
	);
}

function TaskComposer({ root, projects }: { readonly root: WorkspaceId; readonly projects: readonly Item[] }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const [goal, setGoal] = useState("");
	const [doneWhen, setDoneWhen] = useState<string[]>([""]);
	const [outOfScope, setOutOfScope] = useState("");
	const [project, setProject] = useState("");
	const chosen = project || projects[0]?.id || "";
	const selected = projects.find((one) => one.id === chosen);
	const [localError, setLocalError] = useState("");
	const ws = useWorkspace(root, ["children", "makes"] as const);
	const make = ws.kind === "ready" ? ((ws.held.can as Loose).make as Loose) : undefined;

	const submit = async () => {
		const trimmedChecks = doneWhen.map((one) => one.trim()).filter((one) => one !== "");
		let problem = "";
		if (goal.trim() === "") problem = t("refuseNoGoal");
		else if (trimmedChecks.length > 3) problem = t("refuseTooMany");
		else if (chosen === "") problem = t("noProject");
		setLocalError(problem);
		if (problem !== "" || make === undefined) return;
		const input = {
			goal: goal.trim(),
			doneWhen: trimmedChecks,
			outOfScope: outOfScope.trim(),
			project: chosen,
		};
		const made = await action.run((ctx) =>
			make.makeThing({ kind: TaskKind.name, name: goal.trim().split("\n")[0].slice(0, 70), input }, ctx),
		);
		if (made.kind === "done") {
			setGoal("");
			setDoneWhen([""]);
			setOutOfScope("");
		}
	};

	const model = selected?.data.model as { provider: string; model: string; thinking?: string } | null | undefined;
	const modelLabel = model
		? `${model.model}${model.thinking && model.thinking !== "off" ? ` ${model.thinking}` : ""}`
		: t("composerModel");
	const machine = String(selected?.data.machine ?? "");
	const repository = String(selected?.data.repository ?? "");

	return (
		<div className={styles.composerHero}>
			<h1 className={styles.composerTitle}>{t("composerTitle")}</h1>
			<div className={styles.projectPickerWrap}>
				<span className={styles.projectPickerField}>
					<select
						aria-label={t("project")}
						className={styles.projectPicker}
						data-rocket-project=""
						onChange={(event) => setProject(event.currentTarget.value)}
						value={chosen}
					>
						{projects.length === 0 ? <option value="">{t("noProjectPick")}</option> : null}
						{projects.map((one) => (
							<option key={one.id} value={one.id}>
								{one.name}
							</option>
						))}
					</select>
					<Icon name="chevron" />
				</span>
				<a className={styles.projectAdd} href={hrefOf(links, root, ["rules"])}>
					<Icon name="plus" /> {t("newProject")}
				</a>
			</div>
			<div className={styles.composerBox} data-rocket-task-form="">
				<textarea
					aria-label={t("goal")}
					className={styles.composerGoal}
					data-rocket-goal=""
					onChange={(event) => setGoal(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
					}}
					placeholder={t("composerGoalPlaceholder")}
					rows={3}
					value={goal}
				/>
				<div className={styles.composerSpecs}>
					<div className={styles.specRow}>
						<span className={styles.specLabel}>
							{t("doneWhen")} <span className={styles.specOptional}>({t("composerOptional")})</span>
						</span>
						<div className={styles.specInputs}>
							{doneWhen.map((check, at) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: the ordered check inputs
								<div className={styles.checkLine} key={`check-${at}`}>
									<span className={styles.checkNum}>{at + 1}</span>
									<input
										className={styles.specInput}
										data-rocket-check={at}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setDoneWhen((now) => now.map((one, index) => (index === at ? value : one)));
										}}
										placeholder={at === 0 ? t("composerChecksPlaceholder") : t("doneWhenPlaceholder")}
										value={check}
									/>
									{doneWhen.length > 1 ? (
										<button
											aria-label={t("removeCheck")}
											className={`${styles.button} ${styles.ghost}`}
											onClick={() => setDoneWhen((now) => now.filter((_, index) => index !== at))}
											style={{ minBlockSize: "1.5rem", padding: "0.1rem 0.4rem" }}
											type="button"
										>
											×
										</button>
									) : null}
								</div>
							))}
							{doneWhen.length < 3 ? (
								<button
									className={`${styles.button} ${styles.ghost}`}
									data-rocket-add-check=""
									onClick={() => setDoneWhen((now) => [...now, ""])}
									style={{ alignSelf: "flex-start", minBlockSize: "1.6rem", padding: "0.15rem 0.45rem" }}
									type="button"
								>
									<Icon name="plus" /> {t("addCheck")}
								</button>
							) : null}
						</div>
					</div>
					<div className={styles.specRow}>
						<span className={styles.specLabel}>
							{t("outOfScope")} <span className={styles.specOptional}>({t("composerOptional")})</span>
						</span>
						<div className={styles.specInputs}>
							<input
								aria-label={t("outOfScope")}
								className={styles.specInput}
								data-rocket-scope=""
								onChange={(event) => setOutOfScope(event.currentTarget.value)}
								placeholder={t("composerScopePlaceholder")}
								value={outOfScope}
							/>
						</div>
					</div>
				</div>
				<div className={styles.composerBar}>
					<span className={styles.composerHint}>{t("composerShortcut")}</span>
					<div className={styles.composerBarRight}>
						<span className={styles.modelChip}>{modelLabel}</span>
						<button
							aria-label={t("queueTask")}
							className={styles.sendButton}
							data-rocket-queue-task=""
							disabled={action.pending || projects.length === 0}
							onClick={submit}
							title={t("queueTask")}
							type="button"
						>
							<Icon name="arrowUp" />
						</button>
					</div>
				</div>
			</div>
			<div className={styles.composerFoot}>
				<span className={styles.footItem}>
					<Icon name="folder" /> {machine !== "" ? machine : t("composerNoSandbox")}
				</span>
				<span className={styles.footItem}>
					<Icon name="shield" /> {repository !== "" ? repository : t("composerNoRepository")} ·{" "}
					{t("composerTierHint")}
				</span>
			</div>
			{projects.length === 0 ? (
				<div className={`${styles.error} ${styles.composerError}`}>{t("noProject")}</div>
			) : null}
			{localError !== "" ? (
				<div className={`${styles.error} ${styles.composerError}`} data-rocket-refusal="">
					{localError}
				</div>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}

// ---- Run page ----------------------------------------------------------------------------------------------------

const STATIONS = ["spec", "implement", "self-verify", "gates", "review", "human-gate", "merged"] as const;

function stationIndex(station: string): number {
	if (station === "merged") return 6;
	const at = STATIONS.indexOf(station as never);
	return at < 0 ? 0 : at;
}

function stationLabel(station: string): string {
	if (station === "human-gate") return "human gate";
	if (station === "self-verify") return "self verify";
	return station;
}

function RunScreen({ root, runId }: { readonly root: WorkspaceId; readonly runId: string }) {
	const { t } = useMessages(messages);
	const hold = useThing(RunKind, root, runId as never, RUN_READ as never);
	const ready = hold.kind === "ready" ? hold.held : undefined;
	const data = (ready?.data ?? {}) as Record<string, Loose>;
	const can = (ready?.can ?? {}) as Loose;
	const taskHold = useThing(TaskKind, root, (data.task as never) ?? undefined, TASK_READ as never);
	const taskData = (taskHold.kind === "ready" ? taskHold.held.data : {}) as Record<string, Loose>;
	const action = useAction();
	const [tab, setTab] = useState<"chat" | "changes">("chat");
	const links = useLinks();
	const Frame = useComponent(SessionFrame);

	if (hold.kind === "unavailable" || hold.kind === "failed") return <p className={styles.muted}>{t("runNotFound")}</p>;
	if (ready === undefined) return <p className={styles.muted}>{t("loading")}</p>;

	const station = String(data.station ?? "spec");
	const outcome = String(data.outcome ?? "running");
	const tier = String(data.tier ?? "medium") as Tier;
	const prNumber = Number(data.prNumber ?? 0);
	const checks: string[] = Array.isArray(taskData.doneWhen)
		? (taskData.doneWhen as string[])
		: Array.isArray(data.restated)
			? (data.restated as string[])
			: [];
	const observed: { index: number; observed: string }[] = Array.isArray(data.checkEvidence)
		? (data.checkEvidence as { index: number; observed: string }[])
		: [];
	const commands: { command: string; output: string }[] = Array.isArray(data.commands)
		? (data.commands as { command: string; output: string }[])
		: [];
	const screenshots: string[] = Array.isArray(data.screenshots) ? (data.screenshots as string[]) : [];
	const findings: { round: number; title: string; detail: string; answer: string }[] = Array.isArray(data.findings)
		? (data.findings as { round: number; title: string; detail: string; answer: string }[])
		: [];
	const index = stationIndex(station);
	const changesOpen = data.changesOpened === true;
	const ci = String(data.ci ?? "none");

	const openChanges = () => {
		setTab("changes");
		if (!changesOpen && can.control?.markChangesOpened !== undefined)
			void action.run((ctx) => can.control.markChangesOpened({}, ctx));
	};
	const revert = async () => {
		if (can.control?.revert === undefined) return;
		await action.run((ctx) => can.control.revert({}, ctx));
	};

	let ask = "";
	let askTone = "";
	let askIcon = "·";
	if (outcome === "awaiting-human") {
		ask =
			tier === "high"
				? changesOpen
					? t("highAsk")
					: t("highLocked")
				: tier === "low"
					? t("lowAuto")
					: t("mediumAsk");
		askTone = tier === "high" ? styles.askHigh : "";
		askIcon = "!";
	} else if (outcome === "merged") {
		ask = t("merged");
		askTone = styles.askDone;
		askIcon = "✓";
	} else if (outcome === "reverted") {
		ask = `${t("reverted")} — ${t("revertDone")}`;
		askTone = styles.askHigh;
		askIcon = "!";
	} else if (outcome === "stopped") {
		ask = `${t("stopped")}: ${String(data.stopReason ?? "")}`;
		askTone = styles.askHigh;
		askIcon = "!";
	} else if (station === "gates") {
		ask = ci === "pending" ? t("waitingCi") : t("waitingAgent");
	} else if (station === "review") {
		ask = Number(data.reviewRound ?? 0) === 0 ? t("waitingCi") : t("waitingReviewer");
	} else {
		ask = t("waitingAgent");
	}

	return (
		<div data-rocket-run={runId}>
			<a className={styles.backLink} href={hrefOf(links, root, ["board"])}>
				<Icon name="arrow" /> {t("board")}
			</a>
			<header className={styles.runHeader}>
				<div className={styles.runTitleRow}>
					<h2 className={styles.runTitle}>{String(data.title ?? "")}</h2>
					{outcome === "merged" ? (
						<button
							className={`${styles.button} ${styles.danger}`}
							data-rocket-revert=""
							onClick={revert}
							type="button"
						>
							<Icon name="revert" /> {t("revert")}
						</button>
					) : null}
				</div>
				<div className={styles.runMeta}>
					<span className={styles.tag}>{String(data.projectName ?? "")}</span>
					<TierTag tier={tier} />
					<OutcomeBadge outcome={outcome} />
					{prNumber > 0 ? (
						<a className={styles.link} href={String(data.pr ?? "#")} rel="noreferrer" target="_blank">
							PR #{prNumber}
						</a>
					) : null}
					<span className={styles.metaDot}>·</span>
					<span>
						{t("round")} {String(data.round ?? 1)}/3
					</span>
					<span className={styles.metaDot}>·</span>
					<span>{String(data.model ?? "")}</span>
					{String(data.repository ?? "") !== "" ? (
						<>
							<span className={styles.metaDot}>·</span>
							<span className={styles.mono}>{String(data.repository)}</span>
						</>
					) : null}
				</div>
				<div className={styles.stepper} data-rocket-stepper="">
					{STATIONS.map((one, at) => {
						const cls =
							outcome === "stopped"
								? styles.step
								: at < index
									? `${styles.step} ${styles.stepDone}`
									: at === index
										? `${styles.step} ${styles.stepNow}`
										: styles.step;
						return (
							<span className={cls} key={one}>
								<span className={styles.stepNum}>{at + 1}</span>
								{stationLabel(one)}
							</span>
						);
					})}
					{outcome === "stopped" ? (
						<span className={`${styles.step} ${styles.stepStop}`}>
							<span className={styles.stepNum}>!</span>
							stopped
						</span>
					) : null}
				</div>
			</header>

			<div className={`${styles.ask} ${askTone}`} data-rocket-ask="">
				<span className={styles.askIcon}>{askIcon}</span>
				<span className={styles.askText}>
					{ask}
					{outcome === "awaiting-human" ? (
						<>
							{" "}
							<a
								className={styles.link}
								href={links.href(
									{ kind: "workspace", workspace: root },
									{ kind: "app", app: "pi.coding.app" as never, piece: ["~inbox"] },
								)}
							>
								{t("inbox")}
							</a>
						</>
					) : null}
				</span>
			</div>

			<div className={styles.cols2} data-rocket-decision="">
				<div className={styles.panel}>
					<div className={styles.panelTitle}>{t("checks")}</div>
					{checks.length === 0 ? <p className={styles.muted}>{t("none")}</p> : null}
					{checks.map((check, at) => (
						<div className={styles.checkRow} key={`${at}-${check}`}>
							<span className={styles.checkNum}>{at + 1}</span>
							<span>{check}</span>
						</div>
					))}
				</div>
				<div className={styles.panel}>
					<div className={styles.panelTitle}>{t("observed")}</div>
					{checks.map((check, at) => {
						const one = observed.find((entry) => entry.index === at);
						return (
							<div className={styles.checkRow} data-rocket-observed={at} key={`${at}-${check}`}>
								<span className={styles.checkNum}>{one === undefined ? "–" : "✓"}</span>
								{one !== undefined ? (
									<span className={styles.observedText}>{one.observed}</span>
								) : (
									<span className={styles.observedMissing}>{t("noObserved")}</span>
								)}
							</div>
						);
					})}
				</div>
			</div>

			<div className={styles.cols2}>
				<div className={styles.panel}>
					<div className={styles.panelTitle}>{t("evidence")}</div>
					<div className={`${styles.row} ${styles.small}`} style={{ marginBottom: "0.35rem" }}>
						<span>{t("stamp")}:</span>
						<span className={styles.mono}>{String(data.stamp ?? "none")}</span>
					</div>
					{commands.length === 0 && screenshots.length === 0 ? (
						<p className={styles.muted}>{t("noEvidence")}</p>
					) : null}
					<div className={styles.stack}>
						{commands.map((one, at) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: ordered evidence
							<div className={styles.evidenceBlock} key={`command-${at}`}>
								<span className={styles.command}>$ {one.command}</span>
								<pre className={styles.pre}>{one.output}</pre>
							</div>
						))}
					</div>
					{screenshots.length > 0 ? (
						<div className={styles.shotGrid}>
							{screenshots.map((shot) => (
								<ScreenshotView
									key={shot}
									machine={String(data.machine ?? "")}
									session={String(data.session ?? "")}
									shot={shot}
								/>
							))}
						</div>
					) : null}
				</div>

				<div className={styles.panel}>
					<div className={styles.panelHead}>
						<div className={styles.panelTitle}>{t("ci")}</div>
						<span
							className={`${styles.badge} ${
								ci === "passed"
									? styles.badgePositive
									: ci === "failed"
										? styles.badgeNegative
										: ci === "pending"
											? styles.badgeInfo
											: styles.badgeMuted
							}`}
						>
							{ci === "passed"
								? t("ciPassed")
								: ci === "failed"
									? t("ciFailed")
									: ci === "pending"
										? t("ciPending")
										: t("ciNone")}
						</span>
					</div>
					{String(data.ciUrl ?? "") !== "" ? (
						<div className={styles.ciRow}>
							<a className={styles.link} href={String(data.ciUrl)} rel="noreferrer" target="_blank">
								{String(data.ciUrl)}
							</a>
						</div>
					) : null}
					<hr className={styles.divider} />
					<div className={styles.panelHead}>
						<div className={styles.panelTitle}>{t("review")}</div>
						<span className={styles.tag}>{t("reviewRound", Number(data.reviewRound ?? 0))}</span>
					</div>
					{findings.length === 0 ? <p className={styles.muted}>{t("noFindings")}</p> : null}
					{findings.map((finding, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: ordered findings
						<div className={styles.finding} key={`finding-${at}`}>
							<div className={styles.findingHead}>
								<span>
									{finding.round}. {finding.title}
								</span>
								<span
									className={`${styles.badge} ${
										finding.answer === "" ? styles.badgeWarning : styles.badgePositive
									}`}
								>
									{finding.answer === "" ? t("findingOpen") : t("findingAnswered")}
								</span>
							</div>
							<span className={styles.findingDetail}>{finding.detail}</span>
							{finding.answer !== "" ? <span className={styles.findingAnswer}>→ {finding.answer}</span> : null}
						</div>
					))}
				</div>
			</div>

			<div className={styles.tabs}>
				<button
					className={tab === "chat" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
					data-rocket-tab="chat"
					onClick={() => setTab("chat")}
					type="button"
				>
					{t("chat")}
				</button>
				<button
					className={tab === "changes" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
					data-rocket-tab="changes"
					onClick={openChanges}
					type="button"
				>
					{t("changes")}
					{changesOpen ? <span className={styles.tabCheck}>✓</span> : null}
				</button>
			</div>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
			{String(data.session ?? "") === "" ? null : (
				<div className={styles.frame} data-rocket-frame="">
					{tab === "changes" ? (
						<RunChanges session={String(data.session) as SessionId} />
					) : Frame === undefined ? (
						<p className={styles.muted}>{t("waitingAgent")}</p>
					) : (
						<Frame session={String(data.session) as SessionId} />
					)}
				</div>
			)}
		</div>
	);
}

/** The run session's built-in Changes pane (pi.vcs): the stack from the base branch and its diffs. */
function RunChanges({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const entries = useRegistry(SessionParts);
	const mainHold = useMainConversation(session);
	const main = mainHold.kind === "ready" ? mainHold.main : undefined;
	const [piece, setPiece] = useState<readonly string[]>([]);
	const part = entries?.find((entry) => entry.slot === "side" && entry.part === "pi.vcs.changes");
	if (part === undefined || part.slot !== "side")
		return (
			<p className={styles.muted} data-rocket-changes-missing="">
				The Changes pane is not available here — enable the version control (pi.vcs) plugin.
			</p>
		);
	if (main === undefined) return <p className={styles.muted}>{t("loading")}</p>;
	const Pane = part.component as unknown as ComponentType<{
		readonly session: SessionId;
		readonly conversation: string;
		readonly piece: readonly string[];
		readonly onPiece: (next: readonly string[]) => void;
	}>;
	return (
		<div className={styles.vcsPane} data-rocket-changes="">
			<Pane
				conversation={main as unknown as string}
				onPiece={(next) => setPiece(next)}
				piece={piece}
				session={session}
			/>
		</div>
	);
}

/** A screenshot stored in the run session's folder: a thumbnail that opens a full view, via Pi's Files download. */
function ScreenshotView({
	session,
	machine,
	shot,
}: {
	readonly session: string;
	readonly machine: string;
	readonly shot: string;
}) {
	if (session === "" || machine === "") return <span className={styles.screenshotChip}>🖼 {shot}</span>;
	return <ScreenshotImage machine={machine} session={session} shot={shot} />;
}

function ScreenshotImage({
	session,
	machine,
	shot,
}: {
	readonly session: string;
	readonly machine: string;
	readonly shot: string;
}) {
	const agent = useSessionAgent(session as SessionId, ["location"] as never);
	const location =
		agent.kind === "ready"
			? ((agent.held.data as Loose).location as { machine: string; folder: string } | null)
			: null;
	const folder = location?.folder ?? "";
	const fullPath =
		shot.startsWith("/") || shot.startsWith("~")
			? shot
			: folder === ""
				? ""
				: `${folder.replace(/\/+$/, "")}/${shot.replace(/^\.\//, "")}`;
	const filesHold = useHeld(Files, { workspace: session as WorkspaceId, machine: machine as never }, [
		"access",
	] as never);
	const files = filesHold.kind === "ready" ? ((filesHold.held as Loose).plain as Loose) : undefined;
	const action = useAction(filesHold.kind === "ready" ? filesHold.held : undefined);
	const [url, setUrl] = useState("");
	const [failed, setFailed] = useState("");
	const [open, setOpen] = useState(false);
	const asked = useRef("");
	useEffect(() => {
		if (files === undefined || fullPath === "" || asked.current === fullPath) return;
		asked.current = fullPath;
		void action
			.run((ctx) => files.download({ path: fullPath, lasts: "hour" }, ctx))
			.then((result) => {
				if (result.kind === "done" && typeof result.value?.url === "string") setUrl(result.value.url);
				else
					setFailed(
						typeof action.error === "string" && action.error !== "" ? action.error : "Image could not be loaded",
					);
			});
	}, [files, fullPath, action]);
	return (
		<>
			<button
				className={styles.shotChip}
				data-rocket-shot={shot}
				disabled={url === ""}
				onClick={() => setOpen(true)}
				title={failed !== "" ? failed : url === "" ? "Loading image…" : "View image"}
				type="button"
			>
				{url !== "" ? (
					<img alt={shot} className={styles.shotThumb} src={url} />
				) : (
					<span className={styles.shotPlaceholder}>{failed !== "" ? "⚠" : "🖼"}</span>
				)}
				<span className={styles.shotName}>{shot}</span>
			</button>
			{open && url !== "" ? (
				<div aria-label="Screenshot preview" aria-modal="true" className={styles.lightbox} role="dialog">
					<button
						aria-label="Close image"
						className={styles.lightboxBackdrop}
						onClick={() => setOpen(false)}
						type="button"
					/>
					<img alt={shot} className={styles.lightboxImg} src={url} />
					<a
						className={styles.lightboxOpen}
						download={shot.split("/").pop() ?? "image"}
						href={url}
						target="_blank"
						rel="noreferrer"
					>
						Open
					</a>
				</div>
			) : null}
			{failed !== "" ? <span className={styles.shotError}>{failed}</span> : null}
		</>
	);
}

// ---- Run log -----------------------------------------------------------------------------------------------------

function LogScreen({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const runs = useStates(root, RunKind, RUN_READ);
	const finished = runs.filter((run) => String(run.data.outcome ?? "") !== "running");
	const merged = runs.filter((run) => String(run.data.outcome ?? "") === "merged").length;
	const revertedRecent = runs.filter((run) => {
		const at = Number(run.data.revertedAt ?? 0);
		const ended = Number(run.data.endedAt ?? 0);
		return (
			String(run.data.outcome ?? "") === "reverted" && at > 0 && ended > 0 && at - ended <= 14 * 24 * 3600 * 1000
		);
	}).length;
	const rounds = runs.reduce((sum, run) => sum + Number(run.data.failedRounds ?? 0), 0);
	return (
		<div data-rocket-log="">
			<div className={styles.head}>
				<div className={styles.titleWrap}>
					<h2 className={styles.title}>{t("runLog")}</h2>
					<span className={styles.subtitle}>Reverts and rounds first, not volume.</span>
				</div>
			</div>
			<div className={styles.kpis}>
				<div className={styles.kpi}>
					<div className={styles.kpiLabel}>{t("mergedCount")}</div>
					<div className={`${styles.kpiValue} ${styles.kpiOk}`}>{merged}</div>
				</div>
				<div className={styles.kpi}>
					<div className={styles.kpiLabel}>{t("reverts14")}</div>
					<div className={revertedRecent > 0 ? `${styles.kpiValue} ${styles.kpiAlert}` : styles.kpiValue}>
						{revertedRecent}
					</div>
				</div>
				<div className={styles.kpi}>
					<div className={styles.kpiLabel}>{t("roundsTotal")}</div>
					<div className={styles.kpiValue}>{rounds}</div>
				</div>
			</div>
			{finished.length === 0 ? (
				<div className={styles.empty}>{t("logEmpty")}</div>
			) : (
				<div className={styles.tableWrap}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th>{t("taskCol")}</th>
								<th>{t("tierCol")}</th>
								<th>{t("modelCol")}</th>
								<th>{t("costCol")}</th>
								<th>{t("roundsCol")}</th>
								<th>{t("stampCol")}</th>
								<th>{t("outcomeCol")}</th>
								<th>{t("revertedCol")}</th>
							</tr>
						</thead>
						<tbody>
							{finished.map((run) => {
								const at = Number(run.data.revertedAt ?? 0);
								const ended = Number(run.data.endedAt ?? 0);
								const recent =
									String(run.data.outcome ?? "") === "reverted" &&
									at > 0 &&
									ended > 0 &&
									at - ended <= 14 * 24 * 3600 * 1000;
								return (
									<tr data-rocket-log-row={run.id} key={run.id}>
										<td>
											<a className={styles.link} href={hrefOf(links, root, ["run", run.id])}>
												{String(run.data.title ?? run.name)}
											</a>
										</td>
										<td>
											<TierTag tier={String(run.data.tier ?? "")} />
										</td>
										<td className={styles.mono}>{String(run.data.model ?? "")}</td>
										<td className={styles.mono}>{String(run.data.cost ?? 0)}</td>
										<td className={styles.mono}>{String(run.data.failedRounds ?? 0)}</td>
										<td className={styles.mono}>{String(run.data.stamp ?? "none")}</td>
										<td>
											<OutcomeBadge outcome={String(run.data.outcome ?? "")} />
										</td>
										<td>{recent ? t("yes") : t("no")}</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}

// ---- Misses ------------------------------------------------------------------------------------------------------

function MissesScreen({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const misses = useStates(root, MissKind, MISS_READ);
	const open = misses.filter((miss) => String(miss.data.constraintTask ?? "") === "").length;
	return (
		<div data-rocket-misses="">
			<div className={styles.head}>
				<div className={styles.titleWrap}>
					<h2 className={styles.title}>{t("misses")}</h2>
					<span className={styles.subtitle}>
						{open > 0 ? `${open} miss${open === 1 ? "" : "es"} still without a constraint.` : t("missesEmpty")}
					</span>
				</div>
			</div>
			{misses.length === 0 ? (
				<div className={styles.empty}>{t("missesEmpty")}</div>
			) : (
				<div className={styles.list}>
					{misses.map((miss) => (
						<MissItem key={miss.id} miss={miss} root={root} />
					))}
				</div>
			)}
		</div>
	);
}

function MissItem({ miss, root }: { readonly miss: Item; readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const [level, setLevel] = useState<string>(String(miss.data.level ?? "test"));
	const [goal, setGoal] = useState("");
	const [checksText, setChecksText] = useState("");
	const [outOfScope, setOutOfScope] = useState("");
	const [proof, setProof] = useState(String(miss.data.proof ?? ""));
	const status = String(miss.data.status ?? "open");
	const hasConstraint = String(miss.data.constraintTask ?? "") !== "";

	const saveLevel = async (next: string) => {
		setLevel(next);
		await action.run((ctx) => miss.can.edit.setLevel({ level: next }, ctx));
	};
	const constrain = async () => {
		const doneWhen = checksText
			.split("\n")
			.map((one) => one.trim())
			.filter((one) => one !== "")
			.slice(0, 3);
		await action.run((ctx) =>
			miss.can.edit.constrain({ goal: goal.trim(), doneWhen, outOfScope: outOfScope.trim() }, ctx),
		);
	};
	const prove = async () => {
		if (proof.trim() === "") return;
		await action.run((ctx) => miss.can.edit.prove({ proof: proof.trim() }, ctx));
	};
	const statusClass =
		status === "resolved" ? styles.badgePositive : hasConstraint ? styles.badgeInfo : styles.badgeWarning;
	return (
		<div className={styles.missCard} data-rocket-miss={miss.id}>
			<div className={styles.missHead}>
				<span className={styles.missTitle}>{String(miss.data.whatWentWrong ?? miss.name)}</span>
				<span className={`${styles.badge} ${statusClass}`}>
					{hasConstraint ? (status === "resolved" ? t("resolved") : t("constraintMade")) : t("noConstraint")}
				</span>
			</div>
			<div className={styles.levelRow}>
				<span className={styles.label}>{t("level")}</span>
				<select
					className={styles.select}
					data-rocket-level=""
					onChange={(event) => void saveLevel(event.currentTarget.value)}
					style={{ inlineSize: "auto" }}
					value={level}
				>
					{["architecture", "types", "lint", "test", "prose"].map((one) => (
						<option key={one} value={one}>
							{one}
						</option>
					))}
				</select>
				<span className={styles.levelHint}>{t("levelHint")}</span>
			</div>
			{!hasConstraint ? (
				<div className={styles.constraintForm}>
					<input
						className={`${styles.input} ${styles.span2}`}
						data-rocket-constraint-goal=""
						onChange={(event) => setGoal(event.currentTarget.value)}
						placeholder={t("goal")}
						value={goal}
					/>
					<textarea
						className={`${styles.textarea} ${styles.span2}`}
						data-rocket-constraint-checks=""
						onChange={(event) => setChecksText(event.currentTarget.value)}
						placeholder={`${t("doneWhen")} — one per line (1 to 3)`}
						rows={2}
						value={checksText}
					/>
					<input
						className={`${styles.input} ${styles.span2}`}
						data-rocket-constraint-scope=""
						onChange={(event) => setOutOfScope(event.currentTarget.value)}
						placeholder={t("outOfScope")}
						value={outOfScope}
					/>
					<div className={`${styles.span2} ${styles.formActions}`}>
						<button
							className={`${styles.button} ${styles.primary}`}
							data-rocket-constrain=""
							disabled={action.pending}
							onClick={constrain}
							type="button"
						>
							<Icon name="plus" /> {t("makeConstraint")}
						</button>
					</div>
				</div>
			) : (
				<div className={styles.constraintForm}>
					<div className={styles.span2}>
						<span className={styles.small}>
							{t("constraintMade")}: <span className={styles.mono}>{String(miss.data.constraintTask)}</span>
						</span>
					</div>
					<textarea
						className={`${styles.textarea} ${styles.span2}`}
						data-rocket-proof=""
						onChange={(event) => setProof(event.currentTarget.value)}
						placeholder={t("proof")}
						rows={2}
						value={proof}
					/>
					<div className={`${styles.span2} ${styles.formActions}`}>
						<button className={styles.button} data-rocket-save-proof="" onClick={prove} type="button">
							{t("saveProof")}
						</button>
						{status === "resolved" ? <span className={styles.small}>{t("resolved")}</span> : null}
					</div>
				</div>
			)}
			<ErrorLine text={action.error} />
			<a
				className={`${styles.link} ${styles.small}`}
				href={hrefOf(links, root, ["run", String(miss.data.sourceRun ?? "")])}
			>
				{t("runKind")}
			</a>
		</div>
	);
}

// ---- Rules -------------------------------------------------------------------------------------------------------

function RulesScreen({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const projects = useStates(root, ProjectKind, PROJECT_READ);
	return (
		<div data-rocket-rules="">
			<div className={styles.head}>
				<div className={styles.titleWrap}>
					<h2 className={styles.title}>{t("rules")}</h2>
					<span className={styles.subtitle}>
						Projects tag tasks and set the repository, sandbox and tier paths.
					</span>
				</div>
			</div>
			<div className={styles.rulesGrid}>
				<div className={styles.stack}>
					<div className={styles.panelTitle} style={{ margin: 0 }}>
						{t("projects")}
					</div>
					{projects.length === 0 ? <div className={styles.empty}>{t("noProjects")}</div> : null}
					<div className={styles.list}>
						{projects.map((project) => {
							const model = project.data.model as { provider: string; model: string; thinking: string } | null;
							const paths = [...(project.data.protectedPaths ?? [])];
							return (
								<div className={styles.projectCard} data-rocket-project={project.id} key={project.id}>
									<div className={styles.projectName}>
										<span className={styles.projectDot} />
										{project.name}
									</div>
									<div className={styles.projectMeta}>
										<span className={styles.tag}>{String(project.data.repository)}</span>
										<span className={`${styles.tag} ${styles.mono}`}>{String(project.data.machine)}</span>
										<span>
											{model ? `${model.provider}/${model.model} (${model.thinking})` : "default model"}
										</span>
									</div>
									<div className={styles.small}>
										{t("protectedPaths")}: {paths.length > 0 ? paths.join(", ") : t("none")} ·{" "}
										{t("rulesPath")}:{" "}
										<span className={styles.mono}>{String(project.data.rulesPath ?? "")}</span>
									</div>
								</div>
							);
						})}
					</div>
					<div className={styles.ruleNote}>
						<span>{t("ruleProtected")}</span>
						<span>{t("ciWebhook")}</span>
					</div>
				</div>
				<section className={styles.panel}>
					<div className={styles.panelTitle}>{t("newProject")}</div>
					<ProjectForm root={root} />
				</section>
			</div>
		</div>
	);
}

function ProjectForm({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [name, setName] = useState("");
	const [repository, setRepository] = useState("");
	const [machine, setMachine] = useState(DEFAULT_MACHINE_ID);
	const [folder, setFolder] = useState("");
	const [model, setModel] = useState<ModelChoice | null>(null);
	const [protectedPaths, setProtectedPaths] = useState("");
	const [rulesPath, setRulesPath] = useState(".rocket/rules.md");
	const [allowHost, setAllowHost] = useState(true);
	const [localError, setLocalError] = useState("");
	const ws = useWorkspace(root, ["children", "makes"] as const);
	const make = ws.kind === "ready" ? ((ws.held.can as Loose).make as Loose) : undefined;
	const machines = useMachines(root);
	const machineRows = machines.kind === "ready" ? machines.rows : [];
	const offered = useSessionModels(root, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const ghHold = useHeld(GithubRepos, {}, ["snapshot"] as never);
	const ghReady = ghHold.kind === "ready" ? (ghHold.held as Loose) : undefined;
	const ghSnapshot = ghReady?.data?.snapshot as
		| { repos: { name: string; visibility: string; description: string }[]; expires: number; notice: string }
		| undefined;
	const ghAction = useAction(ghReady);
	const ghAsked = useRef(false);
	const [repoOpen, setRepoOpen] = useState(false);
	useEffect(() => {
		if (!isOwner || ghReady === undefined || ghAsked.current) return;
		ghAsked.current = true;
		if (ghSnapshot === undefined || ghSnapshot.expires <= Date.now())
			void ghAction.run((ctx) => ghReady.plain.refresh({}, ctx));
	}, [isOwner, ghReady, ghSnapshot, ghAction]);
	const typedQuery = repository.trim().toLowerCase();
	const suggestions = (ghSnapshot?.repos ?? [])
		.filter((one) => typedQuery === "" || one.name.toLowerCase().includes(typedQuery))
		.slice(0, 8);

	const submit = async () => {
		if (name.trim() === "" || repository.trim() === "" || machine.trim() === "") {
			setLocalError(t("refuseProject"));
			return;
		}
		if (make === undefined) return;
		setLocalError("");
		const input = {
			repository: repository.trim(),
			machine: machine.trim(),
			folder: folder.trim(),
			model,
			protectedPaths: protectedPaths
				.split(",")
				.map((one) => one.trim())
				.filter((one) => one !== ""),
			rulesPath: rulesPath.trim() || ".rocket/rules.md",
			allowHost,
		};
		const made = await action.run((ctx) => make.makeThing({ kind: ProjectKind.name, name: name.trim(), input }, ctx));
		if (made.kind === "done") {
			setName("");
			setRepository("");
			setMachine(DEFAULT_MACHINE_ID);
			setFolder("");
			setModel(null);
			setProtectedPaths("");
			setAllowHost(true);
		}
	};

	return (
		<div className={styles.form} data-rocket-project-form="">
			<div className={styles.cols2} style={{ marginBottom: 0 }}>
				<div className={styles.field}>
					<label className={styles.label} htmlFor="rocket-pname">
						{t("projectName")}
					</label>
					<input
						className={styles.input}
						data-rocket-project-name=""
						id="rocket-pname"
						onChange={(event) => setName(event.currentTarget.value)}
						value={name}
					/>
				</div>
				<div className={styles.field}>
					<label className={styles.label} htmlFor="rocket-prepo">
						{t("repository")}
					</label>
					<div className={styles.repoField}>
						<input
							autoComplete="off"
							className={styles.input}
							data-rocket-project-repo=""
							id="rocket-prepo"
							onBlur={() => setTimeout(() => setRepoOpen(false), 150)}
							onChange={(event) => {
								setRepository(event.currentTarget.value);
								setRepoOpen(true);
							}}
							onFocus={() => setRepoOpen(true)}
							placeholder="owner/repo"
							value={repository}
						/>
						{repoOpen && suggestions.length > 0 ? (
							<div className={styles.repoMenu} data-rocket-repo-menu="">
								{suggestions.map((one) => (
									<button
										className={styles.repoOption}
										key={one.name}
										onClick={() => {
											setRepository(one.name);
											setRepoOpen(false);
										}}
										onMouseDown={(event) => event.preventDefault()}
										type="button"
									>
										<span className={styles.repoOptionName}>{one.name}</span>
										<span className={styles.tag}>{one.visibility}</span>
										{one.description !== "" ? (
											<span className={styles.repoOptionDesc}>{one.description}</span>
										) : null}
									</button>
								))}
							</div>
						) : null}
					</div>
					<span className={styles.hint} data-rocket-gh-status="">
						{!isOwner
							? "Sign in as the Pi owner to suggest repositories from GitHub."
							: ghHold.kind === "loading"
								? "Loading GitHub repositories…"
								: ghSnapshot !== undefined && ghSnapshot.notice !== ""
									? ghSnapshot.notice
									: suggestions.length > 0
										? `${ghSnapshot?.repos.length ?? 0} repositories from GitHub — type to filter, click to pick.`
										: "Type owner/repo, or sign in with gh auth login to get suggestions."}
					</span>
				</div>
				<div className={styles.field}>
					<label className={styles.label} htmlFor="rocket-pmachine">
						{t("machine")}
					</label>
					{machineRows.length > 0 ? (
						<div className={styles.row} data-rocket-machines="">
							{machineRows.map((row) => (
								<button
									className={machine === row.machine ? `${styles.tag} ${styles.tagActive}` : styles.tag}
									key={row.machine}
									onClick={() => setMachine(row.machine)}
									title={row.agentsWork ? "Agents may work here" : "Agents may not work here yet"}
									type="button"
								>
									{row.name}
									{row.name === "This device" ? " (dev only)" : ""}
								</button>
							))}
						</div>
					) : null}
					<input
						className={styles.input}
						data-rocket-project-machine=""
						id="rocket-pmachine"
						onChange={(event) => setMachine(event.currentTarget.value)}
						placeholder={
							machineRows.length > 0
								? "Pick a machine above, or paste its id"
								: "Machine id — add an SSH host or Radius machine in Pi first"
						}
						value={machine}
					/>
				</div>
				<div className={styles.field}>
					<label className={styles.label} htmlFor="rocket-pfolder">
						{t("folder")}
					</label>
					<input
						className={styles.input}
						id="rocket-pfolder"
						onChange={(event) => setFolder(event.currentTarget.value)}
						value={folder}
					/>
				</div>
				<div className={styles.field}>
					<span className={styles.label}>{t("modelId")}</span>
					<ModelPicker
						addProvidersAt={PI_WORKSPACE}
						models={models}
						onChange={setModel}
						onNone={() => setModel(null)}
						value={model}
						variant="field"
					/>
					<span className={styles.hint}>
						{offered.kind === "failed" || offered.kind === "unavailable"
							? String(offered.kind === "failed" ? offered.error : offered.why)
							: "Leave unset to use the nearest session defaults."}
					</span>
				</div>
				<div className={styles.field}>
					<label className={styles.label} htmlFor="rocket-prules">
						{t("rulesPath")}
					</label>
					<input
						className={styles.input}
						id="rocket-prules"
						onChange={(event) => setRulesPath(event.currentTarget.value)}
						value={rulesPath}
					/>
				</div>
			</div>
			<div className={styles.field}>
				<label className={styles.label} htmlFor="rocket-ppaths">
					{t("protectedPaths")}
				</label>
				<input
					className={styles.input}
					id="rocket-ppaths"
					onChange={(event) => setProtectedPaths(event.currentTarget.value)}
					value={protectedPaths}
				/>
			</div>
			<label className={`${styles.row} ${styles.small}`} style={{ gap: "0.4rem" }}>
				<input
					checked={allowHost}
					onChange={(event) => setAllowHost(event.currentTarget.checked)}
					type="checkbox"
				/>
				{t("allowHost")}
			</label>
			<div className={styles.formActions}>
				<button
					className={`${styles.button} ${styles.primary}`}
					data-rocket-add-project=""
					disabled={action.pending}
					onClick={submit}
					type="button"
				>
					{action.pending ? t("addingProject") : t("addProject")}
				</button>
			</div>
			{localError !== "" ? <div className={styles.error}>{localError}</div> : null}
			<ErrorLine text={action.error} />
		</div>
	);
}
