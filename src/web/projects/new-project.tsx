// The New project sheet: a name is enough. A repository offers its name, the look starts on a pair picked from the
// name, and instructions, models and the workflow wait folded until someone wants them.

import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { CloseIcon, CloseSmallIcon, ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { WORKFLOWS } from "../../domain/project.ts";
import { nameOf, repositoryOf } from "../../domain/readable.ts";
import {
	INSTRUCTIONS_MAX,
	type Preset,
	type ProjectColor,
	type ProjectIcon as ProjectIconName,
	REPOSITORIES_MAX,
} from "../../project-contract.ts";
import app from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { RepoPicker } from "../components/repo-picker.tsx";
import { useWorkspaceId } from "../hooks/use-workspace-id.ts";
import type { Go } from "../route.ts";
import styles from "./new-project.module.css";
import { Fold, ModelRow, presetName, Swatches, WorkflowCards } from "./project-form.tsx";
import { ProjectIcon } from "./project-icon.tsx";
import { useActionOn, useProject, useProjectsAt } from "./use-projects.ts";

/** Pairs that look good together; a name always starts on the same one. */
const LOOKS: readonly (readonly [ProjectIconName, ProjectColor])[] = [
	["orbit", "orange"],
	["box", "blue"],
	["rocket", "purple"],
	["chart", "pink"],
	["flask", "teal"],
	["book", "yellow"],
	["globe", "green"],
	["bolt", "orange"],
	["pen", "blue"],
	["heart", "red"],
	["orbit", "purple"],
	["box", "teal"],
];

function lookOf(name: string): readonly [ProjectIconName, ProjectColor] {
	let sum = 0;
	for (const letter of name.trim().toLowerCase()) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
	return LOOKS[sum % LOOKS.length]!;
}

/** `value` once it stood still for a moment: the look follows the name, not each key. */
function useSettled(value: string): string {
	const [settled, setSettled] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setSettled(value), 300);
		return () => clearTimeout(timer);
	}, [value]);
	return settled;
}

type Models = { readonly coordinatorModel: ModelChoice | null; readonly threadModel: ModelChoice | null };

function ModelRows({
	place,
	value,
	onChange,
}: {
	readonly place: WorkspaceId;
	readonly value: Models;
	readonly onChange: (models: Models) => void;
}) {
	const offered = useSessionModels(useWorkspaceId(place), "new");
	const models = offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : [];
	const none = useModelNotice(models, null);
	const why = offered.kind === "unavailable" ? offered.why : offered.kind === "failed" ? offered.error : none;
	return (
		<>
			<ModelRow
				about="Talks with you and starts threads."
				back="Use the default"
				label="Coordinator"
				models={models}
				name="coordinator"
				onChange={(coordinatorModel) => onChange({ ...value, coordinatorModel })}
				value={value.coordinatorModel}
			/>
			<ModelRow
				about="Do the work."
				back="Use the default"
				label="Threads"
				models={models}
				name="threads"
				onChange={(threadModel) => onChange({ ...value, threadModel })}
				value={value.threadModel}
			/>
			<p className={styles.hint}>{why ?? "Left alone, they use Pi Roam's default model."}</p>
		</>
	);
}

/** The longest the sheet waits for a project just made to open, before it says that its workflow isn't saved. */
const OPENS_MS = 10_000;

/** Saves the workflow of a project just made: making one takes none, so it is the project's own first change. */
function SaveWorkflow({
	space,
	preset,
	end,
}: {
	readonly space: WorkspaceId;
	readonly preset: Preset;
	/** Called once: with "" when it is saved, else with why not. */
	readonly end: (why: string) => void;
}) {
	const project = useProject(space);
	const opened = typeof project === "string" ? undefined : project;
	const action = useActionOn(opened?.held);
	const started = useRef(false);
	const ended = useRef(end);
	ended.current = end;
	const edit = opened?.edit;
	useEffect(() => {
		if (edit === undefined || started.current) return;
		started.current = true;
		void action
			.run((ctx) => edit.tune({ workflow: WORKFLOWS[preset] }, ctx))
			.then((saved) => ended.current(saved.kind === "done" ? "" : "Its workflow could not be saved."));
	}, [edit, action.run, preset]);
	useEffect(() => {
		const late = setTimeout(() => {
			if (!started.current) ended.current("It is slow to open, so its workflow isn't saved yet.");
		}, OPENS_MS);
		return () => clearTimeout(late);
	}, []);
	return null;
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea, a[href], [tabindex="0"]';

export function NewProject({
	place,
	go,
	close,
}: {
	readonly place: WorkspaceId;
	readonly go: Go;
	readonly close: () => void;
}) {
	const at = useProjectsAt(place);
	const action = useActionOn(at.held);
	const make = at.make;
	const mayNot = at.held !== undefined && make === undefined;

	// Untouched (`null`), the name is the first repository's and the look the name's.
	const [typedName, setTypedName] = useState<string | null>(null);
	const [pickedIcon, setIcon] = useState<ProjectIconName | null>(null);
	const [pickedColor, setColor] = useState<ProjectColor | null>(null);
	const [repositories, setRepositories] = useState<readonly string[]>([]);
	const [typedRepository, setTypedRepository] = useState("");
	const [picker, setPicker] = useState(0);
	const [repositoryError, setRepositoryError] = useState("");
	const [instructions, setInstructions] = useState("");
	const [models, setModels] = useState<Models>({ coordinatorModel: null, threadModel: null });
	const [preset, setPreset] = useState<Preset>("direct");
	const [asking, setAsking] = useState(false);
	// Made, with its workflow still to be saved: `why` says what went wrong with that.
	const [made, setMade] = useState<{ readonly space: WorkspaceId; readonly why: string } | undefined>(undefined);
	const saving = made !== undefined && made.why === "";

	const focusAfter = useFocusAfterRemoval(repositories.join("|"));
	const repositoriesHeading = useRef<HTMLHeadingElement>(null);
	const name = typedName ?? (repositories[0] === undefined ? "" : nameOf(repositories[0]));
	const [lookIcon, lookColor] = lookOf(useSettled(name));
	const icon = pickedIcon ?? lookIcon;
	const color = pickedColor ?? lookColor;
	const ready = name.trim() !== "" && make !== undefined && made === undefined;

	const veil = useRef<HTMLDivElement>(null);
	const sheet = useRef<HTMLDivElement>(null);
	const nameField = useRef<HTMLInputElement>(null);
	const repositoryField = useRef<HTMLDivElement>(null);
	const landed = useRef(false);
	const here = useRef(true);
	const ids = useId();

	// The rest of the page can't be reached while the sheet is open; the focus goes back when it closes, unless the
	// new project's page took over.
	useEffect(() => {
		const before = document.activeElement;
		const behind = [...(veil.current?.parentElement?.children ?? [])].filter(
			(one) => one !== veil.current && !one.hasAttribute("inert"),
		);
		for (const one of behind) one.setAttribute("inert", "");
		nameField.current?.focus();
		here.current = true;
		return () => {
			here.current = false;
			for (const one of behind) one.removeAttribute("inert");
			if (!landed.current && before instanceof HTMLElement && before.isConnected) before.focus();
		};
	}, []);

	const land = (space: WorkspaceId) => {
		landed.current = true;
		close();
		go({ view: "projects", space });
	};
	const leave = () => {
		// The project is there: nothing written here can be lost any more.
		if (made !== undefined || instructions.trim() === "") close();
		else setAsking(true);
	};

	/** The list with what was typed as a repository, or `undefined` when that isn't one. */
	const withTyped = (typed = typedRepository): readonly string[] | undefined => {
		if (typed.trim() === "") return repositories;
		const found = repositoryOf(typed);
		if (found === undefined) return undefined;
		const known = repositories.some((one) => one.toLowerCase() === found.toLowerCase());
		return known ? repositories : [...repositories, found].slice(0, REPOSITORIES_MAX);
	};
	const add = (typed: string) => {
		const next = withTyped(typed);
		if (next === undefined) {
			setRepositoryError("Write it as owner/name.");
			return;
		}
		setRepositories(next);
		setTypedRepository("");
		setRepositoryError("");
	};
	const remove = (repository: string) => {
		const next = repositories[repositories.indexOf(repository) + 1];
		focusAfter(`[data-rocket-project-chip="${repository}"]`, () =>
			next === undefined
				? repositoriesHeading.current
				: document.querySelector<HTMLElement>(`[data-rocket-project-chip="${next}"] button`),
		);
		setRepositories(repositories.filter((one) => one !== repository));
	};

	const create = async () => {
		if (!ready || make === undefined || action.pending) return;
		const all = withTyped();
		if (all === undefined) {
			setRepositoryError("Write it as owner/name.");
			repositoryField.current?.querySelector("input")?.focus();
			return;
		}
		const { coordinatorModel, threadModel } = models;
		const done = await action.run((ctx) =>
			make(
				name.trim(),
				{
					icon,
					color,
					...(all.length > 0 ? { repositories: [...all] } : {}),
					...(instructions.trim() !== "" ? { instructions: instructions.trim() } : {}),
					...(coordinatorModel !== null ? { coordinatorModel } : {}),
					...(threadModel !== null ? { threadModel } : {}),
				},
				ctx,
			),
		);
		// Closed meanwhile: the project is there, but the person went on with something else.
		if (done.kind !== "done" || !here.current) return;
		if (preset === "direct") land(done.value);
		else setMade({ space: done.value, why: "" });
	};

	/** A key pressed in the sheet itself: the model picker's popup hangs elsewhere on the page and keeps its own. */
	const inSheet = (event: KeyboardEvent) => sheet.current?.contains(event.target as Node) ?? false;
	const onKeyFirst = (event: KeyboardEvent) => {
		if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || !inSheet(event)) return;
		event.preventDefault();
		event.stopPropagation();
		void create();
	};
	const onKey = (event: KeyboardEvent) => {
		if (!inSheet(event)) return;
		// The page's own keys (N, /, the palette) wait until the sheet is closed.
		event.stopPropagation();
		if (event.nativeEvent.isComposing) return;
		if (event.key === "Escape" && !event.defaultPrevented) {
			event.preventDefault();
			if (asking) setAsking(false);
			else leave();
		} else if (event.key === "Tab") {
			const stops = [...(sheet.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
				(one) => one.tabIndex >= 0 && (!(one instanceof HTMLInputElement) || one.type !== "radio" || one.checked),
			);
			const edge = event.shiftKey ? stops[0] : stops.at(-1);
			if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === sheet.current)) return;
			event.preventDefault();
			(event.shiftKey ? stops.at(-1) : stops[0])?.focus();
		}
	};

	const typedIsOne = repositoryOf(typedRepository) !== undefined;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press beside the sheet closes it, as Escape does
		<div
			className={styles.veil}
			onKeyDown={onKey}
			onKeyDownCapture={onKeyFirst}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) leave();
			}}
			ref={veil}
			role="presentation"
		>
			<div
				aria-labelledby={`${ids}-title`}
				aria-modal="true"
				className={styles.sheet}
				data-rocket-new-project=""
				ref={sheet}
				role="dialog"
				tabIndex={-1}
			>
				<header className={styles.head}>
					<h2 id={`${ids}-title`}>New project</h2>
					<button aria-label="Close" className={styles.icon} onClick={leave} title="Close" type="button">
						<CloseIcon />
					</button>
				</header>

				<div className={styles.named}>
					<ProjectIcon color={color} icon={icon} size="large" />
					<input
						aria-label="Name"
						autoComplete="off"
						className={styles.name}
						data-rocket-project-name-field=""
						maxLength={100}
						onChange={(event) => setTypedName(event.currentTarget.value)}
						placeholder="Name"
						ref={nameField}
						spellCheck={false}
						value={name}
					/>
				</div>

				<Swatches color={color} icon={icon} setColor={setColor} setIcon={setIcon} />

				<section className={styles.part}>
					<h3 ref={repositoriesHeading} tabIndex={-1}>
						Repositories
					</h3>
					{repositories.length === 0 ? null : (
						<ul className={styles.chips}>
							{repositories.map((repository, index) => (
								<li className={styles.chip} data-rocket-project-chip={repository} key={repository}>
									<span>{repository}</span>
									{index === 0 && repositories.length > 1 ? <small>Primary</small> : null}
									<button
										aria-label={`Remove ${repository}`}
										className={styles.icon}
										onClick={() => remove(repository)}
										title="Remove"
										type="button"
									>
										<CloseSmallIcon />
									</button>
								</li>
							))}
						</ul>
					)}
					{repositories.length >= REPOSITORIES_MAX ? null : (
						// biome-ignore lint/a11y/noStaticElementInteractions: it only hears that the focus left the picker
						<div
							className={styles.pick}
							// The picker closes its list when its field is left, not when a button in the list is: drawn
							// anew, it is closed, and what was typed is kept here.
							onBlur={(event) => {
								if (event.target instanceof HTMLInputElement) return;
								if (!event.currentTarget.contains(event.relatedTarget)) setPicker((now) => now + 1);
							}}
							ref={repositoryField}
						>
							<RepoPicker
								key={picker}
								className={styles.field}
								known={[]}
								name="project-repository"
								onChange={(typed) => {
									setTypedRepository(typed);
									setRepositoryError("");
								}}
								onEnter={(event) => {
									if (typedRepository.trim() === "") return;
									event.preventDefault();
									add(typedRepository);
								}}
								onPick={add}
								placeholder={repositories.length === 0 ? "Pick a repository" : "Add another"}
								value={typedRepository}
							/>
						</div>
					)}
					<p className={styles.hint} data-tone={repositoryError === "" ? undefined : "danger"} aria-live="polite">
						{repositoryError !== ""
							? repositoryError
							: typedIsOne
								? "Press Enter to add it."
								: repositories.length === 0
									? "You can add one later."
									: repositories.length === 1
										? "Threads work here unless you say otherwise."
										: "Threads work in the first one unless you say otherwise."}
					</p>
				</section>

				<div className={styles.folds}>
					<Fold
						about={instructions.trim() === "" ? undefined : "Written"}
						label={instructions.trim() === "" ? "Add instructions" : "Instructions"}
						name="instructions"
					>
						<GrowingTextarea
							aria-label="Instructions"
							autoFocus
							className={`${styles.field} ${styles.text}`}
							data-rocket-project-instructions=""
							maxLength={INSTRUCTIONS_MAX}
							onChange={(event) => setInstructions(event.currentTarget.value)}
							placeholder="What every thread here should know: how to run and test it, what to keep, what to leave alone."
							rows={4}
							value={instructions}
						/>
						<p className={styles.count}>
							{instructions.length.toLocaleString()} of {INSTRUCTIONS_MAX.toLocaleString()}
						</p>
					</Fold>
					<Fold
						about={models.coordinatorModel === null && models.threadModel === null ? "Default" : "Chosen"}
						label="Models"
						name="models"
					>
						<ModelRows onChange={setModels} place={place} value={models} />
					</Fold>
					<Fold about={presetName(preset)} label="Workflow" name="workflow">
						<WorkflowCards compact onChange={setPreset} workflow={WORKFLOWS[preset]} />
						<p className={styles.hint}>You can change this later, and fine-tune it, in the project's Settings.</p>
					</Fold>
				</div>

				{made !== undefined && made.why === "" ? (
					<SaveWorkflow
						end={(why) => (why === "" ? land(made.space) : setMade({ ...made, why }))}
						preset={preset}
						space={made.space}
					/>
				) : null}
				<footer className={styles.foot}>
					{made !== undefined && made.why !== "" ? (
						<>
							<p role="alert">The project is made. {made.why}</p>
							<button className={app.quiet} onClick={() => setMade({ ...made, why: "" })} type="button">
								Try again
							</button>
							<button className={app.primary} onClick={() => land(made.space)} type="button">
								Open it anyway
							</button>
						</>
					) : asking ? (
						<>
							<p role="alert">Discard the instructions you wrote?</p>
							<button
								// biome-ignore lint/a11y/noAutofocus: a question just asked, with the safe answer ready
								autoFocus
								className={app.quiet}
								key="keep"
								onClick={() => setAsking(false)}
								type="button"
							>
								Keep editing
							</button>
							<button
								className={`${app.primary} ${styles.discard}`}
								data-rocket-project-discard=""
								onClick={close}
								type="button"
							>
								Discard
							</button>
						</>
					) : (
						<>
							<div className={styles.problem}>
								<ErrorLine
									text={
										mayNot
											? "You can't make projects here. Ask someone who can edit this place."
											: action.error
									}
								/>
							</div>
							<button className={app.quiet} key="cancel" onClick={leave} type="button">
								Cancel
							</button>
							<Button
								className={app.primary}
								data-rocket-project-create=""
								disabled={!ready}
								hierarchy="primary"
								onClick={() => void create()}
								pending={action.pending || saving}
							>
								Create project
							</Button>
						</>
					)}
				</footer>
			</div>
		</div>
	);
}
