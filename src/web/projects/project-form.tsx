// The parts the New project sheet and a project's Settings are both made of: the icon and colour swatches, a fold, a
// row to pick a model in, a switch in a row, and the choice of how threads work.

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ChevronRightIcon } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useModelNotice } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useId, useState } from "react";
import { presetOf } from "../../domain/project.ts";
import {
	PROJECT_COLORS,
	PROJECT_ICONS,
	type Preset,
	type ProjectColor,
	type ProjectIcon as ProjectIconName,
	type Workflow,
} from "../../project-contract.ts";
import app from "../app.module.css";
import styles from "./project-form.module.css";
import { ProjectIcon } from "./project-icon.tsx";

const title = (word: string) => word[0]!.toUpperCase() + word.slice(1);

/** A project's icons and colours to pick from. */
export function Swatches({
	icon,
	color,
	setIcon,
	setColor,
}: {
	readonly icon: ProjectIconName;
	readonly color: ProjectColor;
	readonly setIcon: (icon: ProjectIconName) => void;
	readonly setColor: (color: ProjectColor) => void;
}) {
	const id = useId();
	return (
		<div className={styles.looks}>
			<fieldset className={styles.swatches}>
				<legend className={styles.said}>Icon</legend>
				{PROJECT_ICONS.map((one) => (
					<label className={styles.swatch} key={one} title={title(one)}>
						<input
							aria-label={title(one)}
							checked={one === icon}
							data-rocket-project-icon={one}
							name={`${id}-icon`}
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
							name={`${id}-color`}
							onChange={() => setColor(one)}
							type="radio"
						/>
						<ProjectIcon color={one} icon="box" />
					</label>
				))}
			</fieldset>
		</div>
	);
}

/** A part folded behind its own words. */
export function Fold({
	name,
	label,
	about,
	start = false,
	children,
}: {
	readonly name: string;
	readonly label: string;
	/** Said beside the label while it is folded: what is chosen inside. */
	readonly about?: string | undefined;
	/** Whether it starts open. */
	readonly start?: boolean;
	readonly children: ReactNode;
}) {
	const [open, setOpen] = useState(start);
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

/** One model of a project; `null` is its default, which `back` returns to. */
export function ModelRow({
	label,
	about,
	name,
	models,
	value,
	unset,
	back,
	onChange,
}: {
	readonly label: string;
	readonly about: string;
	readonly name: string;
	readonly models: Parameters<typeof ModelPicker>[0]["models"];
	readonly value: ModelChoice | null;
	/** Said while none is chosen: what is used then. */
	readonly unset?: string;
	/** The words of the button that puts it back on its default. */
	readonly back: string;
	readonly onChange: (choice: ModelChoice | null) => void;
}) {
	// None chosen is fine here: only a choice that is no longer offered is worth a word.
	const lost = useModelNotice(models, value === null ? undefined : value);
	return (
		<div className={styles.model} data-rocket-project-model={name}>
			<span className={styles.modelName}>{label}</span>
			<span className={styles.modelPick}>
				<ModelPicker models={models} onChange={onChange} value={value} variant="ghost" />
			</span>
			<small className={styles.modelAbout}>
				{about}
				{value === null ? (
					unset !== undefined ? (
						<span data-rocket-model-unset="">{` ${unset}`}</span>
					) : null
				) : (
					<>
						{" "}
						<button
							className={styles.back}
							data-rocket-model-default={name}
							onClick={() => onChange(null)}
							type="button"
						>
							{back}
						</button>
					</>
				)}
			</small>
			{lost === undefined ? null : <small className={styles.lost}>{lost}</small>}
		</div>
	);
}

/** A switch at the end of its words. A `why` turns it off and says what it waits for. */
export function SwitchRow({
	name,
	label,
	about,
	on,
	why,
	set,
}: {
	readonly name: string;
	readonly label: string;
	readonly about: string;
	readonly on: boolean;
	readonly why?: string | undefined;
	readonly set: (on: boolean) => void;
}) {
	const id = useId();
	return (
		<div className={styles.switchRow} data-off={why === undefined ? undefined : ""}>
			<label htmlFor={id}>
				{label}
				<small id={`${id}-about`}>{why ?? about}</small>
			</label>
			<button
				aria-checked={on}
				aria-describedby={`${id}-about`}
				aria-label={label}
				className={app.switch}
				data-rocket-switch={name}
				disabled={why !== undefined}
				id={id}
				onClick={() => set(!on)}
				role="switch"
				type="button"
			/>
		</div>
	);
}

type Choice<T extends string> = {
	readonly id: T;
	readonly name: string;
	readonly about: string;
	/** Can't be chosen now; `about` says why. */
	readonly off?: boolean;
};

/** One of a few, each a card with its name and a line that says what it means. */
export function ChoiceCards<T extends string>({
	name,
	legend,
	choices,
	value,
	compact = false,
	onChange,
}: {
	readonly name: string;
	readonly legend: string;
	readonly choices: readonly Choice<T>[];
	/** Undefined when none of them is what is set. */
	readonly value: T | undefined;
	readonly compact?: boolean;
	readonly onChange: (value: T) => void;
}) {
	const id = useId();
	return (
		<fieldset className={styles.choices} data-compact={compact ? "" : undefined} data-rocket-choices={name}>
			<legend className={styles.said}>{legend}</legend>
			{choices.map((one) => (
				<label className={styles.choice} data-rocket-choice={one.id} key={one.id}>
					<input
						checked={one.id === value}
						disabled={one.off === true}
						name={id}
						onChange={() => onChange(one.id)}
						type="radio"
					/>
					<span>
						{one.name}
						<small>{one.about}</small>
					</span>
				</label>
			))}
		</fieldset>
	);
}

const PRESETS: readonly Choice<Preset>[] = [
	{ id: "direct", name: "Direct", about: "Threads do the work and leave the changes for you to decide." },
	{ id: "pull-request", name: "Pull request", about: "Every change comes as a pull request with its checks green." },
	{
		id: "reviewed",
		name: "Reviewed",
		about: "A second agent reads each pull request, and threads prove what they did.",
	},
	{
		id: "yolo",
		name: "YOLO",
		about: "Merges by itself once the change is checked against its goal and passes.",
	},
];

export const presetName = (preset: Preset | undefined): string =>
	PRESETS.find((one) => one.id === preset)?.name ?? "Your own mix";

/** How threads work, by the four names; none is marked for a workflow put together by hand. */
export function WorkflowCards({
	workflow,
	compact = false,
	onChange,
}: {
	readonly workflow: Workflow;
	readonly compact?: boolean;
	readonly onChange: (preset: Preset) => void;
}) {
	return (
		<ChoiceCards
			choices={PRESETS}
			compact={compact}
			legend="How threads work"
			name="workflow"
			onChange={onChange}
			value={presetOf(workflow)}
		/>
	);
}
