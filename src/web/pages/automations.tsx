// Automations settings page: list, pause/resume, edit, run now, delete, upcoming schedule, and create/edit form.

import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import type { Automation, AutomationInput, Every } from "../../contract.ts";
import { MODEL_KEY, preferredModel, storedModel } from "../../domain/model-choice.ts";
import { inWords, upcomingOf } from "../../domain/schedule.ts";
import { ago, nameOf, titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { RepoPicker } from "../components/repo-picker.tsx";
import { useAdmin } from "../hooks/use-admin.ts";
import { useWorkspaceId } from "../hooks/use-tasks.ts";
import type { Go } from "../route.ts";
import { SettingsPage } from "./settings-page.tsx";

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

export function AutomationsPage(props: {
	readonly place: WorkspaceId;
	readonly repositories: readonly string[];
	readonly go: Go;
}) {
	const workspace = useWorkspaceId(props.place);
	// Session defaults are held by the place's real id (Global's by Pi's id, never its `""` alias).
	return workspace === undefined ? null : <AutomationsAt {...props} workspace={workspace} />;
}

function AutomationsAt({
	place,
	workspace,
	repositories,
	go,
}: {
	readonly place: WorkspaceId;
	readonly workspace: WorkspaceId;
	readonly repositories: readonly string[];
	readonly go: Go;
}) {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [goal, setGoal] = useState("");
	const [typed, setTyped] = useState<string | null>(null);
	const [every, setEvery] = useState<Every>("day");
	const [hours, setHours] = useState(6);
	const [at, setAt] = useState("09:00");
	// Untouched (`undefined`), the model shown is the default (`preferredModel`, else the first offered); a pick here, or
	// "No model", replaces it. Editing an automation starts from its saved model.
	const [picked, setPicked] = useState<ModelChoice | null | undefined>(undefined);
	// The model picked here last time, remembered on this device. Kept in state too, so a form reset to its untouched
	// default (`picked` `undefined`) starts from the pick just made, not only the one read at mount.
	const [last, setLast] = useState<ModelChoice | null>(() => storedModel(localStorage.getItem(MODEL_KEY)));
	const choose = (choice: ModelChoice | null) => {
		setPicked(choice);
		if (choice !== null) {
			setLast(choice);
			localStorage.setItem(MODEL_KEY, JSON.stringify(choice));
		}
	};
	const offered = useSessionModels(workspace, "new");
	const models = offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : [];
	const nearest = useNearestDefaults(workspace);
	const defaultModel = nearest.kind === "ready" ? (nearest.defaults?.model ?? null) : null;
	// What the picker shows and an automation saves: the default model, else the one picked last time, else the first
	// offered.
	const model = picked === undefined ? (preferredModel(models, defaultModel, last) ?? firstOffered(models)) : picked;
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const repository = typed ?? repositories[0] ?? "";

	if (admin.data === undefined || admin.plain === undefined) {
		return <SettingsPage lede={admin.wait ?? ""} title="Automations" />;
	}
	const plain = admin.plain;
	const own = admin.data.automations.filter((one) => one.workspace === place);
	const failed = new Map(admin.data.failures.map((one) => [one.id, one]));
	const upcoming = upcomingOf(own, 5);

	const save = (input: AutomationInput) => action.run((ctx) => plain.saveAutomation(input, ctx));

	const resetForm = () => {
		setEditingId(null);
		setGoal("");
		setTyped(null);
		setEvery("day");
		setHours(6);
		setAt("09:00");
		setPicked(undefined);
	};

	const startEdit = (one: Automation) => {
		setEditingId(one.id);
		setGoal(one.goal);
		setTyped(one.repository);
		setEvery(one.every);
		setHours(one.hours);
		setAt(one.at);
		setPicked(one.model);
	};

	const submit = async () => {
		const editing = editingId === null ? undefined : own.find((one) => one.id === editingId);
		const saved = await save({
			...(editing !== undefined ? { id: editing.id } : {}),
			workspace: place,
			goal: goal.trim(),
			repository: repository.trim(),
			...(model !== null ? { model } : {}),
			every,
			hours,
			at,
			zone: editing?.zone ?? zone,
			enabled: editing?.enabled ?? true,
		});
		if (saved.kind === "done") resetForm();
	};

	const toggleEnabled = (one: Automation) =>
		void save({
			id: one.id,
			workspace: one.workspace,
			goal: one.goal,
			repository: one.repository,
			every: one.every,
			hours: one.hours,
			at: one.at,
			zone: one.zone,
			enabled: !one.enabled,
		});

	return (
		<SettingsPage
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
									onClick={() => toggleEnabled(one)}
									role="switch"
									type="button"
								/>
							</header>
							<p className={styles.routineMeta}>
								{nameOf(one.repository)} · {inWords(one)}
							</p>
							<p className={styles.routineNext}>
								{one.enabled ? `Next run ${dateText(one.nextAt)} (${untilText(one.nextAt)})` : "Paused"}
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
										const ran = await action.run((ctx) => plain.runAutomation({ id: one.id }, ctx));
										if (ran.kind === "done") go({ view: "home", task: ran.value.task });
									}}
									type="button"
								>
									Run now
								</button>
								<button
									className={styles.quiet}
									data-rocket-automation-edit={one.id}
									disabled={action.pending}
									onClick={() => startEdit(one)}
									type="button"
								>
									Edit
								</button>
								<button
									className={`${styles.quiet} ${styles.danger}`}
									disabled={action.pending}
									onClick={async () => {
										const removed = await action.run((ctx) => plain.removeAutomation({ id: one.id }, ctx));
										if (removed.kind === "done" && editingId === one.id) resetForm();
									}}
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
									<span className={styles.rowTitle}>{dateText(run.at)}</span>
									<span className={styles.rowMeta}>{titleOf(run.one.goal)}</span>
									<span className={styles.age}>{inWords(run.one)}</span>
								</div>
							</div>
						))}
					</div>
				</>
			) : null}

			<h2 className={styles.heading}>{editingId === null ? "New automation" : "Edit automation"}</h2>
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
							models={models}
							onChange={choose}
							onNone={() => setPicked(null)}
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
							known={repositories}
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
					{editingId !== null ? (
						<button className={styles.quiet} disabled={action.pending} onClick={resetForm} type="button">
							Cancel
						</button>
					) : null}
					<button
						className={styles.primary}
						data-rocket-automation-add=""
						disabled={action.pending || goal.trim() === "" || repository.trim() === ""}
						onClick={() => void submit()}
						type="button"
					>
						{editingId === null ? "Add" : "Save"}
					</button>
				</div>
				<ErrorLine text={action.error} />
			</div>
		</SettingsPage>
	);
}
