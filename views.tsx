// Rocket's three side views: Automations (tasks made on a schedule), Stats (what the factory did and spent) and API
// (keys for scripts). Automations and API are the owner's.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useMemo, useState } from "react";
import styles from "./app.module.css";
import { ago, type Can, type Go, nameOf, Swatch, type Task, titleOf } from "./app.tsx";
import { type Automation, type Every, type Failure, RocketAdmin, type Scope } from "./contract.ts";
import { inWords } from "./schedule.ts";
import { costText, statsOf, tokensText, tookText } from "./stats.ts";

const NONE = {} as const;
const ADMIN = ["automations", "failures", "keys", "base"] as const;

/** The owner's remote, or the line to show in its place. */
function useAdmin(): {
	readonly data?: {
		automations: readonly Automation[];
		failures: readonly Failure[];
		keys: readonly Can[];
		base: string;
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
	const offered = useSessionModels(place, "new");
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const repository = typed ?? projects[0] ?? "";
	if (admin.data === undefined) return <Page lede={admin.wait ?? ""} title="Automations" />;
	const own = admin.data.automations.filter((one) => one.workspace === place);
	const failed = new Map(admin.data.failures.map((one) => [one.id, one]));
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
				{own.map((one) => (
					<article className={styles.feedCard} data-rocket-automation={one.enabled ? "on" : "off"} key={one.id}>
						<div className={styles.row}>
							<div className={styles.rowMain}>
								<span
									className={`${styles.dot} ${failed.has(one.id) ? styles.stopped : one.enabled ? styles.ready : ""}`}
								/>
								<span className={styles.rowTitle} title={one.goal}>
									{titleOf(one.goal)}
								</span>
								<span className={styles.rowMeta}>
									<Swatch repository={one.repository} />
									{nameOf(one.repository)}
								</span>
								<span className={styles.rowMeta}>{inWords(one)}</span>
								<span className={styles.rowMeta}>{one.enabled ? `next ${until(one.nextAt)}` : "paused"}</span>
							</div>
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
								className={styles.quiet}
								disabled={action.pending}
								onClick={() => void save({ ...inputOf(one), enabled: !one.enabled })}
								type="button"
							>
								{one.enabled ? "Pause" : "Resume"}
							</button>
							<button
								aria-label="Delete"
								className={styles.quiet}
								disabled={action.pending}
								onClick={() => void action.run((ctx) => admin.plain.removeAutomation({ id: one.id }, ctx))}
								type="button"
							>
								Delete
							</button>
						</div>
						{failed.has(one.id) ? (
							<p className={styles.feedNote} data-rocket-automation-failed="">
								Its last run could not start ({ago(failed.get(one.id)!.at)} ago): {failed.get(one.id)!.error}
							</p>
						) : null}
						{one.runs > 0 ? (
							<p className={styles.feedNote}>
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
					</article>
				))}
			</div>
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
							models={offered.kind === "ready" ? offered.rows : undefined}
							onChange={setModel}
							onNone={() => setModel(null)}
							value={model}
							variant="ghost"
						/>
					</div>
				</div>
				<div className={styles.fields}>
					<label>
						In
						<input
							aria-label="Repository"
							className={styles.field}
							data-rocket-automation-repo=""
							onChange={(event) => setTyped(event.currentTarget.value)}
							placeholder="owner/repository"
							spellCheck={false}
							value={repository}
						/>
					</label>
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
								<Swatch repository={project.repository} /> {project.repository}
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
	["GET", "/tasks", "The tasks, newest first"],
	["POST", "/tasks", "Start a task: { goal, repository }"],
	["GET", "/tasks/:id", "One task"],
	["POST", "/tasks/:id/merge", "Merge a ready task"],
	["POST", "/tasks/:id/stop", "Stop a task"],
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
						className={styles.quiet}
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
