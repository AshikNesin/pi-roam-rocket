// Home's quick start for a place with projects: a composer that sends straight to the coordinator of the project picked,
// then opens that project to follow the answer.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useComponent } from "@earendil-works/pi-roam/v1/web";
import { type ComposerProps, Composer as PiComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import styles from "../app.module.css";
import type { Go } from "../route.ts";
import { useActionOn, usePins, useProject, useProjectName } from "./use-projects.ts";

const NO_SLOTS = [] as const;

export function ProjectStart({
	projects,
	go,
}: {
	readonly projects: readonly { readonly space: WorkspaceId; readonly name: string }[];
	readonly go: Go;
}) {
	const { pins } = usePins();
	const [picked, setPicked] = useState<string | null>(null);
	const known = projects.some((one) => one.space === picked);
	const space = known
		? (picked as WorkspaceId)
		: (projects.find((one) => pins.includes(one.space))?.space ?? projects[0]!.space);
	return (
		<div data-rocket-home-quick={space}>
			<StartAt go={go} key={space} projects={projects} setSpace={setPicked} space={space} />
		</div>
	);
}

function StartAt({
	projects,
	space,
	setSpace,
	go,
}: {
	readonly projects: readonly { readonly space: WorkspaceId; readonly name: string }[];
	readonly space: WorkspaceId;
	readonly setSpace: (space: string) => void;
	readonly go: Go;
}) {
	const Field = useComponent(PiComposer);
	const project = useProject(space);
	const { name } = useProjectName(space);
	const edit = typeof project === "string" ? undefined : project.edit;
	const action = useActionOn(typeof project === "string" ? undefined : project.held);
	const where = useMemo(() => ({ workspace: space }), [space]);

	const send: ComposerProps["send"] = async (parts) => {
		if (edit === undefined) throw new Error("You can't write to this project.");
		const text = parts
			.map((part) => (typeof part === "string" ? part : `@${part.label}`))
			.join("")
			.trim();
		if (text === "") throw new Error("Write what to tell the project.");
		const done = await action.run((ctx) => edit.say({ text }, ctx));
		if (done.kind === "failed") throw new Error(done.error);
		if (done.kind === "done") go({ view: "projects", task: null, space });
	};

	if (typeof project === "string") return <p className={styles.none}>Reading the project…</p>;
	return (
		<div className={styles.composer} data-rocket-home-composer="">
			{Field === undefined ? null : (
				<Field
					draft={`rocket.start/${space}`}
					placeholder={`Ask ${name || "the project"} anything, or hand it work.`}
					send={send}
					slots={NO_SLOTS}
					where={where}
				/>
			)}
			<div className={styles.under}>
				<label className={styles.where} title="The project it talks to">
					<span>In</span>
					<select
						aria-label="Project"
						className={styles.repo}
						data-rocket-home-project-pick=""
						onChange={(event) => setSpace(event.currentTarget.value)}
						value={space}
					>
						{projects.map((one) => (
							<option key={one.space} value={one.space}>
								{one.name}
							</option>
						))}
					</select>
				</label>
			</div>
		</div>
	);
}
