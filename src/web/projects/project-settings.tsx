// A project's settings, the pane's third tab: how it looks, which models it uses, how its threads work, and its end.
// Everything here saves itself as it is picked. Only one who may edit the project gets this tab.

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

import { useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useEffect, useState } from "react";
import { presetOf, soundWorkflow, WORKFLOWS } from "../../domain/project.ts";
import type { Connections, Workflow } from "../../project-contract.ts";
import styles from "../app.module.css";
import context from "./project-context.module.css";
import { ChoiceCards, Fold, ModelRow, presetName, Swatches, SwitchRow, WorkflowCards } from "./project-form.tsx";
import { ProjectIcon } from "./project-icon.tsx";
import css from "./project-settings.module.css";
import { Refused } from "./refused.tsx";
import { type Project, useActionOn, useProjectName, useProjectsAt } from "./use-projects.ts";
import { type Saved, type SaveState, useSaved } from "./use-saved.ts";

type Editable = Project & { readonly edit: NonNullable<Project["edit"]> };

/** A part of the settings, saying at its head how its last change is going. */
function Part({
	name,
	title,
	saved = [],
	children,
}: {
	readonly name: string;
	readonly title: string;
	/** What it saves. */
	readonly saved?: readonly Pick<Saved<unknown>, "state" | "error">[];
	readonly children: ReactNode;
}) {
	const has = (state: SaveState) => saved.some((one) => one.state === state);
	const state: SaveState = has("saving") ? "saving" : has("saved") ? "saved" : "";
	return (
		<section className={context.part} data-rocket-settings-part={name} data-state={state}>
			<header>
				<h3>{title}</h3>
				<output className={css.state}>{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</output>
			</header>
			{children}
			<Refused text={saved.find((one) => one.error !== undefined)?.error} />
		</section>
	);
}

/** The name as a field: Enter or leaving it saves, Escape puts back the one it had. */
function NameField({ saved }: { readonly saved: Saved<string> }) {
	const [text, setText] = useState(saved.value);
	const { value } = saved;
	// Renamed elsewhere, or refused here: the field says what holds.
	useEffect(() => setText(value), [value]);
	return (
		<input
			aria-label="Name"
			autoComplete="off"
			className={css.field}
			data-rocket-settings-name=""
			maxLength={90}
			onBlur={() => {
				const next = text.trim();
				if (next === "" || next === value) setText(value);
				else saved.set(next);
			}}
			onChange={(event) => setText(event.currentTarget.value)}
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing) return;
				if (event.key === "Enter") event.currentTarget.blur();
				else if (event.key === "Escape" && text !== value) setText(value);
				else return;
				event.preventDefault();
			}}
			spellCheck={false}
			value={text}
		/>
	);
}

function Look({ project }: { readonly project: Editable }) {
	const { space, edit, held } = project;
	const place = useProjectName(space);
	const name = useSaved(place.name, place.held, place.rename);
	const icon = useSaved(project.icon, held, (next, ctx) => edit.configure({ icon: next }, ctx));
	const color = useSaved(project.color, held, (next, ctx) => edit.configure({ color: next }, ctx));
	return (
		<Part name="look" saved={[name, icon, color]} title="Name and look">
			<div className={css.named}>
				<ProjectIcon color={color.value} icon={icon.value} size="large" />
				{place.rename === undefined ? (
					<span title="Only one who may change this place can rename it">{place.name}</span>
				) : (
					<NameField saved={name} />
				)}
			</div>
			<Swatches color={color.value} icon={icon.value} setColor={color.set} setIcon={icon.set} />
		</Part>
	);
}

function Models({ project }: { readonly project: Editable }) {
	const { space, edit, held } = project;
	const offered = useSessionModels(space, "new");
	const models = offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : [];
	const none = useModelNotice(models, null);
	const why = offered.kind === "unavailable" ? offered.why : offered.kind === "failed" ? offered.error : none;
	const coordinator = useSaved<ModelChoice | null>(project.coordinatorModel, held, (coordinatorModel, ctx) =>
		edit.tune({ coordinatorModel }, ctx),
	);
	const threads = useSaved<ModelChoice | null>(project.threadModel, held, (threadModel, ctx) =>
		edit.configure({ threadModel }, ctx),
	);
	const reviewer = useSaved<ModelChoice | null>(project.reviewerModel, held, (reviewerModel, ctx) =>
		edit.tune({ reviewerModel }, ctx),
	);
	return (
		<Part name="models" saved={[coordinator, threads, reviewer]} title="Models">
			<div>
				<ModelRow
					about="Talks with you and starts threads."
					back="Use the default"
					label="Coordinator"
					models={models}
					name="coordinator"
					onChange={coordinator.set}
					unset="It uses Pi Roam's default model."
					value={coordinator.value}
				/>
				<ModelRow
					about="Do the work. A change counts from the next thread."
					back="Use the default"
					label="Threads"
					models={models}
					name="threads"
					onChange={threads.set}
					unset="They use Pi Roam's default model."
					value={threads.value}
				/>
				<ModelRow
					about="Reads pull requests, where the workflow has a review."
					back="Use the thread's own"
					label="Reviewer"
					models={models}
					name="reviewer"
					onChange={reviewer.set}
					unset="It uses the thread's own model."
					value={reviewer.value}
				/>
			</div>
			{why === undefined ? null : <p className={context.hint}>{why}</p>}
		</Part>
	);
}

const NEEDS_PULL = "Needs the pull request.";

function HowItWorks({ project }: { readonly project: Editable }) {
	const { edit, held } = project;
	const saved = useSaved<Workflow>(project.workflow, held, (workflow, ctx) => edit.tune({ workflow }, ctx));
	const { value: workflow } = saved;
	const { pullRequest, review, proof, merge } = workflow;
	// As the server keeps it, so what depends on the pull request goes with it at once.
	const set = (change: Partial<Workflow>) => saved.set(soundWorkflow({ ...workflow, ...change }));
	const preset = presetOf(workflow);
	return (
		<Part name="workflow" saved={[saved]} title="Workflow">
			<WorkflowCards onChange={(next) => set({ ...WORKFLOWS[next], merge })} workflow={workflow} />
			<div className={css.fine}>
				<Fold
					about={preset === undefined ? presetName(undefined) : undefined}
					label="Fine-tune"
					name="fine-tune"
					start={preset === undefined}
				>
					<SwitchRow
						about="For code changes, handed over once its checks are green."
						label="Open a pull request"
						name="pullRequest"
						on={pullRequest}
						set={(on) => set({ pullRequest: on })}
					/>
					<SwitchRow
						about="What it finds goes back to the thread."
						label="Review it with a second agent"
						name="review"
						on={review}
						set={(on) => set({ review: on })}
						why={pullRequest ? undefined : "Needs the pull request: without one there is nothing to read."}
					/>
					<SwitchRow
						about="The thread says what it checked, how, and what it saw."
						label="Ask for proof"
						name="proof"
						on={proof}
						set={(on) => set({ proof: on })}
					/>
				</Fold>
			</div>
			<h4 className={css.sub}>When it's ready</h4>
			<ChoiceCards
				choices={[
					{ id: "ask", name: "Ask me", about: "Nothing is merged until you say so." },
					{
						id: "auto",
						name: "Merge by itself",
						off: !pullRequest,
						about: !pullRequest
							? NEEDS_PULL
							: review
								? "It merges without asking you once its checks and the review have passed."
								: "It merges without asking you once its checks have passed. Nobody reads it first.",
					},
				]}
				legend="When it's ready"
				name="merge"
				onChange={(next) => set({ merge: next })}
				value={merge}
			/>
			<p className={css.note}>Threads already started keep the way they began with.</p>
		</Part>
	);
}

function Danger({
	project,
	place,
	left,
}: {
	readonly project: Editable;
	readonly place: WorkspaceId;
	readonly left: () => void;
}) {
	const { space } = project;
	const { name } = useProjectName(space);
	const { archive, remove, held } = useProjectsAt(place);
	const action = useActionOn(held);
	const [asking, setAsking] = useState(false);
	const [typed, setTyped] = useState("");
	const [doing, setDoing] = useState<"" | "archive" | "remove">("");
	if (archive === undefined && remove === undefined) return null;
	const run = async (what: "archive" | "remove", call: (space: WorkspaceId, ctx: Context) => Promise<unknown>) => {
		setDoing(what);
		const done = await action.run((ctx) => call(space, ctx));
		if (done.kind === "done") left();
		else setDoing("");
	};
	const sure = typed.trim() === name.trim() && name.trim() !== "";
	return (
		<Part name="end" title="Archive or delete">
			{archive === undefined ? null : (
				<div className={css.end}>
					<p>Archiving takes it off your projects and keeps everything in it.</p>
					<button
						className={styles.quiet}
						data-rocket-settings-archive=""
						disabled={action.pending}
						onClick={() => void run("archive", archive)}
						type="button"
					>
						{doing === "archive" ? "Archiving…" : "Archive"}
					</button>
				</div>
			)}
			{remove === undefined ? null : !asking ? (
				<div className={css.end}>
					<p>Deleting can't be undone.</p>
					<button
						className={`${styles.quiet} ${css.delete}`}
						data-rocket-settings-delete=""
						disabled={action.pending}
						onClick={() => setAsking(true)}
						type="button"
					>
						Delete…
					</button>
				</div>
			) : (
				<form
					className={css.sure}
					data-rocket-settings-sure=""
					onKeyDown={(event) => {
						if (event.key !== "Escape") return;
						event.preventDefault();
						setAsking(false);
						setTyped("");
					}}
					onSubmit={(event) => {
						event.preventDefault();
						if (sure && !action.pending) void run("remove", remove);
					}}
				>
					<p>
						The coordinator, every thread and all notes go for good. Code already pushed stays on GitHub; changes
						that were never pushed are lost.
					</p>
					<label>
						<span>
							Type <strong>{name}</strong> to delete it
						</span>
						<input
							autoComplete="off"
							// biome-ignore lint/a11y/noAutofocus: the question was just asked for
							autoFocus
							className={css.field}
							data-rocket-settings-typed=""
							onChange={(event) => setTyped(event.currentTarget.value)}
							spellCheck={false}
							value={typed}
						/>
					</label>
					<div className={context.actions}>
						<button
							className={styles.quiet}
							onClick={() => {
								setAsking(false);
								setTyped("");
							}}
							type="button"
						>
							Keep it
						</button>
						<button
							className={`${styles.primary} ${css.gone}`}
							data-rocket-settings-delete-sure=""
							disabled={!sure || action.pending}
							type="submit"
						>
							{doing === "remove" ? "Deleting…" : "Delete for good"}
						</button>
					</div>
				</form>
			)}
			<Refused text={action.error} />
		</Part>
	);
}

function ConnectionsPart({ project }: { readonly project: Editable }) {
	const { edit, held } = project;
	const connections = useSaved<Connections>(project.connections, held, (next, ctx) => edit.connect(next, ctx));
	const { canSend, canReceive } = connections.value;
	return (
		<Part name="connections" saved={[connections]} title="Connections">
			<SwitchRow
				about="Allows this project's coordinator to send messages to other projects that accept them."
				checked={canSend}
				label="Message other projects"
				name="can-send"
				onChange={(next) => connections.set({ canSend: next, canReceive })}
			/>
			<SwitchRow
				about="Allows other projects' coordinators to send messages to this project."
				checked={canReceive}
				label="Accept messages from other projects"
				name="can-receive"
				onChange={(next) => connections.set({ canSend, canReceive: next })}
			/>
		</Part>
	);
}

export function ProjectSettings({
	project,
	place,
	left,
}: {
	readonly project: Editable;
	readonly place: WorkspaceId;
	/** It is archived or deleted: there is nothing here any more. */
	readonly left: () => void;
}) {
	return (
		<div className={context.context} data-rocket-project-settings="">
			<Look project={project} />
			<Models project={project} />
			<HowItWorks project={project} />
			<ConnectionsPart project={project} />
			<Danger left={left} place={place} project={project} />
		</div>
	);
}
