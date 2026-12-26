// The New project sheet: a name is enough. A repository offers its name, the look starts on a pair picked from the
// name, and instructions and models wait folded until someone wants them.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ChevronRightIcon, CloseIcon, CloseSmallIcon, ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { nameOf, repositoryOf } from "../../domain/task-view.ts";
import {
	INSTRUCTIONS_MAX,
	PROJECT_COLORS,
	PROJECT_ICONS,
	type ProjectColor,
	type ProjectIcon as ProjectIconName,
	REPOSITORIES_MAX,
} from "../../project-contract.ts";
import app from "../app.module.css";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { RepoPicker } from "../components/repo-picker.tsx";
import { useWorkspaceId } from "../hooks/use-tasks.ts";
import type { Go } from "../route.ts";
import styles from "./new-project.module.css";
import { ProjectIcon } from "./project-icon.tsx";
import { useActionOn, useProjectsAt } from "./use-projects.ts";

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

const title = (word: string) => word[0]!.toUpperCase() + word.slice(1);

/** A part folded behind its own words. */
function Fold({
	name,
	label,
	about,
	children,
}: {
	readonly name: string;
	readonly label: string;
	/** Said beside the label while it is folded: what is chosen inside. */
	readonly about?: string;
	readonly children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<section className={styles.fold}>
			<button
				aria-controls={id}
				aria-expanded={open}
				className={styles.foldHead}
				data-rocket-project-fold={name}
				onClick={() => setOpen(!open)}
				type="button"
			>
				<ChevronRightIcon />
				<span>{label}</span>
				{about === undefined || open ? null : <small>{about}</small>}
			</button>
			{open ? (
				<div className={styles.foldBody} id={id}>
					{children}
				</div>
			) : null}
		</section>
	);
}

/** One model of the project; `null` is Pi Roam's default, and nothing is sent for it. */
function ModelRow({
	label,
	about,
	name,
	models,
	value,
	onChange,
}: {
	readonly label: string;
	readonly about: string;
	readonly name: string;
	readonly models: Parameters<typeof ModelPicker>[0]["models"];
	readonly value: ModelChoice | null;
	readonly onChange: (choice: ModelChoice | null) => void;
}) {
	return (
		<div className={styles.model} data-rocket-project-model={name}>
			<span className={styles.modelWords}>
				{label}
				<small>{about}</small>
			</span>
			<span className={styles.modelPick}>
				<ModelPicker models={models} onChange={onChange} value={value} variant="ghost" />
				{value === null ? null : (
					<button
						aria-label={`Use the default model for ${label.toLowerCase()}`}
						className={styles.icon}
						onClick={() => onChange(null)}
						title="Use the default"
						type="button"
					>
						<CloseSmallIcon />
					</button>
				)}
			</span>
		</div>
	);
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
				about="Talks with you and starts threads"
				label="Coordinator"
				models={models}
				name="coordinator"
				onChange={(coordinatorModel) => onChange({ ...value, coordinatorModel })}
				value={value.coordinatorModel}
			/>
			<ModelRow
				about="Do the work"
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
	const [asking, setAsking] = useState(false);

	const name = typedName ?? (repositories[0] === undefined ? "" : nameOf(repositories[0]));
	const [lookIcon, lookColor] = lookOf(useSettled(name));
	const icon = pickedIcon ?? lookIcon;
	const color = pickedColor ?? lookColor;
	const ready = name.trim() !== "" && make !== undefined && !action.pending;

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

	const leave = () => {
		if (instructions.trim() === "") close();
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
		setRepositories(repositories.filter((one) => one !== repository));
		// Its button goes with it: the focus stays in the sheet.
		sheet.current?.focus();
	};

	const create = async () => {
		if (!ready || make === undefined) return;
		const all = withTyped();
		if (all === undefined) {
			setRepositoryError("Write it as owner/name.");
			repositoryField.current?.querySelector("input")?.focus();
			return;
		}
		const { coordinatorModel, threadModel } = models;
		const made = await action.run((ctx) =>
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
		if (made.kind !== "done" || !here.current) return;
		landed.current = true;
		close();
		go({ view: "projects", task: null, space: made.value });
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

				<div className={styles.looks}>
					<fieldset className={styles.swatches}>
						<legend className={styles.said}>Icon</legend>
						{PROJECT_ICONS.map((one) => (
							<label className={styles.swatch} key={one} title={title(one)}>
								<input
									aria-label={title(one)}
									checked={one === icon}
									data-rocket-project-icon={one}
									name={`${ids}-icon`}
									onChange={() => setIcon(one)}
									type="radio"
								/>
								<ProjectIcon color={one === icon ? color : "gray"} icon={one} />
							</label>
						))}
					</fieldset>
					<fieldset className={`${styles.swatches} ${styles.colors}`}>
						<legend className={styles.said}>Colour</legend>
						{PROJECT_COLORS.map((one) => (
							<label className={styles.swatch} key={one} title={title(one)}>
								<input
									aria-label={title(one)}
									checked={one === color}
									data-rocket-project-color={one}
									name={`${ids}-color`}
									onChange={() => setColor(one)}
									type="radio"
								/>
								<ProjectIcon color={one} icon="box" />
							</label>
						))}
					</fieldset>
				</div>

				<section className={styles.part}>
					<h3>Repositories</h3>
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
				</div>

				<footer className={styles.foot}>
					{asking ? (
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
							<button
								className={app.primary}
								data-rocket-project-create=""
								disabled={!ready}
								onClick={() => void create()}
								type="button"
							>
								{action.pending ? "Creating…" : "Create project"}
							</button>
						</>
					)}
				</footer>
			</div>
		</div>
	);
}
