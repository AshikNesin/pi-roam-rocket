// A project's page: its chat with the coordinator, and beside it a pane with its threads, what they are given, and the
// project's settings. A thread opens in the pane, or over the whole page. Where the page is narrow the pane covers the chat instead.

import { SegmentedControl } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	DockToRightIcon,
	ErrorLine,
	type OnPiece,
	OpenInFullIcon,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, StepsPane } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import type { Go, Screen, ThreadTab } from "../route.ts";
import { ProjectChatContext } from "./project-chat.tsx";
import { ProjectContext } from "./project-context.tsx";
import { Conversation } from "./project-conversation.tsx";
import { ProjectHead } from "./project-head.tsx";
import { ProjectIcon } from "./project-icon.tsx";
import type { MemoryAsked } from "./project-memory.tsx";
import { ProjectSettings } from "./project-settings.tsx";
import { type OpenSide, SidePane, type SidePart, type SideRequest } from "./project-side.tsx";
import css from "./project-view.module.css";
import { ThreadList } from "./thread-list.tsx";
import { ThreadView } from "./thread-view.tsx";
import { type Project, useActionOn, useProject, useThreads } from "./use-projects.ts";

/** A page narrower than this has no room for the chat and the pane side by side. */
const SIDE_BY_SIDE = 720;

const TABS = { threads: "Threads", context: "Context", settings: "Settings" } as const;
type Tab = keyof typeof TABS;

/** Whether the pane shows, kept on this device. */
const PANE_KEY = "rocket.project-pane";
const paneKept = (): boolean => {
	try {
		return localStorage.getItem(PANE_KEY) !== "hidden";
	} catch {
		return true;
	}
};
const keepPane = (shown: boolean) => {
	try {
		localStorage.setItem(PANE_KEY, shown ? "shown" : "hidden");
	} catch {
		// Storage is off: it is remembered for this visit only.
	}
};

function useNarrow(page: RefObject<HTMLElement | null>): boolean {
	const [narrow, setNarrow] = useState(false);
	useLayoutEffect(() => {
		const element = page.current;
		if (element === null) return;
		const read = () => setNarrow(element.clientWidth < SIDE_BY_SIDE);
		read();
		const watch = new ResizeObserver(read);
		watch.observe(element);
		return () => watch.disconnect();
	}, [page]);
	return narrow;
}

/** `OpenInFullIcon` turned inward: Pi Roam has none. */
const CloseFullIcon = () => (
	<svg aria-hidden="true" viewBox="0 -960 960 960">
		<path d="m136-80-56-56 264-264H160v-80h320v320h-80v-184L136-80Zm344-400v-320h80v184l264-264 56 56-264 264h184v80H480Z" />
	</svg>
);

type Starter = { readonly label: string; readonly prompt: string };

const STARTERS: readonly Starter[] = [
	{
		label: "What's in this repository?",
		prompt: "What's in this repository? Say in short what it does, how it is laid out, and how to run and test it.",
	},
	{
		label: "Find something worth fixing",
		prompt:
			"Look through the repository for something worth fixing: a bug, a missing test, a confusing part. Tell me what you found before you change anything.",
	},
	{
		label: "Plan a feature",
		prompt:
			"Help me plan a feature. Ask me what I want first, then say how you would build it and which threads you would start.",
	},
];
const STARTERS_WITHOUT: readonly Starter[] = [
	{ label: "What can you do here?", prompt: "What can you do for me in this project, and how do threads work?" },
	{
		label: "Look into something",
		prompt: "I want you to look into something. Ask me what, then start a research thread.",
	},
	{
		label: "Plan some work",
		prompt: "Help me plan some work. Ask me what I want first, then say how you would split it up.",
	},
];

/** What stands in the chat before anything is said: what this is, and three ways to begin. */
function Greeting({ project }: { readonly project: Project }) {
	const action = useActionOn(project.held);
	const [sent, setSent] = useState(false);
	const { edit, repositories } = project;
	const say = async (text: string) => {
		if (edit === undefined) return;
		setSent(true);
		if ((await action.run((ctx) => edit.say({ text }, ctx))).kind !== "done") setSent(false);
	};
	if (sent && action.error === undefined) return null;
	return (
		<div className={css.greeting} data-rocket-greeting="">
			<ProjectIcon color={project.color} icon={project.icon} size="large" />
			<h2>What should we work on?</h2>
			<p>
				Ask {repositories[0] !== undefined ? <>about {repositories[0]}</> : "a question"}, or hand over a piece of
				work. A thread does it in the background, and you hear back here.
			</p>
			{edit !== undefined ? (
				<div className={css.starters}>
					{(repositories.length > 0 ? STARTERS : STARTERS_WITHOUT).map((one) => (
						<button
							data-rocket-starter={one.label}
							key={one.label}
							onClick={() => void say(one.prompt)}
							title={one.prompt}
							type="button"
						>
							{one.label}
						</button>
					))}
				</div>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}

function Opened({
	project,
	place,
	screen,
	go,
}: {
	readonly project: Project;
	readonly place: WorkspaceId;
	readonly screen: Screen;
	readonly go: Go;
}) {
	const { space, coordinator, problem } = project;
	const threads = useThreads(space);
	const page = useRef<HTMLDivElement>(null);
	const under = useRef<HTMLDivElement>(null);
	const savedScroll = useRef<readonly { readonly el: HTMLElement; readonly top: number; readonly left: number }[]>([]);
	const narrow = useNarrow(page);
	const area = useId();
	const registeredParts = useRegistry(SessionParts);
	const sideParts = useMemo(
		() => (registeredParts ?? []).filter((part): part is SidePart => part.slot === "side"),
		[registeredParts],
	);
	const threadId = screen.thread;
	const { edit } = project;
	const [picked, setPicked] = useState<Tab>("threads");
	const tab = picked === "settings" && edit === undefined ? "threads" : picked;
	const [memory, setMemory] = useState<MemoryAsked | undefined>(undefined);
	const [beside, setBeside] = useState(paneKept);
	// Over the chat it is a visit, not a choice to keep.
	const [over, setOver] = useState(false);
	const [wide, setWide] = useState(false);
	const [sideView, setSideView] = useState<OpenSide | undefined>(undefined);
	const shown = threadId !== undefined || sideView !== undefined || (narrow ? over : beside);

	const at = useCallback(
		(thread?: string, tab?: ThreadTab) =>
			go({
				view: "projects",
				space,
				...(thread !== undefined ? { thread, ...(tab !== undefined ? { tab } : {}) } : {}),
			}),
		[go, space],
	);
	// A thread opened with the pane hidden shows it: Back is then to the list, not to nothing.
	useEffect(() => {
		if (threadId !== undefined) setBeside(true);
	}, [threadId]);
	useEffect(() => {
		if (threadId === undefined && sideView === undefined) setWide(false);
	}, [threadId, sideView]);
	useEffect(() => {
		if (threadId !== undefined) setOver(true);
		else if (!narrow) setOver(false);
	}, [threadId, narrow]);
	// Switching or leaving a thread closes any side view open in the pane.
	const [seenThread, setSeenThread] = useState(threadId);
	if (seenThread !== threadId) {
		setSeenThread(threadId);
		if (sideView !== undefined) setSideView(undefined);
	}

	// Snapshot scrollable descendants before hiding the underlying pane body so Back returns to the same position.
	const snapshotScroll = useCallback(() => {
		const root = under.current;
		if (root === null) return;
		const kept: { readonly el: HTMLElement; readonly top: number; readonly left: number }[] = [];
		for (const el of root.querySelectorAll<HTMLElement>("*")) {
			if (el.scrollTop > 0 || el.scrollLeft > 0) kept.push({ el, top: el.scrollTop, left: el.scrollLeft });
		}
		savedScroll.current = kept;
	}, []);

	useLayoutEffect(() => {
		if (sideView !== undefined || savedScroll.current.length === 0) return;
		const toRestore = savedScroll.current;
		savedScroll.current = [];
		for (const { el, top, left } of toRestore) {
			if (!el.isConnected) continue;
			el.scrollTop = top;
			el.scrollLeft = left;
		}
	}, [sideView]);

	const sideLatest = useRef({ sideParts, sideView, snapshotScroll });
	sideLatest.current = { sideParts, sideView, snapshotScroll };

	const openSideFrom = useCallback((request: SideRequest, from: "coordinator" | "thread" | "side") => {
		const { sideParts: entries, sideView: current, snapshotScroll: capture } = sideLatest.current;
		if (request.kind === "part") {
			const entry = entries.find((one) => one.part === request.part);
			if (entry === undefined) return;
			const piece = request.value === undefined ? [] : entry.pieceOf(request.value);
			// Pressing the same steps line again closes the open steps view.
			if (
				current !== undefined &&
				current.kind === "part" &&
				request.part === StepsPane.part &&
				current.part === StepsPane.part &&
				current.session === request.session &&
				current.piece[0] === piece[0] &&
				current.piece[1] === piece[1] &&
				(piece[2] === undefined || current.piece[2] === piece[2])
			) {
				setSideView(undefined);
				return;
			}
			if (current === undefined) capture();
			setSideView({
				kind: "part",
				session: request.session,
				conversation: request.conversation,
				part: request.part,
				piece,
				from: from === "side" ? (current?.from ?? "coordinator") : from,
			});
			return;
		}
		if (current === undefined) capture();
		setSideView({
			kind: "thing",
			session: request.session,
			conversation: request.conversation,
			thing: request.thing,
			piece: [],
			from: from === "side" ? (current?.from ?? "coordinator") : from,
		});
	}, []);

	const openFromCoordinator = useCallback(
		(request: SideRequest) => openSideFrom(request, "coordinator"),
		[openSideFrom],
	);
	const openFromThread = useCallback((request: SideRequest) => openSideFrom(request, "thread"), [openSideFrom]);
	const openFromSide = useCallback((request: SideRequest) => openSideFrom(request, "side"), [openSideFrom]);
	const closeSide = useCallback(() => setSideView(undefined), []);
	const updateSidePiece = useCallback<OnPiece>((piece) => {
		setSideView((current) => (current === undefined ? undefined : { ...current, piece }));
	}, []);

	const show = (next: boolean) => {
		if (!next) setSideView(undefined);
		if (narrow) setOver(next);
		else {
			setBeside(next);
			keepPane(next);
		}
		if (!next && threadId !== undefined) at();
	};
	const showTab = useCallback(
		(next: Tab, asked?: MemoryAsked) => {
			setSideView(undefined);
			setPicked(next);
			setMemory(asked);
			if (threadId !== undefined) at();
		},
		[at, threadId],
	);
	const openThread = useCallback(
		(thread: string) => {
			setSideView(undefined);
			setPicked("threads");
			at(thread);
		},
		[at],
	);
	/** Shows a tab from the chat, where the pane may be hidden. */
	const openTab = useCallback(
		(next: Tab, asked?: MemoryAsked) => {
			showTab(next, asked);
			if (narrow) setOver(true);
			else setBeside(true);
		},
		[showTab, narrow],
	);
	const openMemory = useCallback((title?: string) => openTab("context", { title }), [openTab]);
	const chat = useMemo(
		() => ({ project, threads, openThread, openMemory }),
		[project, threads, openThread, openMemory],
	);
	const thread = threads?.find((one) => one.id === threadId);
	const covered = shown && (narrow || (wide && (threadId !== undefined || sideView !== undefined)));
	const left = () => go({ view: "projects" });
	const needs = threads?.filter((one) => one.status === "needs").length ?? 0;
	const sideEntry = sideView?.kind === "part" ? sideParts.find((one) => one.part === sideView.part) : undefined;

	return (
		<ProjectChatContext.Provider value={chat}>
			<div className={css.page} data-covered={covered ? "" : undefined} data-rocket-project-view={space} ref={page}>
				<section aria-label="Chat" className={css.chat} data-rocket-coordinator={coordinator} hidden={covered}>
					<ProjectHead
						left={left}
						openSettings={edit === undefined ? undefined : () => openTab("settings")}
						paneShown={shown}
						place={place}
						project={project}
						togglePane={() => show(true)}
					/>
					{problem !== "" ? (
						<div className={css.problem} data-rocket-project-problem="">
							<strong>{coordinator === "" ? "This project could not be set up" : "Something went wrong"}</strong>
							<ErrorLine text={problem} />
						</div>
					) : null}
					{coordinator !== "" ? (
						<>
							<Conversation
								area={area}
								closed="This chat is private to the person who made the project."
								key={coordinator}
								onCloseSide={closeSide}
								onOpenSide={openFromCoordinator}
								session={coordinator as SessionId}
							/>
							{/* Nothing was said yet as the project knows it; the stylesheet also hides it over any message. */}
							{project.activityAt <= project.createdAt ? <Greeting project={project} /> : null}
						</>
					) : problem === "" ? (
						<div data-rocket-project-waiting="">
							<LoadingStatus className={styles.empty} label="Setting up…" />
						</div>
					) : null}
				</section>
				{shown ? (
					<aside
						aria-label="Threads and context"
						className={css.pane}
						data-rocket-project-pane={sideView !== undefined ? "side" : tab}
					>
						{sideView !== undefined ? (
							<SidePane
								area={area}
								back={closeSide}
								close={closeSide}
								closeFullIcon={<CloseFullIcon />}
								entry={sideEntry}
								narrow={narrow}
								onOpenSide={openFromSide}
								onPiece={updateSidePiece}
								toggleWide={() => setWide((was) => !was)}
								view={sideView}
								wide={wide}
							/>
						) : null}
						<div className={css.under} hidden={sideView !== undefined} ref={under}>
							<header className={css.paneHead}>
								<div className={css.tabs}>
									<SegmentedControl.Root<Tab>
										aria-label="Project pane"
										className={styles.segmented}
										density="compact"
										onValueChange={([next]) => {
											if (next !== undefined) showTab(next);
										}}
										value={[tab]}
									>
										{(Object.keys(TABS) as Tab[])
											.filter((one) => one !== "settings" || edit !== undefined)
											.map((one) => (
												<SegmentedControl.Item data-rocket-pane-tab={one} key={one} value={one}>
													{TABS[one]}
													{one === "threads" && needs > 0 ? (
														<span className={styles.pill} data-tone="warning" title={`${needs} need you`}>
															{needs}
														</span>
													) : null}
												</SegmentedControl.Item>
											))}
									</SegmentedControl.Root>
								</div>
								{threadId !== undefined && !narrow ? (
									<button
										aria-label={wide ? "Show the chat beside it" : "Give it the whole width"}
										aria-pressed={wide}
										className={styles.navIcon}
										data-rocket-thread-expand=""
										onClick={() => setWide((was) => !was)}
										title={wide ? "Back to the side" : "Expand"}
										type="button"
									>
										{wide ? <CloseFullIcon /> : <OpenInFullIcon />}
									</button>
								) : null}
								<button
									aria-label={narrow ? "Back to the chat" : "Hide threads and context"}
									className={styles.navIcon}
									data-rocket-pane-hide=""
									onClick={() => show(false)}
									title={narrow ? "Back to the chat" : "Hide"}
									type="button"
								>
									{narrow ? <CloseIcon /> : <DockToRightIcon />}
								</button>
							</header>
							{threadId !== undefined ? (
								thread !== undefined ? (
									<ThreadView
										area={area}
										back={() => at()}
										key={thread.id}
										onCloseSide={closeSide}
										onOpenSide={openFromThread}
										primary={project.repositories[0]}
										show={(next) => at(thread.id, next)}
										shown={screen.tab}
										thread={thread}
									/>
								) : (
									<div className={css.gone}>
										{threads === undefined ? (
											<LoadingStatus label="Opening the thread…" />
										) : (
											<>
												<p>This thread isn't here any more.</p>
												<button className={styles.quiet} onClick={() => at()} type="button">
													Show all threads
												</button>
											</>
										)}
									</div>
								)
							) : tab === "threads" ? (
								<ThreadList open={openThread} threads={threads} />
							) : tab === "settings" && edit !== undefined ? (
								<ProjectSettings left={left} place={place} project={{ ...project, edit }} />
							) : (
								// Opened from here, a thread's Back leads here again.
								<ProjectContext memory={memory} open={at} project={project} threads={threads} />
							)}
						</div>
					</aside>
				) : null}
			</div>
		</ProjectChatContext.Provider>
	);
}

export function ProjectView({
	place,
	space,
	screen,
	go,
}: {
	readonly place: WorkspaceId;
	readonly space: string;
	readonly screen: Screen;
	readonly go: Go;
}) {
	const project = useProject(space as WorkspaceId);
	if (project === "loading") return <LoadingStatus className={styles.empty} label="Opening the project…" />;
	if (project === "missing")
		return (
			<div className={css.gone} data-rocket-project-missing="">
				<p>This project isn't here. It may be archived, or not shared with you.</p>
				<button className={styles.quiet} onClick={() => go({ view: "projects" })} type="button">
					Show all projects
				</button>
			</div>
		);
	return <Opened go={go} place={place} project={project} screen={screen} />;
}
