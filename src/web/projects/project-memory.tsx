// What the project remembers, in its Context: each note a row that unfolds, written over or deleted in place, and
// whether its agents may add notes of their own.

import { Button, Field } from "@earendil-works/elanor-react";
import { AddIcon, SearchField, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useRef, useState } from "react";
import { ago } from "../../domain/readable.ts";
import { messages } from "../../messages.ts";
import { NOTE_BODY, NOTE_TITLE, NOTES_MAX, type Note } from "../../project-contract.ts";
import styles from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import context from "./project-context.module.css";
import { SwitchRow } from "./project-form.tsx";
import css from "./project-memory.module.css";
import { Refused } from "./refused.tsx";
import { type Project, type Thread, useActionOn } from "./use-projects.ts";
import { useSaved } from "./use-saved.ts";

/** With more notes than this, a field to find one. */
const FIND_FROM = 8;
/** The count of what is written shows from here on. */
const COUNT_FROM = NOTE_BODY - 1_000;

/** Asked to be shown from elsewhere on the page, with the note of `title` unfolded. A new object each time. */
export type MemoryAsked = { readonly title: string | undefined };

/** A note's two fields: a new one, or `note` written over. */
function NoteForm({
	note,
	project,
	close,
}: {
	readonly note?: Note;
	readonly project: Project;
	readonly close: () => void;
}) {
	const action = useActionOn(project.held);
	const bodyId = useId();
	const [title, setTitle] = useState(note?.title ?? "");
	const [body, setBody] = useState(note?.body ?? "");
	const { edit } = project;
	const length = body.trim().length;
	const unchanged = title.trim() === (note?.title ?? "") && body.trim() === (note?.body ?? "");
	const valid = title.trim() !== "" && length <= NOTE_BODY;
	const save = async () => {
		if (edit === undefined || !valid) return;
		if (unchanged) return close();
		const given = { ...(note === undefined ? {} : { id: note.id }), title: title.trim(), body: body.trim() };
		if ((await action.run((ctx) => edit.remember(given, ctx))).kind === "done") close();
	};
	return (
		<form
			className={css.form}
			data-rocket-note-form={note?.id ?? ""}
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing) return;
				// Escape leaves only what is unchanged: it never throws words away.
				if (event.key === "Escape" && unchanged) close();
				else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
				else return;
				event.preventDefault();
			}}
			onSubmit={(event) => {
				event.preventDefault();
				void save();
			}}
		>
			<Field.Root className={css.noteField}>
				<Field.Label>Title</Field.Label>
				<Field.Control
					autoComplete="off"
					autoFocus
					className={css.field}
					data-rocket-note-title=""
					maxLength={NOTE_TITLE}
					onChange={(event) => setTitle(event.currentTarget.value)}
					placeholder="The fact itself, in one line"
					value={title}
				/>
			</Field.Root>
			<Field.Root className={css.noteField}>
				<Field.Label htmlFor={bodyId}>Details</Field.Label>
				<GrowingTextarea
					className={context.write}
					data-rocket-note-body=""
					id={bodyId}
					onChange={(event) => setBody(event.currentTarget.value)}
					placeholder="Details, if it needs any"
					rows={3}
					value={body}
				/>
			</Field.Root>
			<div className={context.actions}>
				{length >= COUNT_FROM ? (
					<span className={length > NOTE_BODY ? context.over : context.count}>
						{length.toLocaleString("en")} of {NOTE_BODY.toLocaleString("en")}
					</span>
				) : null}
				<Button className={styles.quiet} hierarchy="tertiary" onClick={close}>
					Cancel
				</Button>
				<Button
					className={styles.primary}
					data-rocket-note-save=""
					disabled={!valid}
					hierarchy="primary"
					pending={action.pending}
					type="submit"
				>
					Save
				</Button>
			</div>
			<Refused text={action.error} />
		</form>
	);
}

/** Who wrote a note: its person, the coordinator, or the thread, which opens. */
function Author({
	note,
	threads,
	openThread,
}: {
	readonly note: Note;
	readonly threads: readonly Thread[] | undefined;
	readonly openThread: (thread: string) => void;
}) {
	if (note.by !== "thread") return <span>{note.by === "person" ? "You" : "Coordinator"}</span>;
	const thread = threads?.find((one) => one.id === note.from);
	if (thread === undefined) return <span>A thread</span>;
	return (
		<button
			className={css.author}
			data-rocket-note-thread={thread.id}
			onClick={() => openThread(thread.id)}
			title="Open this thread"
			type="button"
		>
			{thread.title}
		</button>
	);
}

function NoteRow({
	note,
	project,
	threads,
	open,
	toggle,
	openThread,
	deleted,
}: {
	readonly note: Note;
	readonly project: Project;
	readonly threads: readonly Thread[] | undefined;
	readonly open: boolean;
	readonly toggle: () => void;
	readonly openThread: (thread: string) => void;
	deleted: (id: string) => void;
}) {
	const action = useActionOn(project.held);
	const [doing, setDoing] = useState<"" | "editing" | "deleting">("");
	const id = useId();
	const { edit } = project;
	if (doing === "editing")
		return (
			<li className={css.note} data-rocket-note={note.id}>
				<NoteForm close={() => setDoing("")} note={note} project={project} />
			</li>
		);
	return (
		<li className={css.note} data-open={open ? "" : undefined} data-rocket-note={note.id}>
			<div className={css.head}>
				<button
					aria-controls={id}
					aria-expanded={open}
					className={css.title}
					data-rocket-note-open=""
					onClick={() => {
						setDoing("");
						toggle();
					}}
					type="button"
				>
					{note.title}
				</button>
				<span className={css.about} data-rocket-note-about="">
					<Author note={note} openThread={openThread} threads={threads} />
					<span className={css.age}>{` · ${ago(note.at)}`}</span>
				</span>
			</div>
			{open ? (
				<div className={css.body} id={id}>
					{note.body === "" ? (
						<p className={css.none}>The title says it all: there are no details.</p>
					) : (
						<p data-rocket-note-text="" data-selectable="">
							{note.body}
						</p>
					)}
					{edit === undefined ? null : doing === "deleting" ? (
						<div className={css.acts}>
							<span role="alert">Delete this note?</span>
							<button
								// biome-ignore lint/a11y/noAutofocus: a question just asked, with the safe answer ready
								autoFocus
								key="keep"
								onClick={() => setDoing("")}
								onKeyDown={(event) => {
									if (event.key === "Escape") setDoing("");
								}}
								type="button"
							>
								Keep it
							</button>
							<Button
								className={css.danger}
								data-rocket-note-delete-sure=""
								hierarchy="secondary"
								onClick={() =>
									void action
										.run((ctx) => edit.forget({ id: note.id }, ctx))
										.then((done) => {
											if (done.kind === "done") deleted(note.id);
										})
								}
								pending={action.pending}
								semantic="negative"
							>
								Delete
							</Button>
						</div>
					) : (
						<div className={css.acts}>
							<button data-rocket-note-edit="" onClick={() => setDoing("editing")} type="button">
								Edit
							</button>
							<button data-rocket-note-delete="" onClick={() => setDoing("deleting")} type="button">
								Delete
							</button>
						</div>
					)}
					<Refused text={action.error} />
				</div>
			) : null}
		</li>
	);
}

export function Memory({
	project,
	threads,
	openThread,
	asked,
}: {
	readonly project: Project;
	readonly threads: readonly Thread[] | undefined;
	readonly openThread: (thread: string) => void;
	readonly asked: MemoryAsked | undefined;
}) {
	const { edit, notes, held } = project;
	const { t } = useMessages(messages);
	const auto = useSaved(
		project.autoMemory,
		held,
		edit === undefined ? undefined : (autoMemory, ctx) => edit.tune({ autoMemory }, ctx),
	);
	const section = useRef<HTMLElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	const focusAfter = useFocusAfterRemoval(notes.map((one) => one.id).join("|"));
	const [open, setOpen] = useState<string | undefined>(undefined);
	const [adding, setAdding] = useState(false);
	const [search, setSearch] = useState("");

	const latest = useRef(notes);
	latest.current = notes;
	useEffect(() => {
		if (asked === undefined) return;
		const note = latest.current.findLast((one) => one.title === asked.title);
		setSearch("");
		if (note !== undefined) setOpen(note.id);
		section.current?.scrollIntoView({ block: "start" });
	}, [asked]);

	const wanted = notes.length > FIND_FROM ? search.trim().toLowerCase() : "";
	const found = [...notes]
		.reverse()
		.filter((one) => wanted === "" || `${one.title}\n${one.body}`.toLowerCase().includes(wanted));
	return (
		<section className={context.part} data-rocket-context="memory" ref={section}>
			<header>
				<h3 ref={heading} tabIndex={-1}>
					Memory
					{notes.length > 0 ? <span className={css.count}> · {notes.length}</span> : null}
				</h3>
			</header>
			{edit === undefined ? null : (
				<div className={css.auto}>
					<SwitchRow
						about={
							auto.value
								? "They keep what later threads should know. You can edit or delete any of it."
								: "Only you write notes. The agents still read them."
						}
						label="Agents add notes themselves"
						name="autoMemory"
						on={auto.value}
						set={auto.set}
					/>
					<Refused text={auto.error} />
				</div>
			)}
			{notes.length === 0 ? (
				<p className={context.hint} data-rocket-memory-empty="">
					What every later thread should know, such as how you deploy or what you once corrected, is kept here.
				</p>
			) : null}
			{notes.length > FIND_FROM ? (
				<div className={`${styles.searchField} ${css.search}`}>
					<SearchField
						autoFocus={false}
						clearLabel={t("clearSearch")}
						data={{ "data-rocket-note-search": "" }}
						onChange={setSearch}
						placeholder="Search the notes"
						value={search}
					/>
				</div>
			) : null}
			{notes.length > 0 && found.length === 0 ? (
				<p className={context.hint}>No note matches “{search.trim()}”.</p>
			) : null}
			{found.length > 0 ? (
				<ul className={css.notes}>
					{found.map((note) => (
						<NoteRow
							key={note.id}
							deleted={(id) => {
								const next = found[found.findIndex((one) => one.id === id) + 1];
								focusAfter(`[data-rocket-note="${id}"]`, () =>
									next === undefined
										? heading.current
										: document.querySelector<HTMLElement>(
												`[data-rocket-note="${next.id}"] [data-rocket-note-open]`,
											),
								);
							}}
							note={note}
							open={open === note.id}
							openThread={openThread}
							project={project}
							threads={threads}
							toggle={() => setOpen(open === note.id ? undefined : note.id)}
						/>
					))}
				</ul>
			) : null}
			{edit === undefined ? null : notes.length >= NOTES_MAX ? (
				<p className={context.hint}>The memory is full: delete a note to add another.</p>
			) : adding ? (
				<NoteForm close={() => setAdding(false)} project={project} />
			) : (
				<button className={context.add} data-rocket-note-add="" onClick={() => setAdding(true)} type="button">
					<AddIcon />
					Add a note
				</button>
			)}
		</section>
	);
}
