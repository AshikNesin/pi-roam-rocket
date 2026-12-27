// Threads inside the coordinator's conversation. A thread it started or wrote to is one small line, "↳ Fix the login",
// and a thread's report is the same line with its first words, what it changed and its pull request. Their state is the
// thread's own, live (`ProjectChatContext`), never the call's; without a project around them they show what they were
// given. What the project was told to remember is a line of its own, "Noted: …", which opens its memory.

import type { MessageData } from "@earendil-works/pi-roam/v1";
import {
	type CardCall,
	type EntryRendererProps,
	type ItemCall,
	type ToolCard,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useContext } from "react";
import { plain } from "../../domain/words.ts";
import { messages } from "../../messages.ts";
import type { Changes, ThreadStatus } from "../../project-contract.ts";
import { ProjectChatContext } from "./project-chat.tsx";
import css from "./thread-chips.module.css";
import { ChangesCount, MergedPath, PullLink, standOf, type ThreadStand } from "./thread-parts.tsx";
import type { Thread } from "./use-projects.ts";

/**
 * Text argument `name` of a call. A settled script keeps long arguments only as the start of their JSON: a text that
 * ended before the cut is still read from it.
 */
export function argumentOf({ args }: Pick<CardCall, "args">, name: string): string | undefined {
	if (args.kind === "object") {
		const value = args.value[name];
		return typeof value === "string" ? value : undefined;
	}
	const found = new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*")`).exec(args.text);
	try {
		return found === null ? undefined : (JSON.parse(found[1]!) as string);
	} catch {
		return undefined;
	}
}

/** The thread's id where the call keeps it: what it acted on, its live details, or its own argument. */
function idOf(call: ItemCall): string | undefined {
	for (const kept of [call.subject, call.details as { readonly thread?: unknown } | null | undefined]) {
		const id = kept?.thread;
		if (typeof id === "string" && id !== "") return id;
	}
	return argumentOf(call, "thread");
}

/** The thread a call is about: by its id, else the newest of its title (a settled script keeps no answers). */
function threadOf(call: ItemCall, threads: readonly Thread[] | undefined): Thread | undefined {
	const id = idOf(call);
	if (id !== undefined) return threads?.find((one) => one.id === id);
	const title = argumentOf(call, "title")?.trim();
	if (title === undefined) return undefined;
	return threads?.filter((one) => one.title === title).sort((a, b) => b.startedAt - a.startedAt)[0];
}

/** One thread as a line: its title and where it stands, a press opening it where something can. */
function ThreadChip({
	title,
	stand: status,
	thread,
	tip,
	lead,
}: {
	readonly title: string;
	/** `undefined` where nobody knows: the title alone. */
	readonly stand: ThreadStand | undefined;
	/** What was done to it, before its title. */
	readonly lead?: string;
	readonly thread: string | undefined;
	readonly tip?: string | undefined;
}) {
	const chat = useContext(ProjectChatContext);
	const words = (
		<>
			<svg aria-hidden="true" className={css.icon} viewBox="0 0 16 16">
				{status === "merged" ? (
					<MergedPath />
				) : status === "resolved" ? (
					<path
						d="M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2zM5.4 8.2 7.2 10l3.4-3.8"
						fill="none"
						stroke="currentColor"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="1.3"
					/>
				) : (
					<path
						d="M8 2.5a5.5 5.5 0 1 1-2.6 10.35L2.6 13.4l.6-2.7A5.5 5.5 0 0 1 8 2.5z"
						fill="none"
						stroke="currentColor"
						strokeLinejoin="round"
						strokeWidth="1.3"
					/>
				)}
			</svg>
			<span className={css.title}>{title}</span>
			{/* "Merged Fix the login" says it already. */}
			{status === "merged" && lead === "Merged" ? null : <ChipState stand={status} />}
		</>
	);
	return (
		<span className={css.line} data-rocket-chip={status ?? ""}>
			{lead === undefined ? null : <span className={css.lead}>{lead}</span>}
			{chat === undefined || thread === undefined ? (
				<span className={css.chip} title={tip}>
					{words}
				</span>
			) : (
				<button
					className={css.chip}
					data-rocket-chip-open={thread}
					onClick={() => chat.openThread(thread)}
					title={tip ?? "Open this thread"}
					type="button"
				>
					{words}
				</button>
			)}
		</span>
	);
}

function ChipState({ stand: status }: { readonly stand: ThreadStand | undefined }) {
	if (status === "working" || status === "reviewing")
		return (
			<>
				{status === "reviewing" ? <span className={css.reviewing}>In review</span> : null}
				<span aria-label="Working" className={css.working} role="img">
					<WorkingMark working />
				</span>
			</>
		);
	if (status === "merged") return <span className={css.merged}>Merged</span>;
	if (status === "done")
		return (
			<svg aria-label="Done" className={css.check} role="img" viewBox="0 0 16 16">
				<path
					d="M3.8 8.4 6.8 11.4l5.6-6.4"
					fill="none"
					stroke="currentColor"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="1.8"
				/>
			</svg>
		);
	if (status === "needs") return <span className={css.needs}>Needs you</span>;
	if (status === "stopped") return <span className={css.quiet}>Stopped</span>;
	return null;
}

function StartedThread({ call }: { readonly call: ItemCall }) {
	const thread = threadOf(call, useContext(ProjectChatContext)?.threads);
	return (
		<ThreadChip
			stand={thread && standOf(thread)}
			thread={thread?.id}
			title={thread?.title ?? argumentOf(call, "title") ?? "A new thread"}
		/>
	);
}

function ToldThread({ call }: { readonly call: ItemCall }) {
	const thread = threadOf(call, useContext(ProjectChatContext)?.threads);
	return (
		<ThreadChip
			stand={thread && standOf(thread)}
			thread={thread?.id}
			tip={argumentOf(call, "text")}
			title={thread?.title ?? "Wrote to a thread"}
		/>
	);
}

/** Whether the server did what the call asked, where that is kept: a settled script drops its calls' answers. */
function tookOf(call: ItemCall): boolean | undefined {
	for (const kept of [call.subject, call.details as { readonly ok?: unknown } | null | undefined])
		if (typeof kept?.ok === "boolean") return kept.ok;
	return undefined;
}

/**
 * What came of asking for a merge. Where the call's own answer isn't kept the thread's state is all there is, and that
 * may come from a later call: the line then says it was asked, and the thread's own state stands beside it.
 */
function MergedThread({ call }: { readonly call: ItemCall }) {
	const thread = threadOf(call, useContext(ProjectChatContext)?.threads);
	const took = tookOf(call);
	const lead =
		took === true
			? "Merged"
			: took === false || (thread !== undefined && !thread.merged)
				? "Not merged:"
				: "Asked to merge";
	return (
		<ThreadChip
			lead={lead}
			// Refused then, whatever became of it since: its state now would read as a contradiction.
			stand={took === false ? undefined : thread && standOf(thread)}
			thread={thread?.id}
			title={thread?.title ?? "a thread"}
		/>
	);
}

/** "Noted: Deploys are on Fridays": what an agent keeps for the project. A press opens it in the project's memory. */
function NotedLine({
	titles,
	refused = false,
	plain: bare = false,
}: {
	readonly titles: readonly string[];
	readonly refused?: boolean;
	/** Under a thread's report, on the edge of its words, and without the corner. */
	readonly plain?: boolean;
}) {
	const chat = useContext(ProjectChatContext);
	// Refused, or dropped since: it isn't there to be opened.
	const kept = titles.find((title) => chat?.project.notes.some((note) => note.title === title));
	const words = (
		<>
			<svg aria-hidden="true" className={css.icon} viewBox="0 0 16 16">
				<path
					d="M4.5 2.75h7v10.5L8 10.6l-3.5 2.65z"
					fill="none"
					stroke="currentColor"
					strokeLinejoin="round"
					strokeWidth="1.3"
				/>
			</svg>
			<span className={css.title}>
				{refused ? "Not noted" : "Noted"}: {titles.join("; ")}
			</span>
			{chat === undefined || kept !== undefined || refused ? null : <span className={css.quiet}>not in memory</span>}
		</>
	);
	return (
		<span className={bare ? css.under : css.line} data-rocket-noted={kept === undefined ? "gone" : "kept"}>
			{chat === undefined || kept === undefined ? (
				<span className={css.chip}>{words}</span>
			) : (
				<button
					className={css.chip}
					data-rocket-noted-open=""
					onClick={() => chat.openMemory(kept)}
					title="Open the project's memory"
					type="button"
				>
					{words}
				</button>
			)}
		</span>
	);
}

const NotedNote = ({ call }: { readonly call: ItemCall }) => (
	<NotedLine refused={tookOf(call) === false} titles={[argumentOf(call, "title")?.trim() ?? "a note"]} />
);

const named = (
	call: CardCall,
	key: "threadStarted" | "threadStarting" | "noted" | "noting",
): { readonly kind: "agent"; readonly verb: MessageData; readonly object?: string } => {
	const title = argumentOf(call, "title");
	return title === undefined
		? { kind: "agent", verb: messages.message(key, "") }
		: { kind: "agent", verb: messages.message(key, title), object: title };
};

/** The coordinator's `start-thread` call: the thread it started, as a line of its own. */
export const startedCard: ToolCard = {
	describe: (call) => named(call, "threadStarted"),
	running: (call) => named(call, "threadStarting"),
	summary: (count, place) => ({ message: messages.message("threadsStarted", count, place), count }),
	standalone: true,
	item: StartedThread,
};

/** The coordinator's `tell-thread` call: the thread it wrote to; what it wrote is the line's tooltip. */
export const toldCard: ToolCard = {
	describe: () => ({ kind: "agent", verb: messages.message("threadTold") }),
	running: () => ({ kind: "agent", verb: messages.message("threadTelling") }),
	summary: (count, place) => ({ message: messages.message("threadsTold", count, place), count }),
	standalone: true,
	item: ToldThread,
};

/** The coordinator's `merge-thread` call: the thread, and whether its pull request is merged. */
export const mergedCard: ToolCard = {
	// The call may have been refused: its words claim no more than that it was asked.
	describe: () => ({ kind: "agent", verb: messages.message("threadMergeAsked") }),
	running: () => ({ kind: "agent", verb: messages.message("threadMerging") }),
	summary: (count, place) => ({ message: messages.message("threadsMergeAsked", count, place), count }),
	standalone: true,
	item: MergedThread,
};

/** An agent's `remember` call: the title of what it noted. */
export const notedCard: ToolCard = {
	describe: (call) => named(call, "noted"),
	running: (call) => named(call, "noting"),
	summary: (count, place) => ({ message: messages.message("notesKept", count, place), count }),
	standalone: true,
	item: NotedNote,
};

/** A thread's report: its line, the start of what it said, what it changed, its pull request. */
export function ThreadReport({
	entry,
}: EntryRendererProps<{
	readonly thread: string;
	readonly title: string;
	readonly status: ThreadStatus;
	readonly summary: string;
	readonly changes: Changes;
	readonly pr: string;
	readonly merged?: boolean;
	readonly learned?: string[];
}>) {
	const { thread: id, title, status, summary, changes, pr, merged, learned } = entry.data;
	const live = useContext(ProjectChatContext)?.threads?.find((one) => one.id === id);
	const words = plain(summary)
		.replace(/\n{2,}/g, "\n")
		.replace(/^\s*[-*] /gm, "• ");
	const stand = standOf(live ?? { status, ...(merged === undefined ? {} : { merged }) });
	return (
		<div className={css.report} data-rocket-report={id}>
			<ThreadChip stand={stand} thread={live?.id} title={live?.title ?? title} />
			{words !== "" ? (
				<p className={css.words} data-selectable="">
					{words}
				</p>
			) : null}
			{changes.files > 0 || pr !== "" ? (
				<span className={css.facts}>
					<ChangesCount changes={changes} />
					{/* A later pull request of the thread's says nothing of the one this report names. */}
					<PullLink
						bare={stand === "merged"}
						pr={pr}
						status={merged === true || (live?.merged === true && live.pr === pr) ? "merged" : undefined}
					/>
				</span>
			) : null}
			{learned !== undefined && learned.length > 0 ? <NotedLine plain titles={learned} /> : null}
		</div>
	);
}
