// The Rocket app: say what to build, watch it happen, merge it. A rail of tasks, and one of two things beside it: the
// composer, or a task with its chat, its diff and its Merge button.

import { PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type AppProps,
	ErrorLine,
	type RouteShape,
	useAction,
	useComponent,
	useHeldEach,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { type FileDiff, type Status, type TaskFields, TaskKind } from "./contract.ts";

/** The app's piece of the address: nothing (the composer) or `t/<task>`. */
export type Screen = { readonly task: string | null };

export const rocketRoute: RouteShape<Screen> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: { task: null }, inner: [] };
		if (segments[0] === "t" && segments[1] !== undefined && segments.length === 2)
			return { value: { task: segments[1] }, inner: [] };
		return undefined;
	},
	format: (value) => (value.task === null ? [] : ["t", value.task]),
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
] as const satisfies readonly (keyof TaskFields)[];

// biome-ignore lint/suspicious/noExplicitAny: a held thing's ticks are read loosely on the page
type Can = any;
type Task = Pick<TaskFields, (typeof READ)[number]> & { readonly id: string; readonly can: Can };

const LABEL: Record<Status, string> = {
	working: "Building",
	reviewing: "In review",
	ready: "Ready for you",
	merged: "Merged",
	stopped: "Stopped",
};

/** The tasks of `place`. */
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
	return tasks;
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

const titleOf = (goal: string) => goal.split("\n")[0]!.slice(0, 80);

/** The tasks by project (a repository), the project worked in last first. */
function byProject(tasks: readonly Task[]): readonly (readonly [string, readonly Task[]])[] {
	const groups = new Map<string, Task[]>();
	for (const task of [...tasks].sort((x, y) => y.startedAt - x.startedAt))
		groups.set(task.repository, [...(groups.get(task.repository) ?? []), task]);
	const waits = (task: Task) => (task.status === "ready" ? 0 : 1);
	return [...groups].map(([repository, own]) => [repository, own.sort((x, y) => waits(x) - waits(y))] as const);
}

export function RocketAppView({ root, path, route }: AppProps<Screen>) {
	const place = placeOf(root, path);
	const tasks = useTasks(place);
	const projects = byProject(tasks);
	// The project a new task is for: the one whose + was pressed, else the one worked in last.
	const [picked, setPicked] = useState<string | null>(null);
	const open = tasks.find((task) => task.id === route.value.task);
	const waiting = tasks.filter((task) => task.status === "ready").length;
	const compose = (repository: string | null) => {
		setPicked(repository);
		route.go({ task: null });
	};
	return (
		<div className={styles.app} data-rocket-app="">
			<nav className={styles.rail}>
				<div className={styles.railTop}>
					<span className={waiting > 0 ? styles.need : undefined} data-rocket-need={waiting}>
						{waiting} need you
					</span>
					<button
						aria-label="New task"
						className={styles.plus}
						data-rocket-new=""
						onClick={() => compose(null)}
						title="New task"
						type="button"
					>
						+
					</button>
				</div>
				{projects.map(([repository, own]) => (
					<Project
						key={repository}
						onNew={() => compose(repository)}
						onOpen={(task) => route.go({ task })}
						open={route.value.task}
						repository={repository}
						tasks={own}
					/>
				))}
			</nav>
			<main className={styles.main}>
				{open !== undefined ? (
					<TaskView key={open.id} task={open} />
				) : (
					<Composer
						key={picked ?? ""}
						onStarted={(task) => route.go({ task })}
						place={place}
						repositories={[...new Set([...(picked !== null ? [picked] : []), ...projects.map(([name]) => name)])]}
					/>
				)}
			</main>
		</div>
	);
}

/**
 * A project in the rail: its live tasks, and its merged ones folded behind their count, so a project with a long
 * history reads as the few tasks still moving. Its name folds the whole project.
 */
function Project({
	repository,
	tasks,
	open,
	onOpen,
	onNew,
}: {
	readonly repository: string;
	readonly tasks: readonly Task[];
	readonly open: string | null;
	readonly onOpen: (task: string) => void;
	readonly onNew: () => void;
}) {
	const [folded, setFolded] = useState(false);
	const [history, setHistory] = useState(false);
	const live = tasks.filter((task) => task.status !== "merged");
	const merged = tasks.filter((task) => task.status === "merged");
	const waiting = live.filter((task) => task.status === "ready").length;
	// The open task shows wherever it sits.
	const shown = (list: readonly Task[], all: boolean) => list.filter((task) => all || task.id === open);
	const row = (task: Task) => (
		<button
			className={[
				styles.item,
				task.id === open ? styles.itemOpen : "",
				task.status === "merged" ? styles.itemDone : "",
			].join(" ")}
			data-rocket-task={task.status}
			key={task.id}
			onClick={() => onOpen(task.id)}
			type="button"
		>
			<span className={`${styles.dot} ${styles[task.status]}`} />
			<span className={styles.itemText}>
				<span className={styles.itemTitle}>{titleOf(task.goal)}</span>
				{task.status !== "merged" ? (
					<span className={styles.itemMeta}>
						{task.note !== "" ? task.note.split("\n")[0] : LABEL[task.status]}
					</span>
				) : null}
			</span>
		</button>
	);
	return (
		<section data-rocket-project={repository}>
			<header className={styles.project}>
				<button
					aria-expanded={!folded}
					className={styles.projectName}
					onClick={() => setFolded(!folded)}
					title={repository}
					type="button"
				>
					{repository.split("/")[1]}
				</button>
				{folded && live.length > 0 ? (
					<span className={waiting > 0 ? styles.need : undefined}>
						{waiting > 0 ? `${waiting} need you` : `${live.length} moving`}
					</span>
				) : null}
				<span className={styles.rule} />
				<button
					aria-label={`New task in ${repository}`}
					className={styles.plus}
					onClick={onNew}
					title={`New task in ${repository}`}
					type="button"
				>
					+
				</button>
			</header>
			{shown(live, !folded).map(row)}
			{merged.length > 0 && !folded ? (
				<button
					aria-expanded={history}
					className={styles.fold}
					data-rocket-merged={merged.length}
					onClick={() => setHistory(!history)}
					type="button"
				>
					{history ? "▾" : "▸"} {merged.length} merged
				</button>
			) : null}
			{shown(merged, history && !folded).map(row)}
		</section>
	);
}

function Composer({
	place,
	repositories,
	onStarted,
}: {
	readonly place: WorkspaceId;
	readonly repositories: readonly string[];
	readonly onStarted: (task: string) => void;
}) {
	const action = useAction();
	const [goal, setGoal] = useState("");
	const [typed, setTyped] = useState<string | null>(null);
	const [model, setModel] = useState<ModelChoice | null>(null);
	// The repository of the newest task until the person types another: the second task needs only its goal.
	const repository = typed ?? repositories[0] ?? "";
	const hold = useWorkspace(place, [] as const);
	const make = hold.kind === "ready" ? (hold.held.can as Can).make : undefined;
	const offered = useSessionModels(place, "new");
	const ready = goal.trim() !== "" && repository.trim() !== "" && make !== undefined && !action.pending;

	const start = async () => {
		if (!ready) return;
		const input = { goal: goal.trim(), repository: repository.trim(), ...(model !== null ? { model } : {}) };
		const made = await action.run((ctx) =>
			make.makeThing({ kind: TaskKind.name, name: titleOf(input.goal), input }, ctx),
		);
		if (made.kind === "done") onStarted(made.value.thing);
	};
	const onKey = (event: KeyboardEvent) => {
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		void start();
	};

	return (
		<div className={styles.composer}>
			<h1 className={styles.hero}>What should be built?</h1>
			<div className={styles.box}>
				<textarea
					aria-label="What should be built?"
					// biome-ignore lint/a11y/noAutofocus: the composer is the screen
					autoFocus
					className={styles.goal}
					data-rocket-goal=""
					onChange={(event) => setGoal(event.currentTarget.value)}
					onKeyDown={onKey}
					placeholder="Describe the change. Rocket builds it, tests it, has it reviewed and hands you a pull request to merge."
					rows={4}
					value={goal}
				/>
				<div className={styles.bar}>
					<input
						aria-label="Repository"
						className={styles.repo}
						data-rocket-repo=""
						list="rocket-repositories"
						onChange={(event) => setTyped(event.currentTarget.value)}
						onKeyDown={onKey}
						placeholder="owner/repository"
						spellCheck={false}
						value={repository}
					/>
					<datalist id="rocket-repositories">
						{repositories.map((one) => (
							<option key={one} value={one} />
						))}
					</datalist>
					<ModelPicker
						addProvidersAt={PI_WORKSPACE}
						models={offered.kind === "ready" ? offered.rows : undefined}
						onChange={setModel}
						onNone={() => setModel(null)}
						value={model}
						variant="ghost"
					/>
					<button className={styles.primary} data-rocket-start="" disabled={!ready} onClick={start} type="button">
						{action.pending ? "Starting…" : "Start"}
					</button>
				</div>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

function TaskView({ task }: { readonly task: Task }) {
	const action = useAction();
	const Frame = useComponent(SessionFrame);
	const [tab, setTab] = useState<"chat" | "diff">("chat");
	const call = (name: "merge" | "stop") => void action.run((ctx) => task.can.edit[name]({}, ctx));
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
					<span className={`${styles.dot} ${styles[task.status]}`} />
					<strong data-rocket-status="">
						{LABEL[task.status]}
						{task.status === "working" && task.round > 0 ? ` · fixing review round ${task.round}` : ""}
					</strong>
					<span>{task.repository}</span>
					{task.pr !== "" ? (
						<a href={task.pr} rel="noreferrer" target="_blank">
							Pull request ↗
						</a>
					) : null}
				</div>
				<div className={styles.tabs}>
					<button aria-pressed={tab === "chat"} onClick={() => setTab("chat")} type="button">
						Chat
					</button>
					<button
						aria-pressed={tab === "diff"}
						data-rocket-diff-tab=""
						disabled={task.pr === ""}
						onClick={() => setTab("diff")}
						type="button"
					>
						Diff
					</button>
				</div>
				{busy && task.can.edit !== undefined ? (
					<button className={styles.quiet} disabled={action.pending} onClick={() => call("stop")} type="button">
						Stop
					</button>
				) : null}
				{task.status === "ready" && task.can.edit !== undefined ? (
					<button
						className={styles.primary}
						data-rocket-merge=""
						disabled={action.pending}
						onClick={() => call("merge")}
						type="button"
					>
						{action.pending ? "Merging…" : "Merge"}
					</button>
				) : null}
			</header>
			{task.note !== "" ? (
				<pre className={styles.note} data-rocket-note="">
					{task.note}
				</pre>
			) : null}
			<ErrorLine text={action.error} />
			<div className={styles.body}>
				{tab === "diff" ? (
					<Diff task={task} />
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
