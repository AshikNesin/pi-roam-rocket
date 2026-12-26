// What the project's sessions are given, beside its chat: its instructions, what it remembers, its repositories, and the
// reports its research threads wrote.

import { AddIcon, CloseSmallIcon, EditIcon, ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useState } from "react";
import { threadLine } from "../../domain/project.ts";
import { ago, repositoryOf } from "../../domain/task-view.ts";
import { INSTRUCTIONS_MAX, REPOSITORIES_MAX } from "../../project-contract.ts";
import styles from "../app.module.css";
import { Avatar } from "../components/avatar.tsx";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { RepoPicker } from "../components/repo-picker.tsx";
import css from "./project-context.module.css";
import { Memory, type MemoryAsked } from "./project-memory.tsx";
import { type Project, type Thread, useActionOn } from "./use-projects.ts";

/** The count of what is written shows from here on. */
const COUNT_FROM = INSTRUCTIONS_MAX - 2_000;

function Instructions({ project }: { readonly project: Project }) {
	const action = useActionOn(project.held);
	const { edit, instructions } = project;
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const length = draft?.trim().length ?? 0;
	const save = async () => {
		if (edit === undefined || draft === undefined || length > INSTRUCTIONS_MAX) return;
		if (draft.trim() !== instructions) {
			const saved = await action.run((ctx) => edit.configure({ instructions: draft }, ctx));
			if (saved.kind !== "done") return;
		}
		setDraft(undefined);
	};
	return (
		<section className={css.part} data-rocket-context="instructions">
			<header>
				<h3>Instructions</h3>
				{edit !== undefined && draft === undefined && instructions !== "" ? (
					<button
						aria-label="Edit the instructions"
						className={styles.navIcon}
						data-rocket-instructions-edit=""
						onClick={() => setDraft(instructions)}
						title="Edit"
						type="button"
					>
						<EditIcon />
					</button>
				) : null}
			</header>
			{draft !== undefined ? (
				<>
					<GrowingTextarea
						aria-label="Instructions"
						autoFocus
						className={css.write}
						data-rocket-instructions-text=""
						onChange={(event) => setDraft(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.nativeEvent.isComposing) return;
							// Escape leaves only what is unchanged: it never throws words away.
							if (event.key === "Escape" && draft.trim() === instructions) setDraft(undefined);
							else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
							else return;
							event.preventDefault();
						}}
						placeholder="How to run and test it, conventions to keep, what to leave alone."
						rows={6}
						value={draft}
					/>
					<div className={css.actions}>
						{length >= COUNT_FROM ? (
							<span
								className={length > INSTRUCTIONS_MAX ? css.over : css.count}
								data-rocket-instructions-count={length}
							>
								{length.toLocaleString("en")} of {INSTRUCTIONS_MAX.toLocaleString("en")}
							</span>
						) : null}
						<button className={styles.quiet} onClick={() => setDraft(undefined)} type="button">
							Cancel
						</button>
						<button
							className={styles.primary}
							data-rocket-instructions-save=""
							disabled={action.pending || length > INSTRUCTIONS_MAX}
							onClick={() => void save()}
							type="button"
						>
							{action.pending ? "Saving…" : "Save"}
						</button>
					</div>
				</>
			) : instructions !== "" ? (
				<p className={css.text} data-rocket-instructions="">
					{instructions}
				</p>
			) : (
				<>
					<p className={css.hint}>Given to the coordinator and to every thread, on top of what you ask.</p>
					{edit !== undefined ? (
						<button
							className={css.add}
							data-rocket-instructions-edit=""
							onClick={() => setDraft("")}
							type="button"
						>
							<AddIcon />
							Add instructions
						</button>
					) : null}
				</>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

function Repositories({ project }: { readonly project: Project }) {
	const action = useActionOn(project.held);
	const { edit, repositories } = project;
	const [adding, setAdding] = useState<string | undefined>(undefined);
	const [wrong, setWrong] = useState("");
	const set = (next: readonly string[]) =>
		edit === undefined ? undefined : action.run((ctx) => edit.configure({ repositories: next as string[] }, ctx));
	const add = async (given: string) => {
		const repository = repositoryOf(given);
		if (repository === undefined) return setWrong("Write it as owner/name.");
		if (repositories.some((one) => one.toLowerCase() === repository.toLowerCase()))
			return setWrong(`${repository} is here already.`);
		setWrong("");
		if ((await set([...repositories, repository]))?.kind === "done") setAdding(undefined);
	};
	const stop = () => {
		setAdding(undefined);
		setWrong("");
	};
	return (
		<section className={css.part} data-rocket-context="repositories">
			<header>
				<h3>Repositories</h3>
			</header>
			{repositories.length === 0 ? (
				<p className={css.hint}>None. Threads here work without a repository unless you name one.</p>
			) : (
				<ul className={css.rows}>
					{repositories.map((repository, at) => (
						<li data-rocket-project-repository={repository} key={repository}>
							<Avatar repository={repository} />
							<a
								href={`https://github.com/${repository}`}
								rel="noreferrer"
								target="_blank"
								title="Open on GitHub"
							>
								{repository}
							</a>
							{at === 0 ? (
								<span className={css.primary}>Primary</span>
							) : edit !== undefined ? (
								<button
									className={css.act}
									data-rocket-repository-primary={repository}
									disabled={action.pending}
									onClick={() => void set([repository, ...repositories.filter((one) => one !== repository)])}
									title="New threads work here unless they name another"
									type="button"
								>
									Make primary
								</button>
							) : null}
							{edit !== undefined ? (
								<button
									aria-label={`Remove ${repository}`}
									className={`${css.act} ${css.remove}`}
									data-rocket-repository-remove={repository}
									disabled={action.pending}
									onClick={() => void set(repositories.filter((one) => one !== repository))}
									title="Remove from the project"
									type="button"
								>
									<CloseSmallIcon />
								</button>
							) : null}
						</li>
					))}
				</ul>
			)}
			{edit === undefined || repositories.length >= REPOSITORIES_MAX ? null : adding === undefined ? (
				<button className={css.add} data-rocket-repository-add="" onClick={() => setAdding("")} type="button">
					<AddIcon />
					Add a repository
				</button>
			) : (
				// biome-ignore lint/a11y/noStaticElementInteractions: no control of its own; Escape in its field closes it
				<div
					className={css.picking}
					onKeyDown={(event: KeyboardEvent) => {
						if (event.key === "Escape" && !event.defaultPrevented) stop();
					}}
				>
					<RepoPicker
						className={css.field}
						known={[]}
						name="repository-pick"
						onChange={(value) => {
							setAdding(value);
							setWrong("");
						}}
						onEnter={(event) => {
							event.preventDefault();
							void add(adding);
						}}
						onPick={(repository) => void add(repository)}
						placeholder="owner/name"
						value={adding}
					/>
					<button
						className={styles.quiet}
						data-rocket-repository-save=""
						disabled={action.pending || adding.trim() === ""}
						onClick={() => void add(adding)}
						type="button"
					>
						Add
					</button>
					<button aria-label="Don't add one" className={styles.navIcon} onClick={stop} type="button">
						<CloseSmallIcon />
					</button>
				</div>
			)}
			{wrong !== "" ? <p className={css.wrong}>{wrong}</p> : null}
			<ErrorLine text={action.error} />
		</section>
	);
}

function Reports({
	threads,
	open,
}: {
	readonly threads: readonly Thread[] | undefined;
	readonly open: (thread: string) => void;
}) {
	const reports = threads?.filter((one) => one.type === "research" && one.report !== "" && one.status !== "working");
	return (
		<section className={css.part} data-rocket-context="reports">
			<header>
				<h3>Reports</h3>
			</header>
			{reports === undefined ? (
				<p className={css.hint}>Reading the reports…</p>
			) : reports.length === 0 ? (
				<p className={css.hint}>What research threads find out is kept here.</p>
			) : (
				<div className={css.reports}>
					{reports.map((thread) => (
						<button
							data-rocket-report-open={thread.id}
							key={thread.id}
							onClick={() => open(thread.id)}
							type="button"
						>
							<span className={css.reportTop}>
								<span>{thread.title}</span>
								<span className={styles.age}>{ago(thread.updatedAt)}</span>
							</span>
							<small>{threadLine(thread)}</small>
						</button>
					))}
				</div>
			)}
		</section>
	);
}

export function ProjectContext({
	project,
	threads,
	open,
	memory,
}: {
	readonly project: Project;
	readonly threads: readonly Thread[] | undefined;
	readonly open: (thread: string) => void;
	/** Its memory was asked for: it is scrolled to. */
	readonly memory: MemoryAsked | undefined;
}) {
	return (
		<div className={css.context} data-rocket-project-context="">
			<Instructions project={project} />
			<Memory asked={memory} openThread={open} project={project} threads={threads} />
			<Repositories project={project} />
			<Reports open={open} threads={threads} />
		</div>
	);
}
