// Schedules settings page: every project's scheduled threads in one place, with run now, pause, delete, the runs
// upcoming across projects, and a form that adds one to the project picked.

import { Button, EmptyState } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ConfirmPopover, ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ago } from "../../domain/readable.ts";
import { inWords, upcomingOf } from "../../domain/schedule.ts";
import type { ProjectSchedule, ProjectScheduleInput } from "../../project-contract.ts";
import styles from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { LoadingStatus } from "../components/loading-status.tsx";
import { ProjectIcon } from "../projects/project-icon.tsx";
import { type Project, useProject, useProjects } from "../projects/use-projects.ts";
import type { Go } from "../route.ts";
import { SettingsPage } from "./settings-page.tsx";

type Every = ProjectScheduleInput["every"];

function untilText(at: number): string {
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

/** A project as this page holds it: its settings, and its name as its place has it. */
type Held = { readonly name: string; readonly project: Project };

/** Holds the project at `space` and reports it up, `undefined` once it is gone. */
function Watcher({
	space,
	name,
	report,
}: {
	readonly space: WorkspaceId;
	readonly name: string;
	readonly report: (space: string, held: Held | undefined) => void;
}) {
	const project = useProject(space);
	useEffect(() => {
		report(space, project === "loading" ? undefined : project === "missing" ? undefined : { name, project });
	}, [project, name, space, report]);
	useEffect(() => () => report(space, undefined), [space, report]);
	return null;
}

/** The input that changes nothing of a schedule but `enabled`. */
const toggled = (one: ProjectSchedule, enabled: boolean): ProjectScheduleInput => ({
	id: one.id,
	title: one.title,
	brief: one.brief,
	type: one.type,
	every: one.every,
	hours: one.hours,
	at: one.at,
	zone: one.zone,
	enabled,
});

function ScheduleCard({
	name,
	schedule,
	held,
	open,
	removed,
}: {
	readonly name: string;
	readonly schedule: ProjectSchedule;
	readonly held: Project;
	readonly open: (thread: string) => void;
	removed: (id: string) => void;
}) {
	const action = useAction(held.held as never);
	const { edit } = held;
	const run = async () => {
		if (edit === undefined) return;
		const ran = await action.run((ctx) => edit.runSchedule({ id: schedule.id }, ctx));
		if (ran.kind === "done") open(ran.value.thread);
	};
	return (
		<article
			className={styles.routine}
			data-rocket-schedule={schedule.enabled ? "on" : "off"}
			data-rocket-schedule-card={schedule.id}
			key={schedule.id}
		>
			<header className={styles.routineHead}>
				<ProjectIcon color={held.color} icon={held.icon} />
				<h3 className={styles.routineTitle} title={schedule.title}>
					{schedule.title}
				</h3>
				{edit !== undefined ? (
					<button
						aria-checked={schedule.enabled}
						aria-label={`${schedule.title} enabled`}
						className={styles.switch}
						data-rocket-schedule-toggle={schedule.id}
						disabled={action.pending}
						onClick={() => void action.run((ctx) => edit.putSchedule(toggled(schedule, !schedule.enabled), ctx))}
						role="switch"
						type="button"
					/>
				) : null}
			</header>
			<p className={styles.routineMeta}>
				{name} · {schedule.type === "research" ? "research" : "work"} · {inWords(schedule)}
			</p>
			<p className={styles.routineNext}>
				{schedule.enabled ? `Next run ${dateText(schedule.nextAt)} (${untilText(schedule.nextAt)})` : "Paused"}
			</p>
			{schedule.runs > 0 ? (
				<p className={styles.routineMeta}>
					Ran {schedule.runs} {schedule.runs === 1 ? "time" : "times"}, last {ago(schedule.lastAt)} ago.{" "}
					{schedule.lastThread !== "" ? (
						<button className={styles.link} onClick={() => open(schedule.lastThread)} type="button">
							Open its last thread
						</button>
					) : null}
				</p>
			) : null}
			{edit !== undefined ? (
				<footer className={styles.routineActions}>
					<Button
						className={styles.quiet}
						data-rocket-schedule-run={schedule.id}
						hierarchy="secondary"
						onClick={() => void run()}
						pending={action.pending}
					>
						Run now
					</Button>
					<ConfirmPopover
						act="Delete"
						data={{ "data-rocket-schedule-remove-ask": schedule.id }}
						onConfirm={async (ctx) => {
							await edit.dropSchedule({ id: schedule.id }, ctx);
							if (ctx.abortSignal?.aborted) return;
							removed(schedule.id);
						}}
						text="It stops running and is gone from the upcoming list. Threads it started stay."
						title="Delete schedule?"
						trigger={
							<Button
								className={`${styles.quiet} ${styles.danger}`}
								data-rocket-schedule-remove={schedule.id}
								hierarchy="secondary"
								semantic="negative"
							>
								Delete
							</Button>
						}
					/>
				</footer>
			) : null}
			<ErrorLine text={action.error} />
		</article>
	);
}

function NewSchedule({ held, close }: { readonly held: readonly Held[]; readonly close: () => void }) {
	const [space, setSpace] = useState<WorkspaceId | null>(null);
	const theirs = held.filter((one) => one.project.edit !== undefined);
	const chosen = theirs.find((one) => one.project.space === space) ?? theirs[0];
	const action = useAction(chosen?.project.held as never);
	const [title, setTitle] = useState("");
	const [brief, setBrief] = useState("");
	const [every, setEvery] = useState<Every>("day");
	const [hours, setHours] = useState(24);
	const [at, setAt] = useState("09:00");
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	const edit = chosen?.project.edit;

	const save = async () => {
		if (edit === undefined || title.trim() === "" || brief.trim() === "") return;
		const done = await action.run((ctx) =>
			edit.putSchedule({ title: title.trim(), brief: brief.trim(), every, hours, at, zone }, ctx),
		);
		if (done.kind === "done") {
			setTitle("");
			setBrief("");
			close();
		}
	};

	return (
		<div className={styles.composer}>
			<div className={styles.box}>
				<textarea
					aria-label="What should the thread do each time?"
					className={styles.goal}
					data-rocket-schedule-brief=""
					onChange={(event) => setBrief(event.currentTarget.value)}
					placeholder="What should the thread do each time? e.g. Check the dependencies for security fixes and report."
					rows={2}
					value={brief}
				/>
			</div>
			<div className={styles.fields}>
				<label>
					Title
					<input
						aria-label="Schedule title"
						className={styles.field}
						data-rocket-schedule-title=""
						onChange={(event) => setTitle(event.currentTarget.value)}
						placeholder="Daily triage"
						value={title}
					/>
				</label>
				{theirs.length > 1 ? (
					<label>
						Project
						<select
							aria-label="Project"
							className={styles.field}
							data-rocket-schedule-project=""
							onChange={(event) => setSpace(event.currentTarget.value as WorkspaceId)}
							value={chosen?.project.space ?? ""}
						>
							{theirs.map((one) => (
								<option key={one.project.space} value={one.project.space}>
									{one.name}
								</option>
							))}
						</select>
					</label>
				) : null}
				<label>
					Run
					<select
						aria-label="Cadence"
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
						max={168}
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
				<Button className={styles.quiet} hierarchy="tertiary" onClick={close}>
					Cancel
				</Button>
				<Button
					className={styles.primary}
					data-rocket-schedule-save=""
					disabled={edit === undefined || title.trim() === "" || brief.trim() === ""}
					hierarchy="primary"
					onClick={() => void save()}
					pending={action.pending}
				>
					Add
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

function ProjectSchedules({
	name,
	project,
	open,
	removed,
}: {
	readonly name: string;
	readonly project: Project;
	readonly open: (thread: string) => void;
	removed: (id: string) => void;
}) {
	return (
		<section data-rocket-schedules-project={project.space}>
			<h2 className={styles.heading}>
				<ProjectIcon color={project.color} icon={project.icon} /> {name}
			</h2>
			<div className={styles.routines}>
				{project.schedules.map((one) => (
					<ScheduleCard held={project} key={one.id} name={name} open={open} removed={removed} schedule={one} />
				))}
			</div>
		</section>
	);
}

export function SchedulesPage({ place, go }: { readonly place: WorkspaceId; readonly go: Go }) {
	const projects = useProjects(place);
	const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
	const [adding, setAdding] = useState(false);
	const report = useCallback((space: string, own: Held | undefined) => {
		setHeld((now) => {
			const next = new Map(now);
			if (own === undefined) next.delete(space);
			else next.set(space, own);
			return next;
		});
	}, []);
	const watchers: ReactNode =
		projects?.map(({ space, name }) => <Watcher key={space} name={name} report={report} space={space} />) ?? null;
	const every = useMemo(() => [...held.values()], [held]);
	const withSchedules = every.filter((one) => one.project.schedules.length > 0);
	const scheduleIds = withSchedules.flatMap((one) => one.project.schedules.map((schedule) => schedule.id));
	const focusAfter = useFocusAfterRemoval(scheduleIds.join("|"));
	const upcoming = upcomingOf(
		every.flatMap((one) => one.project.schedules),
		5,
	);
	const open = (space: WorkspaceId, thread: string) => go({ view: "projects", space, thread });
	const removed = (id: string) => {
		const next = scheduleIds[scheduleIds.indexOf(id) + 1];
		focusAfter(`[data-rocket-schedule-card="${id}"]`, () =>
			next === undefined
				? document.querySelector<HTMLElement>("main h1")
				: document.querySelector<HTMLElement>(`[data-rocket-schedule-card="${next}"] button`),
		);
	};

	return (
		<SettingsPage
			lede="Threads a project starts by itself, on a schedule. Each run is an ordinary thread of its project, and reports to its coordinator."
			title="Schedules"
		>
			{watchers}
			<div data-rocket-schedules={withSchedules.reduce((sum, one) => sum + one.project.schedules.length, 0)}>
				{projects === undefined ? (
					<LoadingStatus className={styles.none} label="Loading…" />
				) : withSchedules.length === 0 ? (
					<EmptyState.Root className={styles.emptyState} data-rocket-empty-state="">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Description>
									No schedules yet. Add one below, or ask a project's coordinator to.
								</EmptyState.Description>
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
				) : (
					withSchedules.map((one) => (
						<ProjectSchedules
							key={one.project.space}
							name={one.name}
							open={(thread) => open(one.project.space, thread)}
							project={one.project}
							removed={removed}
						/>
					))
				)}
			</div>

			{upcoming.length > 0 ? (
				<>
					<h2 className={styles.heading}>Upcoming</h2>
					<div data-rocket-upcoming={upcoming.length}>
						{upcoming.map((run) => (
							<div className={styles.row} key={`${run.one.id}:${run.at}`}>
								<div className={styles.rowMain}>
									<span className={styles.rowTitle}>{dateText(run.at)}</span>
									<span className={styles.rowMeta}>{run.one.title}</span>
									<span className={styles.age}>{inWords(run.one)}</span>
								</div>
							</div>
						))}
					</div>
				</>
			) : null}

			<h2 className={styles.heading}>New schedule</h2>
			{every.some((one) => one.project.edit !== undefined) ? (
				adding ? (
					<NewSchedule close={() => setAdding(false)} held={every} />
				) : (
					<button
						className={styles.quiet}
						data-rocket-schedule-add=""
						onClick={() => setAdding(true)}
						type="button"
					>
						Add a schedule
					</button>
				)
			) : projects === undefined ? null : (
				<p className={styles.none}>
					{projects.length === 0
						? "Make a project first: a schedule belongs to one."
						: "Only a project's editors add schedules here; its coordinator can be asked."}
				</p>
			)}
		</SettingsPage>
	);
}
