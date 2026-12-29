// A project's GitHub triggers (Context tab): list, add/edit form with safe template preview, recent run activity.
// Installed repositories come from RocketAdmin's cached GitHub App installations; triggers themselves live on the project.

import { Button } from "@earendil-works/elanor-react";
import { AddIcon, CloseSmallIcon, ConfirmPopover, EditIcon, ErrorLine, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useRef, useState } from "react";
import { RocketAdmin } from "../../contract.ts";
import { ago } from "../../domain/readable.ts";
import {
	defaultTitle,
	renderTriggerBrief,
	renderTriggerTitle,
	sampleWebhook,
	TRIGGER_EVENT_ACTIONS,
	TRIGGER_EVENTS,
	TRIGGER_PLACEHOLDERS,
	type TriggerEvent,
	triggerMatchesFacts,
	webhookFacts,
} from "../../domain/triggers.ts";
import {
	TRIGGERS_MAX,
	type Trigger,
	type TriggerInput,
	type TriggerRun,
	type TriggerWorkflow,
} from "../../project-contract.ts";
import styles from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import css from "./project-context.module.css";
import { type Project, useActionOn } from "./use-projects.ts";

type DoChoice = "start-work" | "start-research" | "tell-coordinator";

type Draft = {
	name: string;
	repository: string;
	event: TriggerEvent;
	action: string;
	labels: string;
	author: string;
	branch: string;
	doChoice: DoChoice;
	workflow: TriggerWorkflow;
	title: string;
	brief: string;
	enabled: boolean;
	ignoreBots: boolean;
};

const EMPTY: Draft = {
	name: "",
	repository: "",
	event: "issues",
	action: "",
	labels: "",
	author: "",
	branch: "",
	doChoice: "start-work",
	workflow: "",
	title: "",
	brief: "",
	enabled: true,
	ignoreBots: true,
};

const EVENT_LABELS: Readonly<Record<TriggerEvent, string>> = {
	issues: "Issue (issues)",
	issue_comment: "Issue or PR comment (issue_comment)",
	pull_request: "Pull request (pull_request)",
	pull_request_review: "PR review (pull_request_review)",
};

const WORKFLOW_LABELS: Readonly<Record<TriggerWorkflow, string>> = {
	"": "Project default",
	direct: "Direct",
	"pull-request": "Pull request",
	reviewed: "Reviewed",
	yolo: "YOLO",
};

function choiceOf(one: Pick<Trigger, "do" | "type">): DoChoice {
	if (one.do === "tell-coordinator") return "tell-coordinator";
	return one.type === "research" ? "start-research" : "start-work";
}

function draftOf(one: Trigger): Draft {
	return {
		name: one.name,
		repository: one.repository,
		event: one.event,
		action: one.action,
		labels: one.labels.join(", "),
		author: one.author,
		branch: one.branch,
		doChoice: choiceOf(one),
		workflow: one.workflow,
		title: one.title,
		brief: one.brief,
		enabled: one.enabled,
		ignoreBots: one.ignoreBots,
	};
}

function labelsOf(text: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const part of text.split(",")) {
		const label = part.trim();
		if (label === "") continue;
		const key = label.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(label);
	}
	return out;
}

function inputOf(draft: Draft, id?: string): TriggerInput {
	const doValue = draft.doChoice === "tell-coordinator" ? "tell-coordinator" : "start-thread";
	const type = draft.doChoice === "start-research" ? "research" : "work";
	return {
		...(id === undefined ? {} : { id }),
		name: draft.name.trim(),
		enabled: draft.enabled,
		repository: draft.repository.trim(),
		event: draft.event,
		action: draft.action.trim(),
		labels: labelsOf(draft.labels),
		author: draft.author.trim(),
		branch: draft.branch.trim(),
		do: doValue,
		type,
		workflow: draft.doChoice === "tell-coordinator" ? "" : draft.workflow,
		title: draft.title.trim(),
		brief: draft.brief.trim(),
		ignoreBots: draft.ignoreBots,
	};
}

const toggleInput = (one: Trigger, enabled: boolean): TriggerInput => ({
	id: one.id,
	name: one.name,
	enabled,
	repository: one.repository,
	event: one.event,
	action: one.action,
	labels: [...one.labels],
	author: one.author,
	branch: one.branch,
	do: one.do,
	type: one.type,
	workflow: one.workflow,
	title: one.title,
	brief: one.brief,
	ignoreBots: one.ignoreBots,
});

function actionText(one: Trigger): string {
	if (one.do === "tell-coordinator") return "tell coordinator";
	return `${one.type === "research" ? "research" : "work"} thread${one.workflow === "" ? "" : ` (${WORKFLOW_LABELS[one.workflow].toLowerCase()})`}`;
}

function outcomeText(run: TriggerRun): string {
	if (run.outcome === "started") return "Started a thread";
	if (run.outcome === "told") return "Told the coordinator";
	if (run.outcome === "skipped") return `Skipped${run.reason === "" ? "" : `: ${run.reason}`}`;
	return `Failed${run.reason === "" ? "" : `: ${run.reason}`}`;
}

function when(at: number): string {
	const span = ago(at);
	return span === "now" ? "just now" : `${span} ago`;
}

type Preview = {
	readonly matched: boolean;
	readonly title: string;
	readonly body: string;
	readonly coordinator: boolean;
};

export function Triggers({ project, open }: { readonly project: Project; readonly open: (thread: string) => void }) {
	const action = useActionOn(project.held);
	const adminHold = useHeld(RocketAdmin, {}, ["github"] as const);
	const github = adminHold.kind === "ready" ? adminHold.held.data.github : undefined;
	const { edit, triggers, triggerRuns } = project;
	const heading = useRef<HTMLHeadingElement>(null);
	const focusAfter = useFocusAfterRemoval(triggers.map((one) => one.id).join("|"));
	const [editingId, setEditingId] = useState<string | null | "new">(null);
	const [draft, setDraft] = useState<Draft>(EMPTY);
	const [preview, setPreview] = useState<Preview>();
	const [wrong, setWrong] = useState("");

	const installed = useMemo(() => {
		const out: string[] = [];
		const seen = new Set<string>();
		for (const installation of github?.installations ?? []) {
			for (const repository of installation.repositories) {
				const key = repository.name.toLowerCase();
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(repository.name);
			}
		}
		return out.sort((a, b) => a.localeCompare(b));
	}, [github?.installations]);
	const appKnown = github !== undefined;
	const app = github?.app ?? null;

	const reset = () => {
		setEditingId(null);
		setDraft(EMPTY);
		setPreview(undefined);
		setWrong("");
	};

	const openNew = () => {
		setDraft({ ...EMPTY, repository: installed[0] ?? "" });
		setEditingId("new");
		setPreview(undefined);
		setWrong("");
	};

	const openEdit = (one: Trigger) => {
		setDraft(draftOf(one));
		setEditingId(one.id);
		setPreview(undefined);
		setWrong("");
	};

	const parsedLabels = labelsOf(draft.labels);
	const problem =
		draft.name.trim() === ""
			? "Give the trigger a name."
			: draft.brief.trim() === ""
				? draft.doChoice === "tell-coordinator"
					? "Give the coordinator message a template."
					: "Give the trigger a brief template."
				: parsedLabels.length > 10
					? "A trigger matches at most 10 labels."
					: parsedLabels.some((one) => one.length > 50)
						? "A label is at most 50 characters."
						: "";

	const save = async () => {
		if (edit === undefined || editingId === null || problem !== "") {
			setWrong(problem);
			return;
		}
		setWrong("");
		const input = inputOf(draft, editingId === "new" ? undefined : editingId);
		const done = await action.run((ctx) => edit.putTrigger(input, ctx));
		if (done.kind === "done") reset();
	};

	const doPreview = () => {
		const sampleRepo = draft.repository.trim() || installed[0] || "octo/sample";
		const sample = sampleWebhook(draft.event, sampleRepo);
		const facts = webhookFacts(sample.event, sample.payload, sample.delivery);
		const doAction = draft.doChoice === "tell-coordinator" ? "tell-coordinator" : "start-thread";
		const matched = triggerMatchesFacts(
			{
				enabled: true,
				repository: draft.repository.trim(),
				event: draft.event,
				action: draft.action,
				labels: parsedLabels,
				author: draft.author.trim(),
				branch: draft.branch.trim(),
				ignoreBots: draft.ignoreBots,
			},
			facts,
			{ installedRepositories: [sampleRepo], appSlug: "rocket-app" },
		);
		setPreview({
			matched,
			title: renderTriggerTitle(draft.title, facts),
			body: renderTriggerBrief(draft.brief, facts, doAction) || "(the template renders empty for this sample)",
			coordinator: draft.doChoice === "tell-coordinator",
		});
	};

	const actionOptions = TRIGGER_EVENT_ACTIONS[draft.event];
	const repositoryOptions =
		draft.repository !== "" && !installed.some((one) => one.toLowerCase() === draft.repository.toLowerCase())
			? [...installed, draft.repository]
			: installed;
	const titlePlaceholder = defaultTitle(webhookFacts(draft.event, sampleWebhook(draft.event).payload));

	return (
		<section className={css.part} data-rocket-context="triggers">
			<header>
				<h3 ref={heading} tabIndex={-1}>
					GitHub triggers
				</h3>
			</header>
			{appKnown && app === null ? (
				<p className={css.hint} data-rocket-triggers-no-app="">
					No GitHub App is connected.{" "}
					<a data-rocket-triggers-settings-link="" href="/-/github?app=rocket.app">
						Connect one in Settings → GitHub
					</a>{" "}
					to receive signed webhooks.
				</p>
			) : null}
			{triggers.length === 0 ? (
				<p className={css.hint} data-rocket-triggers-empty="">
					{app === null && appKnown
						? "Connect a GitHub App first, then add triggers for its installed repositories."
						: "No triggers yet. Add one to start a thread or tell the coordinator on matching GitHub events."}
				</p>
			) : (
				<ul className={css.triggerList}>
					{triggers.map((one) => {
						const last = triggerRuns.find((run) => run.trigger === one.id);
						return (
							<li
								data-rocket-project-trigger={one.id}
								data-rocket-trigger-on={one.enabled ? "on" : "off"}
								key={one.id}
							>
								<div className={css.triggerHead}>
									<div className={css.triggerBody}>
										<div className={css.triggerName} data-rocket-trigger-label={one.id}>
											{one.name}
											{one.enabled ? "" : " · Paused"}
										</div>
										<small className={css.triggerMeta} data-rocket-trigger-repo={one.id}>
											{one.repository === "" ? "Any installed repository" : one.repository}
										</small>
										<small className={css.triggerMeta} data-rocket-trigger-match={one.id}>
											{one.event}
											{one.action === "" ? "" : `.${one.action}`} · {actionText(one)}
											{one.labels.length > 0 ? ` · labels: ${one.labels.join(", ")}` : ""}
											{one.author === "" ? "" : ` · author: ${one.author}`}
											{one.branch === "" ? "" : ` · branch: ${one.branch}`}
										</small>
										{last !== undefined ? (
											<small className={css.triggerMeta} data-rocket-trigger-last={one.id}>
												Last: {outcomeText(last)} · {when(last.at)}
											</small>
										) : (
											<small className={css.triggerMeta} data-rocket-trigger-last={one.id}>
												Not run yet
											</small>
										)}
									</div>
									{edit !== undefined ? (
										<button
											aria-checked={one.enabled}
											aria-label={`${one.name} enabled`}
											className={styles.switch}
											data-rocket-trigger-toggle={one.id}
											disabled={action.pending}
											onClick={() =>
												void action.run((ctx) => edit.putTrigger(toggleInput(one, !one.enabled), ctx))
											}
											role="switch"
											type="button"
										/>
									) : null}
									{edit !== undefined ? (
										<button
											aria-label={`Edit ${one.name}`}
											className={styles.navIcon}
											data-rocket-trigger-edit={one.id}
											disabled={action.pending}
											onClick={() => openEdit(one)}
											title="Edit trigger"
											type="button"
										>
											<EditIcon />
										</button>
									) : null}
									{edit !== undefined ? (
										<ConfirmPopover
											act="Delete"
											data={{ "data-rocket-trigger-remove-ask": one.id }}
											onConfirm={async (ctx) => {
												const next = triggers[triggers.indexOf(one) + 1];
												await edit.dropTrigger({ id: one.id }, ctx);
												if (ctx.abortSignal?.aborted) return;
												focusAfter(`[data-rocket-project-trigger="${one.id}"]`, () =>
													next === undefined
														? heading.current
														: document.querySelector<HTMLElement>(
																`[data-rocket-project-trigger="${next.id}"] button`,
															),
												);
											}}
											text="It stops matching webhooks right away. Threads it started and its activity stay."
											title="Delete trigger?"
											trigger={
												<button
													aria-label={`Delete ${one.name}`}
													className={`${css.triggerRemove} ${css.remove}`}
													data-rocket-trigger-remove={one.id}
													title="Delete trigger"
													type="button"
												>
													<CloseSmallIcon />
												</button>
											}
										/>
									) : null}
								</div>
							</li>
						);
					})}
				</ul>
			)}
			{edit === undefined ? null : editingId !== null ? (
				<div className={css.triggerForm} data-rocket-trigger-form={editingId}>
					<input
						aria-label="Trigger name"
						className={css.field}
						data-rocket-trigger-name=""
						maxLength={120}
						onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
						placeholder="Trigger name (e.g. Triage new issues)"
						value={draft.name}
					/>
					<div className={css.triggerGrid}>
						<label className={css.triggerField}>
							<span>Repository</span>
							<select
								aria-label="Trigger repository"
								className={css.field}
								data-rocket-trigger-repository=""
								onChange={(event) => setDraft({ ...draft, repository: event.currentTarget.value })}
								value={draft.repository}
							>
								<option value="">Any installed repository</option>
								{repositoryOptions.map((repository) => (
									<option key={repository} value={repository}>
										{repository}
									</option>
								))}
							</select>
						</label>
						<label className={css.triggerField}>
							<span>Event</span>
							<select
								aria-label="Trigger event"
								className={css.field}
								data-rocket-trigger-event=""
								onChange={(event) =>
									setDraft({ ...draft, event: event.currentTarget.value as TriggerEvent, action: "" })
								}
								value={draft.event}
							>
								{TRIGGER_EVENTS.map((event) => (
									<option key={event} value={event}>
										{EVENT_LABELS[event]}
									</option>
								))}
							</select>
						</label>
						<label className={css.triggerField}>
							<span>Action filter</span>
							<select
								aria-label="Trigger action filter"
								className={css.field}
								data-rocket-trigger-action=""
								onChange={(event) => setDraft({ ...draft, action: event.currentTarget.value })}
								value={draft.action}
							>
								<option value="">Any action</option>
								{actionOptions.map((one) => (
									<option key={one} value={one}>
										{one}
									</option>
								))}
								{draft.action !== "" && !actionOptions.includes(draft.action) ? (
									<option value={draft.action}>{draft.action}</option>
								) : null}
							</select>
						</label>
						<label className={css.triggerField}>
							<span>Do</span>
							<select
								aria-label="What the trigger does"
								className={css.field}
								data-rocket-trigger-do=""
								onChange={(event) => {
									setDraft({ ...draft, doChoice: event.currentTarget.value as DoChoice });
									setPreview(undefined);
								}}
								value={draft.doChoice}
							>
								<option value="start-work">Start a work thread</option>
								<option value="start-research">Start a research thread</option>
								<option value="tell-coordinator">Tell the coordinator</option>
							</select>
						</label>
						{draft.doChoice === "tell-coordinator" ? null : (
							<label className={css.triggerField}>
								<span>Workflow</span>
								<select
									aria-label="Trigger workflow override"
									className={css.field}
									data-rocket-trigger-workflow=""
									onChange={(event) =>
										setDraft({ ...draft, workflow: event.currentTarget.value as TriggerWorkflow })
									}
									value={draft.workflow}
								>
									{Object.entries(WORKFLOW_LABELS).map(([value, label]) => (
										<option key={value} value={value}>
											{label}
										</option>
									))}
								</select>
							</label>
						)}
						<label className={css.triggerField}>
							<span>Labels (all must be present)</span>
							<input
								aria-label="Trigger labels"
								className={css.field}
								data-rocket-trigger-labels=""
								onChange={(event) => setDraft({ ...draft, labels: event.currentTarget.value })}
								placeholder="bug, triage"
								value={draft.labels}
							/>
						</label>
						<label className={css.triggerField}>
							<span>Author login</span>
							<input
								aria-label="Trigger author"
								className={css.field}
								data-rocket-trigger-author=""
								onChange={(event) => setDraft({ ...draft, author: event.currentTarget.value })}
								placeholder="Any author"
								value={draft.author}
							/>
						</label>
						<label className={css.triggerField}>
							<span>PR branch</span>
							<input
								aria-label="Trigger branch"
								className={css.field}
								data-rocket-trigger-branch=""
								onChange={(event) => setDraft({ ...draft, branch: event.currentTarget.value })}
								placeholder="Any branch"
								value={draft.branch}
							/>
						</label>
					</div>
					<label className={css.triggerField}>
						<span>
							Title template {draft.doChoice === "tell-coordinator" ? "(unused for coordinator)" : "(optional)"}
						</span>
						<textarea
							aria-label="Trigger title template"
							className={css.write}
							data-rocket-trigger-title=""
							maxLength={200}
							onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
							placeholder={`Empty uses the default: ${titlePlaceholder}`}
							rows={1}
							value={draft.title}
						/>
					</label>
					<label className={css.triggerField}>
						<span>{draft.doChoice === "tell-coordinator" ? "Message template" : "Brief template"}</span>
						<textarea
							aria-label={
								draft.doChoice === "tell-coordinator" ? "Trigger message template" : "Trigger brief template"
							}
							className={css.write}
							data-rocket-trigger-brief=""
							onChange={(event) => setDraft({ ...draft, brief: event.currentTarget.value })}
							placeholder={
								draft.doChoice === "tell-coordinator"
									? "Tell the coordinator what happened…"
									: "What should the thread do? Include anything it needs, since it sees only this."
							}
							rows={4}
							value={draft.brief}
						/>
					</label>
					<p className={css.hint} data-rocket-trigger-placeholders="">
						Placeholders: {TRIGGER_PLACEHOLDERS.common.map((one) => `{{${one}}}`).join(", ")} · Issues:{" "}
						{TRIGGER_PLACEHOLDERS.issues.map((one) => `{{${one}}}`).join(", ")} · PRs:{" "}
						{TRIGGER_PLACEHOLDERS.prs.map((one) => `{{${one}}}`).join(", ")} · Comments/reviews:{" "}
						{TRIGGER_PLACEHOLDERS.comments.map((one) => `{{${one}}}`).join(", ")}. Unknown placeholders render
						empty.
					</p>
					<div className={css.triggerToggles}>
						<span className={css.triggerToggle}>
							Enabled
							<button
								aria-checked={draft.enabled}
								aria-label="Trigger enabled"
								className={styles.switch}
								data-rocket-trigger-enabled=""
								onClick={() => setDraft({ ...draft, enabled: !draft.enabled })}
								role="switch"
								type="button"
							/>
						</span>
						<span className={css.triggerToggle}>
							Ignore bots
							<button
								aria-checked={draft.ignoreBots}
								aria-label="Ignore bot senders"
								className={styles.switch}
								data-rocket-trigger-ignore-bots=""
								onClick={() => setDraft({ ...draft, ignoreBots: !draft.ignoreBots })}
								role="switch"
								type="button"
							/>
						</span>
					</div>
					<div className={css.actions}>
						<Button
							className={styles.quiet}
							data-rocket-trigger-preview=""
							hierarchy="tertiary"
							onClick={doPreview}
						>
							Preview with sample event
						</Button>
						<Button className={styles.quiet} data-rocket-trigger-cancel="" hierarchy="tertiary" onClick={reset}>
							Cancel
						</Button>
						<Button
							className={styles.primary}
							data-rocket-trigger-save=""
							disabled={problem !== ""}
							hierarchy="primary"
							onClick={() => void save()}
							pending={action.pending}
						>
							{editingId === "new" ? "Add trigger" : "Save trigger"}
						</Button>
					</div>
					{preview !== undefined ? (
						<div
							className={css.triggerPreview}
							data-rocket-trigger-preview-result=""
							data-rocket-trigger-preview-match={preview.matched ? "yes" : "no"}
						>
							<small>
								{preview.matched ? "Matches the sample event." : "Would not match the sample event."}
							</small>
							{preview.coordinator ? null : (
								<div>
									<strong>Title:</strong> <span data-rocket-trigger-preview-title="">{preview.title}</span>
								</div>
							)}
							<div className={css.triggerPreviewText} data-rocket-trigger-preview-body="">
								{preview.body}
							</div>
						</div>
					) : null}
					<ErrorLine text={wrong !== "" ? wrong : problem !== "" ? problem : action.error} />
				</div>
			) : triggers.length < TRIGGERS_MAX ? (
				<button className={css.add} data-rocket-trigger-add="" onClick={openNew} type="button">
					<AddIcon />
					Add a trigger
				</button>
			) : (
				<p className={css.hint}>A project keeps at most {TRIGGERS_MAX} triggers.</p>
			)}
			{editingId === null && action.error !== undefined ? <ErrorLine text={action.error} /> : null}
			{triggerRuns.length > 0 ? (
				<div className={css.triggerRuns} data-rocket-trigger-runs="">
					<h4>Recent trigger activity</h4>
					<ul>
						{triggerRuns.slice(0, 12).map((run, at) => (
							<li
								data-rocket-trigger-run={String(at)}
								data-rocket-trigger-run-outcome={run.outcome}
								key={`${run.delivery}:${run.trigger}:${run.at}:${at}`}
							>
								<div className={css.triggerRunTop}>
									<strong>{run.name === "" ? run.trigger : run.name}</strong>
									<span>
										{run.event}
										{run.action === "" ? "" : `.${run.action}`}
										{run.repo === "" ? "" : ` · ${run.repo}`}
									</span>
									<small>{when(run.at)}</small>
								</div>
								<small className={css.triggerMeta}>
									{outcomeText(run)}{" "}
									{run.thread !== "" && run.outcome === "started" ? (
										<button
											className={styles.link}
											data-rocket-trigger-run-thread={run.thread}
											onClick={() => open(run.thread)}
											type="button"
										>
											Open thread
										</button>
									) : null}
								</small>
							</li>
						))}
					</ul>
					{triggerRuns.length > 12 ? (
						<small className={css.hint}>Showing the latest 12 of {triggerRuns.length} runs.</small>
					) : null}
				</div>
			) : null}
		</section>
	);
}
