// Rocket's three side views: Automations (tasks made on a schedule), Stats (what the factory did and spent) and API
// (keys for scripts). Automations and API are the owner's.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import styles from "./app.module.css";
import { Avatar, ago, type Can, type Go, nameOf, type Task, titleOf, useWorkspaceId } from "./app.tsx";
import { type Automation, type Every, type Failure, type Project, RocketAdmin, type Scope } from "./contract.ts";
import { GrowingTextarea } from "./growing-textarea.tsx";
import { RepoPicker } from "./repo-picker.tsx";
import { inWords, upcomingOf } from "./schedule.ts";
import { costText, statsOf, tokensText, tookText } from "./stats.ts";
import { checkDue, newerOf, type Source } from "./update.ts";

const NONE = {} as const;
const ADMIN = ["automations", "failures", "keys", "base", "pushover", "projects"] as const;

const SOURCES = ["sources", "updates"] as const;

/**
 * A newer Rocket, said quietly at the page's foot with the press that installs it: Pi Roam's own update of the plugin's
 * source, then this page loaded again to run it. For the owner only (plugins are theirs); nothing for anyone else, or
 * while Rocket is the newest its source's last check found. Pi Roam looks once a day; an open Rocket asks it to look
 * again when that was a while ago: as it opens, as its person comes back to it, and while it stays open.
 */
export function UpdateNotice() {
	const action = useAction();
	const hold = useHeld(ControlPlugins, NONE, SOURCES);
	const [stood, setStood] = useState<string | null>(null);
	const checking = useAction();
	const look = useRef(() => {});
	look.current = () => {
		if (hold.kind !== "ready" || document.hidden || checking.pending) return;
		if (!checkDue(hold.held.data.updates, Date.now())) return;
		const can = hold.held.plain as Can;
		// One that fails (no network) says nothing: the next look tries again.
		void checking.run((ctx) => can.checkUpdates({}, ctx));
	};
	const ready = hold.kind === "ready";
	useEffect(() => {
		if (!ready) return;
		const now = () => look.current();
		now();
		const timer = setInterval(now, 5 * 60_000);
		document.addEventListener("visibilitychange", now);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", now);
		};
	}, [ready]);
	if (hold.kind !== "ready") return null;
	// A followed list comes as its rows; read either shape, so a change of Pi Roam's never stops the page for a notice.
	const held = hold.held.data.sources as unknown as
		| readonly Source[]
		| { readonly rows?: readonly Source[] }
		| undefined;
	const newer = newerOf(
		Array.isArray(held) ? held : ((held as { rows?: readonly Source[] } | undefined)?.rows ?? []),
		"rocket",
	);
	if (newer === undefined && stood === null) return null;
	const plain = hold.held.plain as Can;
	const update = async () => {
		if (newer === undefined) return;
		setStood(null);
		const done = await action.run((ctx) => plain.update({ source: newer.source }, ctx));
		if (done.kind !== "done") return;
		const outcome = (done.value as { sources?: { outcome: { kind: string; why?: string } }[] }).sources?.[0]?.outcome;
		if (outcome?.kind === "updated" || outcome?.kind === "installed") window.location.reload();
		else setStood(outcome?.why ?? "The update didn't go through.");
	};
	const busy = action.pending || newer?.working === true;
	return (
		<span className={styles.update} data-rocket-update="">
			{action.error ??
				stood ??
				(busy ? "Updating Rocket…" : `Update available${newer?.version ? ` · ${newer.version}` : ""}`)}
			{newer !== undefined && !busy ? (
				<button className={styles.link} data-rocket-update-now="" onClick={() => void update()} type="button">
					{action.error !== undefined || stood !== null ? "Try again" : "Update"}
				</button>
			) : null}
		</span>
	);
}

/** The owner's remote, or the line to show in its place. */
function useAdmin(): {
	readonly data?: {
		automations: readonly Automation[];
		failures: readonly Failure[];
		keys: readonly Can[];
		base: string;
		pushover: boolean;
		projects: readonly Project[];
	};
	readonly plain?: Can;
	readonly wait?: string;
} {
	const hold = useHeld(RocketAdmin, NONE, ADMIN);
	if (hold.kind === "ready") return { data: hold.held.data, plain: hold.held.plain };
	if (hold.kind === "loading") return { wait: "" };
	return { wait: hold.kind === "failed" ? hold.error : "Only this Pi's owner sets this up." };
}

/** An automation of this place whose last run could not start. */
export type Failed = Failure & { readonly goal: string };

/** The automations of `place` whose last run could not start; none for whoever is not the owner. */
export function useFailures(place: WorkspaceId): readonly Failed[] {
	const admin = useAdmin();
	return useMemo(() => {
		const data = admin.data;
		if (data === undefined) return [];
		return data.failures.flatMap((failed) => {
			const one = data.automations.find((other) => other.id === failed.id && other.workspace === place);
			return one === undefined ? [] : [{ ...failed, goal: one.goal }];
		});
	}, [admin.data, place]);
}

function Page({
	title,
	lede,
	children,
}: {
	readonly title: string;
	readonly lede: string;
	readonly children?: ReactNode;
}) {
	return (
		<div className={styles.feed}>
			<h1 className={styles.heading}>{title}</h1>
			<p className={styles.pageLede}>{lede}</p>
			{children}
		</div>
	);
}

/** When, as a person reads it: "in 3h", "tomorrow 09:00". */
function until(at: number): string {
	const minutes = Math.round((at - Date.now()) / 60_000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `in ${minutes}m`;
	if (minutes < 60 * 24) return `in ${Math.round(minutes / 60)}h`;
	return new Date(at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

const dateText = (at: number) =>
	new Date(at).toLocaleString(undefined, {
		weekday: "short",
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	});

export function Automations({
	place,
	projects,
	go,
}: {
	readonly place: WorkspaceId;
	readonly projects: readonly string[];
	readonly go: Go;
}) {
	const admin = useAdmin();
	const action = useAction();
	const [goal, setGoal] = useState("");
	const [typed, setTyped] = useState<string | null>(null);
	const [every, setEvery] = useState<Every>("day");
	const [hours, setHours] = useState(6);
	const [at, setAt] = useState("09:00");
	const [model, setModel] = useState<ModelChoice | null>(null);
	const offered = useSessionModels(useWorkspaceId(place), "new");
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const repository = typed ?? projects[0] ?? "";
	if (admin.data === undefined) return <Page lede={admin.wait ?? ""} title="Automations" />;
	const own = admin.data.automations.filter((one) => one.workspace === place);
	const failed = new Map(admin.data.failures.map((one) => [one.id, one]));
	const upcoming = upcomingOf(own, 5);
	const save = (input: object) => action.run((ctx) => admin.plain.saveAutomation(input, ctx));
	const add = async () => {
		const saved = await save({
			workspace: place,
			goal: goal.trim(),
			repository: repository.trim(),
			...(model !== null ? { model } : {}),
			every,
			hours,
			at,
			zone,
			enabled: true,
		});
		if (saved.kind === "done") setGoal("");
	};
	const inputOf = (one: Automation) => ({
		id: one.id,
		workspace: one.workspace,
		goal: one.goal,
		repository: one.repository,
		every: one.every,
		hours: one.hours,
		at: one.at,
		zone: one.zone,
	});
	return (
		<Page
			lede="A task Rocket starts by itself, on a schedule. Each run is an ordinary task: built, reviewed, and yours to merge."
			title="Automations"
		>
			<div data-rocket-automations={own.length}>
				{own.length === 0 ? <p className={styles.none}>No automations yet.</p> : null}
				<div className={styles.routines}>
					{own.map((one) => (
						<article className={styles.routine} data-rocket-automation={one.enabled ? "on" : "off"} key={one.id}>
							<header className={styles.routineHead}>
								<Avatar repository={one.repository} />
								<h3 className={styles.routineTitle} title={one.goal}>
									{titleOf(one.goal)}
								</h3>
								<button
									aria-checked={one.enabled}
									aria-label={one.enabled ? "Pause" : "Resume"}
									className={styles.switch}
									data-rocket-automation-switch=""
									disabled={action.pending}
									onClick={() => void save({ ...inputOf(one), enabled: !one.enabled })}
									role="switch"
									type="button"
								/>
							</header>
							<p className={styles.routineMeta}>
								{nameOf(one.repository)} · {inWords(one)}
							</p>
							<p className={styles.routineNext}>
								{one.enabled ? `Next run ${dateText(one.nextAt)} (${until(one.nextAt)})` : "Paused"}
							</p>
							{failed.has(one.id) ? (
								<p className={styles.routineFailed} data-rocket-automation-failed="">
									Its last run could not start ({ago(failed.get(one.id)!.at)} ago): {failed.get(one.id)!.error}
								</p>
							) : one.runs > 0 ? (
								<p className={styles.routineMeta}>
									Ran {one.runs} {one.runs === 1 ? "time" : "times"}, last {ago(one.lastAt)} ago.{" "}
									<button
										className={styles.link}
										onClick={() => go({ view: "home", task: one.lastTask })}
										type="button"
									>
										Open its last task
									</button>
								</p>
							) : null}
							<footer className={styles.routineActions}>
								<button
									className={styles.quiet}
									disabled={action.pending}
									onClick={async () => {
										const ran = await action.run((ctx) => admin.plain.runAutomation({ id: one.id }, ctx));
										if (ran.kind === "done") go({ view: "home", task: ran.value.task });
									}}
									type="button"
								>
									Run now
								</button>
								<button
									className={`${styles.quiet} ${styles.danger}`}
									disabled={action.pending}
									onClick={() => void action.run((ctx) => admin.plain.removeAutomation({ id: one.id }, ctx))}
									type="button"
								>
									Delete
								</button>
							</footer>
						</article>
					))}
				</div>
			</div>
			{upcoming.length > 0 ? (
				<>
					<h2 className={styles.heading}>Upcoming</h2>
					<div data-rocket-upcoming={upcoming.length}>
						{upcoming.map((run) => (
							<div className={styles.row} key={`${run.one.id}:${run.at}`}>
								<div className={styles.rowMain}>
									<Avatar repository={run.one.repository} />
									<span className={styles.rowTitle}>{titleOf(run.one.goal)}</span>
									<span className={styles.rowMeta}>{inWords(run.one)}</span>
									<span className={styles.age}>{dateText(run.at)}</span>
								</div>
							</div>
						))}
					</div>
				</>
			) : null}
			<h2 className={styles.heading}>New automation</h2>
			<div className={styles.composer}>
				<div className={styles.box}>
					<textarea
						aria-label="What should it build each time?"
						className={styles.goal}
						data-rocket-automation-goal=""
						onChange={(event) => setGoal(event.currentTarget.value)}
						placeholder="What should it build each time? e.g. Update the dependencies and fix what breaks."
						rows={2}
						value={goal}
					/>
					<div className={styles.bar}>
						<ModelPicker
							addProvidersAt={PI_WORKSPACE}
							models={offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : []}
							onChange={setModel}
							onNone={() => setModel(null)}
							value={model}
							variant="ghost"
						/>
					</div>
				</div>
				<div className={styles.fields}>
					<div>
						In
						<RepoPicker
							className={styles.field}
							known={projects}
							name="automation-repo"
							onChange={setTyped}
							value={repository}
						/>
					</div>
					<label>
						Run
						<select
							className={styles.field}
							onChange={(event) => setEvery(event.currentTarget.value as Every)}
							value={every}
						>
							<option value="day">every day at</option>
							<option value="weekday">weekdays at</option>
							<option value="hours">every … hours</option>
						</select>
					</label>
					{every === "hours" ? (
						<input
							aria-label="Hours"
							className={styles.field}
							max={720}
							min={1}
							onChange={(event) => setHours(Math.max(1, Math.round(Number(event.currentTarget.value) || 1)))}
							type="number"
							value={hours}
						/>
					) : (
						<input
							aria-label="Time"
							className={styles.field}
							onChange={(event) => setAt(event.currentTarget.value)}
							title={zone}
							type="time"
							value={at}
						/>
					)}
					<button
						className={styles.primary}
						data-rocket-automation-add=""
						disabled={action.pending || goal.trim() === "" || repository.trim() === ""}
						onClick={add}
						type="button"
					>
						Add
					</button>
				</div>
				<ErrorLine text={action.error} />
			</div>
		</Page>
	);
}

function Tile({ label, value, hint }: { readonly label: string; readonly value: string; readonly hint?: string }) {
	return (
		<div className={styles.tile}>
			<span className={styles.tileLabel}>{label}</span>
			<strong className={styles.tileValue}>{value}</strong>
			{hint !== undefined ? <span className={styles.tileLabel}>{hint}</span> : null}
		</div>
	);
}

export function StatsView({ tasks }: { readonly tasks: readonly Task[] }) {
	const stats = useMemo(() => statsOf(tasks, Date.now()), [tasks]);
	const most = Math.max(1, ...stats.days.map((day) => Math.max(day.started, day.merged)));
	return (
		<Page lede="What the factory has done here, counted from its tasks." title="Stats">
			<div className={styles.tiles} data-rocket-stats={stats.tasks}>
				<Tile hint={`${stats.working} working · ${stats.ready} ready`} label="Tasks" value={String(stats.tasks)} />
				<Tile
					hint={stats.tasks > 0 ? `${Math.round((stats.merged / stats.tasks) * 100)}% of all` : undefined}
					label="Merged"
					value={String(stats.merged)}
				/>
				<Tile
					hint="of merged tasks"
					label="First review passed"
					value={stats.firstPass === null ? "–" : `${Math.round(stats.firstPass * 100)}%`}
				/>
				<Tile
					hint="median"
					label="Start to merge"
					value={stats.medianMs === null ? "–" : tookText(stats.medianMs)}
				/>
				<Tile label="Tokens" value={tokensText(stats.tokens)} />
				<Tile
					hint={stats.merged > 0 ? `${costText(stats.micros / stats.merged)} per merge` : undefined}
					label="Cost"
					value={costText(stats.micros)}
				/>
			</div>
			<h2 className={styles.heading}>Last 14 days</h2>
			<div className={styles.chart}>
				{stats.days.map((day) => (
					<div
						className={styles.day}
						key={day.day}
						title={`${day.day}: ${day.started} started, ${day.merged} merged`}
					>
						<div className={styles.bars}>
							<span className={styles.barStarted} style={{ blockSize: `${(day.started / most) * 100}%` }} />
							<span className={styles.barMerged} style={{ blockSize: `${(day.merged / most) * 100}%` }} />
						</div>
						<span className={styles.dayLabel}>{Number(day.day.slice(8))}</span>
					</div>
				))}
			</div>
			<p className={styles.legend}>
				<span className={styles.barStarted} /> started <span className={styles.barMerged} /> merged
			</p>
			<h2 className={styles.heading}>Projects</h2>
			<table className={styles.table}>
				<thead>
					<tr>
						<th>Project</th>
						<th>Tasks</th>
						<th>Merged</th>
						<th>Tokens</th>
						<th>Cost</th>
					</tr>
				</thead>
				<tbody>
					{stats.projects.map((project) => (
						<tr key={project.repository}>
							<td>
								<Avatar repository={project.repository} /> {project.repository}
							</td>
							<td>{project.tasks}</td>
							<td>{project.merged}</td>
							<td>{tokensText(project.tokens)}</td>
							<td>{costText(project.micros)}</td>
						</tr>
					))}
				</tbody>
			</table>
			{stats.tasks === 0 ? <p className={styles.none}>Nothing to count yet.</p> : null}
		</Page>
	);
}

const ENDPOINTS = [
	["GET", "/tasks", "The tasks, newest first; ?repository=owner/name for one project's"],
	["POST", "/tasks", "Start a task: { goal, repository, quick }"],
	["GET", "/tasks/:id", "One task"],
	["POST", "/tasks/:id/reply", "Answer a task, or tell it more: { text }"],
	["POST", "/tasks/:id/merge", "Merge a ready task; close a quick one"],
	["POST", "/tasks/:id/stop", "Stop a task"],
	["GET", "/projects", "The projects and their instructions"],
	["POST", "/projects", "Set a project's instructions: { repository, instructions }"],
	["GET", "/stats", "What the factory did and spent"],
	["GET", "/automations", "The automations"],
	["POST", "/automations/:id/run", "Run an automation now"],
] as const;

export function ApiView({ place }: { readonly place: WorkspaceId }) {
	const admin = useAdmin();
	const action = useAction();
	const [name, setName] = useState("");
	const [scope, setScope] = useState<Scope>("read");
	const [token, setToken] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	if (admin.data === undefined) return <Page lede={admin.wait ?? ""} title="API" />;
	const keys = admin.data.keys.filter((key) => key.workspace === place);
	const url = `${window.location.origin}${admin.data.base}`;
	const create = async () => {
		const made = await action.run((ctx) =>
			admin.plain.createKey({ name: name.trim(), scope, workspace: place }, ctx),
		);
		if (made.kind !== "done") return;
		setToken(made.value.token);
		setCopied(false);
		setName("");
	};
	return (
		<Page
			lede="Start, watch and merge tasks from a script or another tool. A key reaches the tasks of this place only."
			title="API"
		>
			<pre className={styles.code} data-rocket-api-url="">{`curl ${url}/tasks \\
  -H "Authorization: Bearer $ROCKET_KEY"`}</pre>
			<h2 className={styles.heading}>MCP</h2>
			<p className={styles.pageLede}>
				The same things as tools for an MCP client (Claude Code, Cursor and others): add this server with a key as
				its bearer token. A key that reads gets the tools that read.
			</p>
			<pre className={styles.code} data-rocket-mcp-url="">{`claude mcp add --transport http rocket ${url}/mcp \\
  --header "Authorization: Bearer $ROCKET_KEY"`}</pre>
			<h2 className={styles.heading}>Keys</h2>
			{token !== null ? (
				<div className={styles.reveal} data-rocket-token="">
					<span>Copy this key now. It is not shown again.</span>
					<code>{token}</code>
					<button
						className={styles.quiet}
						onClick={() => void navigator.clipboard.writeText(token).then(() => setCopied(true))}
						type="button"
					>
						{copied ? "Copied" : "Copy"}
					</button>
					<button className={styles.quiet} onClick={() => setToken(null)} type="button">
						Done
					</button>
				</div>
			) : null}
			{keys.map((key) => (
				<div className={styles.row} data-rocket-key={key.scope} key={key.id}>
					<div className={styles.rowMain}>
						<span className={styles.rowTitle}>{key.name}</span>
						<code className={styles.rowMeta}>{key.hint}</code>
						<span className={styles.rowMeta}>{key.scope === "write" ? "reads and writes" : "reads"}</span>
						<span className={styles.rowMeta}>
							{key.uses === 0 ? "never used" : `used ${key.uses}×, ${ago(key.lastUsedAt)} ago`}
						</span>
					</div>
					<button
						className={`${styles.quiet} ${styles.danger}`}
						disabled={action.pending}
						onClick={() => void action.run((ctx) => admin.plain.removeKey({ id: key.id }, ctx))}
						type="button"
					>
						Remove
					</button>
				</div>
			))}
			<div className={styles.fields}>
				<input
					aria-label="Key name"
					className={styles.field}
					data-rocket-key-name=""
					onChange={(event) => setName(event.currentTarget.value)}
					placeholder="What is the key for?"
					value={name}
				/>
				<select
					aria-label="What it may do"
					className={styles.field}
					data-rocket-key-scope=""
					onChange={(event) => setScope(event.currentTarget.value as Scope)}
					value={scope}
				>
					<option value="read">reads only</option>
					<option value="write">reads and writes</option>
				</select>
				<button
					className={styles.primary}
					data-rocket-key-add=""
					disabled={action.pending || name.trim() === ""}
					onClick={create}
					type="button"
				>
					Make key
				</button>
			</div>
			<ErrorLine text={action.error} />
			<h2 className={styles.heading}>Endpoints</h2>
			<table className={styles.table}>
				<tbody>
					{ENDPOINTS.map(([method, path, what]) => (
						<tr key={`${method} ${path}`}>
							<td>
								<code>
									{method} {path}
								</code>
							</td>
							<td>{what}</td>
							<td>{method === "GET" ? "read" : "write"}</td>
						</tr>
					))}
				</tbody>
			</table>
		</Page>
	);
}

/** How Rocket reaches its person when it is not in front of them: this browser, and their phone through Pushover. */
/** One project's standing instructions: a box that saves what it holds. */
function Instructions({
	repository,
	saved,
	save,
	bare = false,
}: {
	readonly repository: string;
	/** Without the project's name over it: its own page says it. */
	readonly bare?: boolean;
	readonly saved: string;
	readonly save: (instructions: string) => Promise<boolean>;
}) {
	const [text, setText] = useState(saved);
	const [state, setState] = useState<"" | "saving" | "saved">("");
	const changed = text.trim() !== saved.trim();
	return (
		<section className={styles.project} data-rocket-instructions={repository}>
			{bare ? null : (
				<h2 className={styles.projectName}>
					<Avatar repository={repository} />
					{repository === "" ? "Scratch" : repository}
					{repository === "" ? <small>quick tasks with no repository</small> : null}
				</h2>
			)}
			<GrowingTextarea
				aria-label={`Instructions for ${repository === "" ? "Scratch" : repository}`}
				className={styles.field}
				maxLength={16000}
				onChange={(event) => {
					setText(event.currentTarget.value);
					setState("");
				}}
				placeholder="What every task here should know: how to run and test it, conventions to keep, what to leave alone."
				rows={saved === "" && text === "" ? 2 : 5}
				value={text}
			/>
			<div className={styles.fields}>
				<span className={styles.grow}>{state === "saved" ? "Saved. New tasks here get it." : ""}</span>
				<button
					className={styles.quiet}
					data-rocket-instructions-save=""
					disabled={!changed || state === "saving"}
					onClick={async () => {
						setState("saving");
						setState((await save(text)) ? "saved" : "");
					}}
					type="button"
				>
					Save
				</button>
			</div>
		</section>
	);
}

/**
 * Projects: each repository worked in, and Scratch, with the standing instructions its tasks are given besides their
 * goal. The owner's.
 */
export function ProjectsView({ projects }: { readonly projects: readonly string[] }) {
	const admin = useAdmin();
	const action = useAction();
	if (admin.data === undefined)
		return (
			<Page lede="" title="Projects">
				<p className={styles.none}>{admin.wait}</p>
			</Page>
		);
	const saved = admin.data.projects;
	const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	// Every repository worked in or instructed, then Scratch.
	const names = [...new Set([...projects, ...saved.map((one) => one.repository)].filter((name) => name !== "")), ""];
	const save = async (repository: string, instructions: string) =>
		(await action.run((ctx) => admin.plain.saveProject({ repository, instructions }, ctx))).kind === "done";
	return (
		<Page
			lede="A project is a repository. What you write here is given to every task in it, quick or built, besides its goal."
			title="Projects"
		>
			{names.map((repository) => (
				<Instructions
					key={repository}
					repository={repository}
					save={(text) => save(repository, text)}
					saved={saved.find((one) => same(one.repository, repository))?.instructions ?? ""}
				/>
			))}
			<ErrorLine text={action.error} />
		</Page>
	);
}

/** A project's standing instructions on its own page; nothing for anyone but the owner, whose they are. */
export function ProjectInstructions({ repository }: { readonly repository: string }) {
	const admin = useAdmin();
	const action = useAction();
	if (admin.data === undefined) return admin.wait ? <p className={styles.none}>{admin.wait}</p> : null;
	const saved =
		admin.data.projects.find((one) => one.repository.toLowerCase() === repository.toLowerCase())?.instructions ?? "";
	return (
		<>
			<Instructions
				bare
				key={repository}
				repository={repository}
				save={async (instructions) =>
					(await action.run((ctx) => admin.plain.saveProject({ repository, instructions }, ctx))).kind === "done"
				}
				saved={saved}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}

export function SettingsView({
	notify,
	setNotify,
}: {
	readonly notify: string;
	readonly setNotify: (permission: NotificationPermission) => void;
}) {
	const admin = useAdmin();
	const action = useAction();
	const [user, setUser] = useState("");
	const [token, setToken] = useState("");
	const [tested, setTested] = useState<string | null>(null);
	const test = async () => {
		setTested(null);
		const sent = await action.run((ctx) => admin.plain.testPushover({}, ctx));
		if (sent.kind === "done") setTested(sent.value.message);
	};
	const save = async () => {
		const saved = await action.run((ctx) =>
			admin.plain.setPushover({ user: user.trim(), token: token.trim(), origin: window.location.origin }, ctx),
		);
		if (saved.kind !== "done") return;
		setUser("");
		setToken("");
		await test();
	};
	return (
		<Page
			lede="How Rocket reaches you when a task needs you: it is ready to merge, it stopped, or its builder asked something."
			title="Settings"
		>
			<h2 className={styles.heading}>This browser</h2>
			<div className={styles.fields}>
				<span className={styles.grow}>
					{notify === "granted"
						? "Notifications are on while a Rocket tab is open."
						: notify === "denied"
							? "Notifications are blocked for this site in the browser's settings."
							: "Shows a notification while a Rocket tab is open in the background."}
				</span>
				{notify === "default" ? (
					<button
						className={styles.quiet}
						onClick={() => void Notification.requestPermission().then(setNotify)}
						type="button"
					>
						Turn on
					</button>
				) : null}
			</div>
			<h2 className={styles.heading}>Pushover</h2>
			{admin.data === undefined ? (
				<p className={styles.none}>{admin.wait}</p>
			) : (
				<div data-rocket-pushover={admin.data.pushover ? "on" : "off"}>
					<p className={styles.pageLede}>
						Reaches your phone with nothing open. From{" "}
						<a href="https://pushover.net" rel="noreferrer" target="_blank">
							pushover.net
						</a>
						, give your user key and the API token of an application you made there. They stay on this Pi and are
						not shown again.
					</p>
					{admin.data.pushover ? (
						<div className={styles.fields}>
							<span className={styles.grow}>
								<span className={`${styles.dot} ${styles.ready} ${styles.inline}`} /> Pushover is set up.
							</span>
							<button className={styles.quiet} disabled={action.pending} onClick={test} type="button">
								Send a test
							</button>
							<button
								className={`${styles.quiet} ${styles.danger}`}
								disabled={action.pending}
								onClick={() => void action.run((ctx) => admin.plain.removePushover({}, ctx))}
								type="button"
							>
								Remove
							</button>
						</div>
					) : (
						<div className={styles.fields}>
							<input
								aria-label="User key"
								autoComplete="off"
								className={styles.field}
								data-rocket-pushover-user=""
								onChange={(event) => setUser(event.currentTarget.value)}
								placeholder="Your user key"
								type="password"
								value={user}
							/>
							<input
								aria-label="API token"
								autoComplete="off"
								className={`${styles.field} ${styles.grow}`}
								data-rocket-pushover-token=""
								onChange={(event) => setToken(event.currentTarget.value)}
								placeholder="Application API token"
								type="password"
								value={token}
							/>
							<button
								className={styles.primary}
								data-rocket-pushover-save=""
								disabled={action.pending || user.trim() === "" || token.trim() === ""}
								onClick={save}
								type="button"
							>
								Save and test
							</button>
						</div>
					)}
					{tested !== null ? (
						<p className={styles.none} data-rocket-pushover-tested="">
							{tested}
						</p>
					) : null}
					<ErrorLine text={action.error} />
				</div>
			)}
		</Page>
	);
}
