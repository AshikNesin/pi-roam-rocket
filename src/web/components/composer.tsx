// New-task composer wrapping Pi Roam's `Composer` with Rocket's repository picker, Quick mode toggle, model selector,
// and clean attached-file handoff to the created builder session.

import { PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BoltIcon, FolderIcon, useComponent, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ComposerProps, Composer as PiComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useRef, useState } from "react";
import { TaskKind } from "../../contract.ts";
import { titleOf } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { useWaitForTaskSession, useWorkspaceId } from "../hooks/use-tasks.ts";
import { RepoPicker } from "./repo-picker.tsx";

const COMPOSER_SLOTS = ["attach"] as const;
const EMPTY_READ = [] as const;

export function Composer({
	place,
	repositories,
	onStarted,
}: {
	readonly place: WorkspaceId;
	readonly repositories: readonly string[];
	readonly onStarted: (task: string) => void;
}) {
	const Field = useComponent(PiComposer);
	const waitForSession = useWaitForTaskSession();
	const [typed, setTyped] = useState<string | null>(null);
	const [model, setModel] = useState<ModelChoice | null>(null);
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
	const offered = useSessionModels(useWorkspaceId(place), "new");
	const models = offered.kind === "ready" ? offered.rows : offered.kind === "loading" ? undefined : [];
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
					onChange={setModel}
					onNone={() => setModel(null)}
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
