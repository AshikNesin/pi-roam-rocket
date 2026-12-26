// New-task composer wrapping Pi Roam's `Composer` with Rocket's repository picker, Quick mode toggle, model selector,
// and clean attached-file handoff to the created builder session.

import { PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BoltIcon, FolderIcon, useComponent, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerProps, Composer as PiComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useRef, useState } from "react";
import { TaskKind } from "../../contract.ts";
import { MODEL_KEY, preferredModel, storedModel } from "../../domain/model-choice.ts";
import { titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { useWaitForTaskSession, useWorkspaceId } from "../hooks/use-tasks.ts";
import { RepoPicker } from "./repo-picker.tsx";

const COMPOSER_SLOTS = ["attach"] as const;
const EMPTY_READ = [] as const;

export function Composer(props: {
	readonly place: WorkspaceId;
	readonly repositories: readonly string[];
	readonly onStarted: (task: string) => void;
}) {
	const workspace = useWorkspaceId(props.place);
	// Session defaults are held by the place's real id (Global's by Pi's id, never its `""` alias): the composer opens
	// once it answers.
	return workspace === undefined ? null : <ComposerAt {...props} workspace={workspace} />;
}

function ComposerAt({
	place,
	workspace,
	repositories,
	onStarted,
}: {
	readonly place: WorkspaceId;
	readonly workspace: WorkspaceId;
	readonly repositories: readonly string[];
	readonly onStarted: (task: string) => void;
}) {
	const Field = useComponent(PiComposer);
	const waitForSession = useWaitForTaskSession();
	const [typed, setTyped] = useState<string | null>(null);
	// Untouched (`undefined`), the model shown is the default (`preferredModel`, else the first offered); a pick here, or
	// "No model", replaces it.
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
	const [chosen, setQuick] = useState(() => localStorage.getItem("rocket.quick") === "1");

	// Scratch has no repository to build in: its threads are always quick.
	const quick = chosen || (repositories.length === 1 && repositories[0] === "");
	const flip = () => {
		localStorage.setItem("rocket.quick", quick ? "0" : "1");
		setQuick(!quick);
	};

	const repository = typed ?? repositories[0] ?? "";
	const hold = useWorkspace(place, EMPTY_READ);
	const make = hold.kind === "ready" ? hold.held.can.make : undefined;
	const offered = useSessionModels(workspace, "new");
	const models = offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : [];
	const nearest = useNearestDefaults(workspace);
	const defaultModel = nearest.kind === "ready" ? (nearest.defaults?.model ?? null) : null;
	// What the picker shows and a send sends: the default model, else the one picked last time, else the first offered.
	const model = picked === undefined ? (preferredModel(models, defaultModel, last) ?? firstOffered(models)) : picked;
	const noModel = useModelNotice(models, model);
	const why = offered.kind === "unavailable" ? offered.why : offered.kind === "failed" ? offered.error : noModel;
	const where = useMemo(() => ({ workspace: place }), [place]);

	// Track whether the composer currently holds uploaded files before send clears the field; text-only goals are sent
	// once in the server's initial prompt, while messages with files or mentions hand over to the new builder session.
	const box = useRef<HTMLDivElement>(null);
	const hasUploads = useRef(false);
	const lookForFiles = () => {
		hasUploads.current = box.current?.querySelector('[data-chip-kind="upload"]') != null;
	};

	const send: ComposerProps["send"] = async (parts, _how, context, handOver) => {
		const files = hasUploads.current || parts.some((part) => typeof part !== "string");
		const goal = parts
			.map((part) => (typeof part === "string" ? part : `@${part.label}`))
			.join("")
			.trim();
		if (!quick && repository.trim() === "") throw new Error("Pick a repository first.");
		if (make === undefined) throw new Error("You can't start tasks here.");
		const input = { goal, repository: repository.trim(), quick, ...(model !== null ? { model } : {}) };
		const made = await make.makeThing({ kind: TaskKind.name, name: titleOf(goal), input }, context);
		const task = made.thing;
		onStarted(task);
		if (handOver === undefined || !files) return;
		const session = await waitForSession(task);
		if (session !== "") handOver(session as SessionId);
	};

	return (
		<div
			className={styles.composer}
			data-rocket-composer=""
			onClickCapture={lookForFiles}
			onKeyDownCapture={lookForFiles}
			ref={box}
		>
			{Field === undefined ? null : (
				<Field
					draft={`rocket.new/${place}`}
					placeholder={
						quick
							? "Ask for something small. It gets done and comes back to you: no review, nothing to merge."
							: "Describe the change."
					}
					send={send}
					slots={COMPOSER_SLOTS}
					where={where}
				/>
			)}
			<div className={styles.under}>
				<div className={styles.where} title="The repository it builds in">
					<FolderIcon />
					<RepoPicker
						className={styles.repo}
						known={repositories}
						name="repo"
						onChange={setTyped}
						placeholder={quick ? "No repository" : "Pick a repository"}
						value={repository}
					/>
				</div>
				<button
					aria-pressed={quick}
					className={styles.mode}
					data-rocket-quick-mode=""
					onClick={flip}
					title={
						quick
							? "Quick: it just does it and comes back. Press for a built, reviewed pull request."
							: "Build: a reviewed pull request to merge. Press for quick, small things."
					}
					type="button"
				>
					<BoltIcon />
					Quick
				</button>
				<ModelPicker
					addProvidersAt={PI_WORKSPACE}
					models={models}
					onChange={choose}
					onNone={() => setPicked(null)}
					value={model}
					variant="ghost"
				/>
			</div>
			{why !== undefined ? (
				<p className={styles.modelNote} data-rocket-model-note="">
					{why}
				</p>
			) : null}
		</div>
	);
}
