// What the project's sessions are given, beside its chat: its instructions, what it remembers, its repositories, and the
// reports its research threads wrote.

import { Button } from "@earendil-works/elanor-react";
import { AddIcon, CloseSmallIcon, ConfirmPopover, EditIcon, ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useRef, useState } from "react";
import { threadLine } from "../../domain/project.ts";
import { ago, repositoryOf } from "../../domain/readable.ts";
import { inWords } from "../../domain/schedule.ts";
import { INSTRUCTIONS_MAX, REPOSITORIES_MAX, SCHEDULES_MAX } from "../../project-contract.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { LoadingStatus } from "../components/loading-status.tsx";
import { RepoPicker } from "../components/repo-picker.tsx";
import css from "./project-context.module.css";
import { Memory, type MemoryAsked } from "./project-memory.tsx";
import { Triggers } from "./project-triggers.tsx";
import { type Project, type Thread, useActionOn } from "./use-projects.ts";

/** The count of what is written shows from here on. */
const COUNT_FROM = INSTRUCTIONS_MAX - 2_000;

function Instructions({ project }: { readonly project: Project }) {
	const action = useActionOn(project.held);
	const { edit, instructions } = project;
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const length = draft?.trim().length ?? 0;
	const save = async () => {
		if (edit === undefined || draft === undefined || length > INSTRUCTIONS_MAX) return;
		if (draft.trim() !== instructions) {
			const saved = await action.run((ctx) => edit.configure({ instructions: draft }, ctx));
			if (saved.kind !== "done") return;
		}
		setDraft(undefined);
	};
	return (
		<section className={css.part} data-rocket-context="instructions">
			<header>
				<h3>Instructions</h3>
				{edit !== undefined && draft === undefined && instructions !== "" ? (
					<button
						aria-label="Edit the instructions"
						className={styles.navIcon}
						data-rocket-instructions-edit=""
						onClick={() => setDraft(instructions)}
						title="Edit"
						type="button"
					>
						<EditIcon />
					</button>
				) : null}
			</header>
			{draft !== undefined ? (
				<>
					<GrowingTextarea
						aria-label="Instructions"
						autoFocus
						className={css.write}
						data-rocket-instructions-text=""
						onChange={(event) => setDraft(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.nativeEvent.isComposing) return;
							// Escape leaves only what is unchanged: it never throws words away.
							if (event.key === "Escape" && draft.trim() === instructions) setDraft(undefined);
							else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
							else return;
							event.preventDefault();
						}}
						placeholder="How to run and test it, conventions to keep, what to leave alone."
						rows={6}
						value={draft}
					/>
					<div className={css.actions}>
						{length >= COUNT_FROM ? (
							<span
								className={length > INSTRUCTIONS_MAX ? css.over : css.count}
								data-rocket-instructions-count={length}
							>
								{length.toLocaleString("en")} of {INSTRUCTIONS_MAX.toLocaleString("en")}
							</span>
						) : null}
						<Button className={styles.quiet} hierarchy="tertiary" onClick={() => setDraft(undefined)}>
							Cancel
						</Button>
						<Button
							className={styles.primary}
							data-rocket-instructions-save=""
							disabled={length > INSTRUCTIONS_MAX}
							hierarchy="primary"
							onClick={() => void save()}
							pending={action.pending}
						>
							Save
						</Button>
					</div>
				</>
			) : instructions !== "" ? (
				<p className={css.text} data-rocket-instructions="" data-selectable="">
					{instructions}
				</p>
			) : (
				<>
					<p className={css.hint}>Given to the coordinator and to every thread, on top of what you ask.</p>
					{edit !== undefined ? (
						<button
							className={css.add}
							data-rocket-instructions-edit=""
							onClick={() => setDraft("")}
							type="button"
						>
							<AddIcon />
							Add instructions
						</button>
					) : null}
				</>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

function Repositories({ project }: { readonly project: Project }) {
	const action = useActionOn(project.held);
	const { edit, repositories } = project;
	const [adding, setAdding] = useState<string | undefined>(undefined);
	const [wrong, setWrong] = useState("");
	const heading = useRef<HTMLHeadingElement>(null);
	const focusAfter = useFocusAfterRemoval(repositories.join("\n"));
	const set = (next: readonly string[]) =>
		edit === undefined ? undefined : action.run((ctx) => edit.configure({ repositories: next as string[] }, ctx));
	const remove = async (repository: string) => {
		const next = repositories[repositories.indexOf(repository) + 1];
		const done = await set(repositories.filter((one) => one !== repository));
		if (done?.kind !== "done") return;
		focusAfter(`[data-rocket-project-repository="${repository}"]`, () =>
			next === undefined
				? heading.current
				: document.querySelector<HTMLElement>(`[data-rocket-project-repository="${next}"] a`),
		);
	};
	const add = async (given: string) => {
		const repository = repositoryOf(given);
		if (repository === undefined) return setWrong("Write it as owner/name.");
		if (repositories.some((one) => one.toLowerCase() === repository.toLowerCase()))
			return setWrong(`${repository} is here already.`);
		setWrong("");
		if ((await set([...repositories, repository]))?.kind === "done") setAdding(undefined);
	};
	const stop = () => {
		setAdding(undefined);
		setWrong("");
	};
	return (
		<section className={css.part} data-rocket-context="repositories">
			<header>
				<h3 ref={heading} tabIndex={-1}>
					Repositories
				</h3>
			</header>
			{repositories.length === 0 ? (
				<p className={css.hint}>None. Threads here work without a repository unless you name one.</p>
			) : (
				<ul className={css.rows}>
					{repositories.map((repository, at) => (
						<li data-rocket-project-repository={repository} key={repository}>
							<Avatar repository={repository} />
							<a
								href={`https://github.com/${repository}`}
								rel="noreferrer"
								target="_blank"
								title="Open on GitHub"
							>
								{repository}
							</a>
							{at === 0 ? (
								<span className={css.primary}>Primary</span>
							) : edit !== undefined ? (
								<Button
									className={css.act}
									data-rocket-repository-primary={repository}
									hierarchy="secondary"
									onClick={() => void set([repository, ...repositories.filter((one) => one !== repository)])}
									pending={action.pending}
									title="New threads work here unless they name another"
								>
									Make primary
								</Button>
							) : null}
							{edit !== undefined ? (
								<button
									aria-label={`Remove ${repository}`}
									className={`${css.act} ${css.remove}`}
									data-rocket-repository-remove={repository}
									disabled={action.pending}
									onClick={() => void remove(repository)}
									title="Remove from the project"
									type="button"
								>
									<CloseSmallIcon />
								</button>
							) : null}
						</li>
					))}
				</ul>
			)}
			{edit === undefined || repositories.length >= REPOSITORIES_MAX ? null : adding === undefined ? (
				<button className={css.add} data-rocket-repository-add="" onClick={() => setAdding("")} type="button">
					<AddIcon />
					Add a repository
				</button>
			) : (
				// biome-ignore lint/a11y/noStaticElementInteractions: no control of its own; Escape in its field closes it
				<div
					className={css.picking}
					onKeyDown={(event: KeyboardEvent) => {
						if (event.key === "Escape" && !event.defaultPrevented) stop();
					}}
				>
					<RepoPicker
						className={css.field}
						known={[]}
						name="repository-pick"
						onChange={(value) => {
							setAdding(value);
							setWrong("");
						}}
						onEnter={(event) => {
							event.preventDefault();
							void add(adding);
						}}
						onPick={(repository) => void add(repository)}
						placeholder="owner/name"
						value={adding}
					/>
					<Button
						className={styles.quiet}
						data-rocket-repository-save=""
						disabled={adding.trim() === ""}
						hierarchy="secondary"
						onClick={() => void add(adding)}
						pending={action.pending}
					>
						Add
					</Button>
					<button aria-label="Don't add one" className={styles.navIcon} onClick={stop} type="button">
						<CloseSmallIcon />
					</button>
				</div>
			)}
			<ErrorLine text={wrong === "" ? undefined : wrong} />
			<ErrorLine text={action.error} />
		</section>
	);
}

function Reports({
	threads,
	open,
}: {
	readonly threads: readonly Thread[] | undefined;
	readonly open: (thread: string) => void;
}) {
	const reports = threads?.filter((one) => one.type === "research" && one.report !== "" && one.status !== "working");
	return (
		<section className={css.part} data-rocket-context="reports">
			<header>
				<h3>Reports</h3>
			</header>
			{reports === undefined ? (
				<LoadingStatus className={css.hint} label="Reading the reports…" />
			) : reports.length === 0 ? (
				<p className={css.hint}>What research threads find out is kept here.</p>
			) : (
				<div className={css.reports}>
					{reports.map((thread) => (
						<button
							data-rocket-report-open={thread.id}
							key={thread.id}
							onClick={() => open(thread.id)}
							type="button"
						>
							<span className={css.reportTop}>
								<span>{thread.title}</span>
								<span className={styles.age}>{ago(thread.updatedAt)}</span>
							</span>
							<small>{threadLine(thread)}</small>
						</button>
					))}
				</div>
			)}
		</section>
	);
}

function Schedules({ project, open }: { readonly project: Project; readonly open: (thread: string) => void }) {
	const action = useActionOn(project.held);
	const { edit, schedules } = project;
	const heading = useRef<HTMLHeadingElement>(null);
	const focusAfter = useFocusAfterRemoval(schedules.map((one) => one.id).join("|"));
	const [adding, setAdding] = useState(false);
	const [title, setTitle] = useState("");
	const [brief, setBrief] = useState("");
	const [every, setEvery] = useState<"hours" | "day" | "weekday">("day");
	const [hours, setHours] = useState(24);
	const [at, setAt] = useState("09:00");
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

	const reset = () => {
		setAdding(false);
		setTitle("");
		setBrief("");
	};

	const save = async () => {
		if (edit === undefined || title.trim() === "" || brief.trim() === "") return;
		const done = await action.run((ctx) =>
			edit.putSchedule(
				{
					title: title.trim(),
					brief: brief.trim(),
					every,
					hours,
					at,
					zone,
				},
				ctx,
			),
		);
		if (done.kind === "done") reset();
	};

	return (
		<section className={css.part} data-rocket-context="schedules">
			<header>
				<h3 ref={heading} tabIndex={-1}>
					Schedules
				</h3>
			</header>
			{schedules.length === 0 ? (
				<p className={css.hint}>Recurring threads for this project. Ask the coordinator, or add one here.</p>
			) : (
				<ul className={css.rows}>
					{schedules.map((one) => (
						<li data-rocket-project-schedule={one.id} key={one.id}>
							<div style={{ flex: 1, minWidth: 0 }}>
								<div>{one.title}</div>
								<small className={css.hint}>
									{inWords(one)}
									{one.enabled ? "" : " · Paused"}
									{one.runs > 0 ? ` · ${one.runs} run${one.runs === 1 ? "" : "s"}` : ""}
								</small>
							</div>
							{one.lastThread !== "" ? (
								<button
									className={css.act}
									onClick={() => open(one.lastThread)}
									title="Open latest thread"
									type="button"
								>
									Last
								</button>
							) : null}
							{edit !== undefined ? (
								<>
									<Button
										className={css.act}
										data-rocket-schedule-run={one.id}
										hierarchy="secondary"
										onClick={() =>
											void action.run(async (ctx) => {
												const res = await edit.runSchedule({ id: one.id }, ctx);
												open(res.thread);
											})
										}
										pending={action.pending}
									>
										Run
									</Button>
									<Button
										className={css.act}
										data-rocket-schedule-toggle={one.id}
										hierarchy="secondary"
										onClick={() =>
											void action.run((ctx) =>
												edit.putSchedule(
													{
														id: one.id,
														title: one.title,
														brief: one.brief,
														type: one.type,
														every: one.every,
														hours: one.hours,
														at: one.at,
														zone: one.zone,
														enabled: !one.enabled,
													},
													ctx,
												),
											)
										}
										pending={action.pending}
									>
										{one.enabled ? "Pause" : "Resume"}
									</Button>
									<ConfirmPopover
										act="Delete"
										data={{ "data-rocket-project-schedule-remove-ask": one.id }}
										onConfirm={async (ctx) => {
											const next = schedules[schedules.indexOf(one) + 1];
											await edit.dropSchedule({ id: one.id }, ctx);
											if (ctx.abortSignal?.aborted) return;
											focusAfter(`[data-rocket-project-schedule="${one.id}"]`, () =>
												next === undefined
													? heading.current
													: document.querySelector<HTMLElement>(
															`[data-rocket-project-schedule="${next.id}"] button`,
														),
											);
										}}
										text="It stops running and its place in this project's schedules is removed."
										title="Delete schedule?"
										trigger={
											<button
												aria-label={`Delete ${one.title}`}
												className={`${css.act} ${css.remove}`}
												data-rocket-schedule-remove={one.id}
												title="Delete schedule"
												type="button"
											>
												<CloseSmallIcon />
											</button>
										}
									/>
								</>
							) : null}
						</li>
					))}
				</ul>
			)}
			{edit === undefined || schedules.length >= SCHEDULES_MAX ? null : !adding ? (
				<button className={css.add} data-rocket-schedule-add="" onClick={() => setAdding(true)} type="button">
					<AddIcon />
					Add a schedule
				</button>
			) : (
				<div className={css.part} style={{ gap: "8px", padding: "8px 0 0" }}>
					<input
						aria-label="Schedule title"
						className={css.field}
						data-rocket-schedule-title=""
						onChange={(event) => setTitle(event.currentTarget.value)}
						placeholder="Title (e.g. Daily triage)"
						value={title}
					/>
					<GrowingTextarea
						aria-label="Schedule brief"
						className={css.write}
						data-rocket-schedule-brief=""
						onChange={(event) => setBrief(event.currentTarget.value)}
						placeholder="What the scheduled thread should do…"
						rows={3}
						value={brief}
					/>
					<div className={css.actions} style={{ justifyContent: "flex-start" }}>
						<select
							aria-label="Cadence"
							className={css.field}
							onChange={(event) => setEvery(event.currentTarget.value as "hours" | "day" | "weekday")}
							value={every}
						>
							<option value="day">Every day</option>
							<option value="weekday">Weekdays</option>
							<option value="hours">Every N hours</option>
						</select>
						{every === "hours" ? (
							<input
								aria-label="Hours"
								className={css.field}
								max={168}
								min={1}
								onChange={(event) => setHours(Math.max(1, Number(event.currentTarget.value) || 1))}
								style={{ width: "70px" }}
								type="number"
								value={hours}
							/>
						) : (
							<input
								aria-label="Time"
								className={css.field}
								onChange={(event) => setAt(event.currentTarget.value)}
								style={{ width: "90px" }}
								type="time"
								value={at}
							/>
						)}
					</div>
					<div className={css.actions}>
						<Button className={styles.quiet} hierarchy="tertiary" onClick={reset}>
							Cancel
						</Button>
						<Button
							className={styles.primary}
							data-rocket-schedule-save=""
							disabled={title.trim() === "" || brief.trim() === ""}
							hierarchy="primary"
							onClick={() => void save()}
							pending={action.pending}
						>
							Save
						</Button>
					</div>
				</div>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

export function ProjectContext({
	project,
	threads,
	open,
	memory,
}: {
	readonly project: Project;
	readonly threads: readonly Thread[] | undefined;
	readonly open: (thread: string) => void;
	/** Its memory was asked for: it is scrolled to. */
	readonly memory: MemoryAsked | undefined;
}) {
	return (
		<div className={css.context} data-rocket-project-context="">
			<Instructions project={project} />
			<Memory asked={memory} openThread={open} project={project} threads={threads} />
			<Repositories project={project} />
			<Schedules open={open} project={project} />
			<Triggers open={open} project={project} />
			<Reports open={open} threads={threads} />
		</div>
	);
}
