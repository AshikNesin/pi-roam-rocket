// Home's quick start: a composer that sends straight to the coordinator of the project picked, then opens that
// project to follow the answer. With **No project**, the text starts a thread of its own in the quick project ("Quick
// tasks", made the first time), in the repository picked, and opens it there.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useComponent } from "@earendil-works/pi-roam/v1/web";
import { type ComposerProps, Composer as PiComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useRef, useState } from "react";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import { RepoPicker } from "../components/repo-picker.tsx";
import { type AdminPlain, useAdmin } from "../hooks/use-admin.ts";
import type { Go } from "../route.ts";
import { useActionOn, usePins, useProject, useProjectName } from "./use-projects.ts";

const NO_SLOTS = [] as const;
/** The pick that starts a thread in the quick project. */
const NONE = "";

export function ProjectStart({
	projects,
	go,
}: {
	readonly projects: readonly { readonly space: WorkspaceId; readonly name: string }[];
	readonly go: Go;
}) {
	const { pins } = usePins();
	const { plain } = useAdmin();
	const mayQuick = plain !== undefined;
	const [picked, setPicked] = useState<string | null>(null);
	const known = picked === NONE ? mayQuick : projects.some((one) => one.space === picked);
	const space: string | undefined =
		known && picked !== null
			? picked
			: (projects.find((one) => pins.includes(one.space))?.space ??
				projects[0]?.space ??
				(mayQuick ? NONE : undefined));
	if (space === undefined) return null;
	return (
		<div data-rocket-home-quick={space}>
			<StartAt
				go={go}
				key={space}
				mayQuick={mayQuick}
				plain={plain}
				projects={projects}
				setSpace={setPicked}
				space={space}
			/>
		</div>
	);
}

function StartAt({
	projects,
	space,
	setSpace,
	go,
	mayQuick,
	plain,
}: {
	readonly projects: readonly { readonly space: WorkspaceId; readonly name: string }[];
	readonly space: string;
	readonly setSpace: (space: string) => void;
	readonly go: Go;
	readonly mayQuick: boolean;
	readonly plain: AdminPlain | undefined;
}) {
	const Field = useComponent(PiComposer);
	const quick = space === NONE;
	const project = useProject(space as WorkspaceId);
	const { name } = useProjectName(space as WorkspaceId);
	const admin = useAdmin();
	const action = useActionOn(quick ? admin.held : typeof project === "string" ? undefined : project.held);
	const where = useMemo(() => ({ workspace: space as WorkspaceId }), [space]);
	const [repository, setRepository] = useState("");
	const composer = useRef<HTMLDivElement>(null);

	const textOf = (parts: Parameters<ComposerProps["send"]>[0]) =>
		parts
			.map((part) => (typeof part === "string" ? part : `@${part.label}`))
			.join("")
			.trim();

	const send: ComposerProps["send"] = async (parts) => {
		const text = textOf(parts);
		if (text === "") throw new Error(quick ? "Write what to do." : "Write what to tell the project.");
		if (quick) {
			if (plain === undefined) throw new Error("Only this Pi's owner starts a thread without a project.");
			const done = await action.run((ctx) =>
				plain.startThread({ text, ...(repository.trim() !== "" ? { repository: repository.trim() } : {}) }, ctx),
			);
			if (done.kind === "failed") throw new Error(done.error);
			if (done.kind === "done") go({ view: "projects", space: done.value.space, thread: done.value.thread });
			return;
		}
		const edit = typeof project === "string" ? undefined : project.edit;
		if (edit === undefined) throw new Error("You can't write to this project.");
		const done = await action.run((ctx) => edit.say({ text }, ctx));
		if (done.kind === "failed") throw new Error(done.error);
		if (done.kind === "done") go({ view: "projects", space });
	};

	if (!quick && typeof project === "string")
		return <LoadingStatus className={styles.none} label="Reading the project…" />;
	return (
		<div className={styles.composer} data-rocket-home-composer="" ref={composer}>
			{Field === undefined ? null : (
				<Field
					draft={quick ? "rocket.start/quick" : `rocket.start/${space}`}
					placeholder={
						quick
							? "Describe the task, or ask a question."
							: `Ask ${name || "the project"} anything, or hand it work.`
					}
					send={send}
					slots={NO_SLOTS}
					where={where}
				/>
			)}
			<div className={styles.under}>
				<label
					className={styles.where}
					title={quick ? "No project: the thread goes to Quick tasks" : "The project it talks to"}
				>
					<span>In</span>
					<select
						aria-label="Project"
						className={styles.repo}
						data-rocket-home-project-pick=""
						onChange={(event) => setSpace(event.currentTarget.value)}
						value={space}
					>
						{mayQuick ? <option value={NONE}>No project</option> : null}
						{projects.map((one) => (
							<option key={one.space} value={one.space}>
								{one.name}
							</option>
						))}
					</select>
				</label>
				{quick ? (
					<span className={styles.where} title="The repository the thread works in; leave empty for none">
						<span>Repository</span>
						<RepoPicker
							className={styles.repo}
							known={[]}
							name="home-repository"
							onChange={setRepository}
							onEnter={(event) => {
								// Enter with no option picked: back to the composer, where Enter sends.
								event.preventDefault();
								composer.current?.querySelector<HTMLElement>("[contenteditable]")?.focus();
							}}
							placeholder="Pick a repository"
							value={repository}
						/>
					</span>
				) : null}
			</div>
		</div>
	);
}
