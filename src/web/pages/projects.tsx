// Per-project standing instructions editor, rendered in both Settings -> Projects and a project's own sidebar tab.

import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { useAdmin } from "../hooks/use-admin.ts";
import { SettingsPage } from "./settings-page.tsx";

function InstructionsEditor({
	repository,
	saved,
	save,
	bare = false,
}: {
	readonly repository: string;
	readonly bare?: boolean;
	readonly saved: string;
	readonly save: (instructions: string) => Promise<boolean>;
}) {
	const [text, setText] = useState(saved);
	const [state, setState] = useState<"" | "saving" | "saved">("");

	// Keep the local buffer in sync when saved instructions arrive asynchronously or change elsewhere while untouched.
	useEffect(() => {
		setText((current) => (current.trim() === "" && saved !== "" ? saved : current));
	}, [saved]);

	const changed = text.trim() !== saved.trim();

	return (
		<section className={styles.project} data-rocket-instructions={repository}>
			{bare ? null : (
				<h2 className={styles.projectName}>
					<Avatar repository={repository} />
					{repository === "" ? "Scratch" : repository}
					{repository === "" ? <small>quick tasks with no repository</small> : null}
				</h2>
			)}
			<GrowingTextarea
				aria-label={`Instructions for ${repository === "" ? "Scratch" : repository}`}
				className={styles.field}
				maxLength={16000}
				onChange={(event) => {
					setText(event.currentTarget.value);
					setState("");
				}}
				placeholder="What every task here should know: how to run and test it, conventions to keep, what to leave alone."
				rows={saved === "" && text === "" ? 2 : 5}
				value={text}
			/>
			<div className={styles.fields}>
				<span className={styles.grow}>{state === "saved" ? "Saved. New tasks here get it." : ""}</span>
				<button
					className={styles.quiet}
					data-rocket-instructions-save=""
					disabled={!changed || state === "saving"}
					onClick={async () => {
						setState("saving");
						setState((await save(text)) ? "saved" : "");
					}}
					type="button"
				>
					Save
				</button>
			</div>
		</section>
	);
}

/** Settings -> Projects: standing instructions for every repository worked in plus Scratch. */
export function ProjectsPage({ projects }: { readonly projects: readonly string[] }) {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	if (admin.data === undefined || admin.plain === undefined) {
		return (
			<SettingsPage lede="" title="Projects">
				<p className={styles.none}>{admin.wait}</p>
			</SettingsPage>
		);
	}
	const plain = admin.plain;
	const saved = admin.data.projects;
	const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	const names = [...new Set([...projects, ...saved.map((one) => one.repository)].filter((name) => name !== "")), ""];
	const save = async (repository: string, instructions: string) =>
		(await action.run((ctx) => plain.saveProject({ repository, instructions }, ctx))).kind === "done";

	return (
		<SettingsPage
			lede="A project is a repository. What you write here is given to every task in it, quick or built, besides its goal."
			title="Projects"
		>
			{names.map((repository) => (
				<InstructionsEditor
					key={repository}
					repository={repository}
					save={(text) => save(repository, text)}
					saved={saved.find((one) => same(one.repository, repository))?.instructions ?? ""}
				/>
			))}
			<ErrorLine text={action.error} />
		</SettingsPage>
	);
}

/** Standing instructions panel inside a project's own page sidebar. */
export function ProjectInstructions({ repository }: { readonly repository: string }) {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	if (admin.data === undefined || admin.plain === undefined) {
		return admin.wait ? <p className={styles.none}>{admin.wait}</p> : null;
	}
	const plain = admin.plain;
	const saved =
		admin.data.projects.find((one) => one.repository.toLowerCase() === repository.toLowerCase())?.instructions ?? "";

	return (
		<>
			<InstructionsEditor
				bare
				key={repository}
				repository={repository}
				save={async (instructions) =>
					(await action.run((ctx) => plain.saveProject({ repository, instructions }, ctx))).kind === "done"
				}
				saved={saved}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}
