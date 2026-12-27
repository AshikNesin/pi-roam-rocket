// The projects page: every project as a card, the pinned ones first in the person's own order. Search, sort, pin and
// archive live here; a card opens its project.

import { Button, EmptyState } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	CloseSmallIcon,
	ErrorLine,
	KeepIcon,
	KeepOffIcon,
	MoreHorizIcon,
	OpenInFullIcon,
	SearchIcon,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { Fragment, type ReactNode, useRef, useState } from "react";
import app from "../app.module.css";
import type { Go } from "../route.ts";
import { ProjectIcon } from "./project-icon.tsx";
import { type MenuAt, type MenuItem, ProjectMenu, pointAt, pressed } from "./project-menu.tsx";
import {
	byActivity,
	type ListedProject,
	lineParts,
	pinnedOf,
	useListedProjects,
	useNow,
	usePinned,
} from "./projects-live.tsx";
import styles from "./projects-page.module.css";
import { useActionOn, useProject, useProjects, useProjectsAt, useThreads } from "./use-projects.ts";

const SORT_KEY = "rocket.projects.sort";
const SORTS = [
	{ id: "activity", label: "Recent activity", by: byActivity },
	{ id: "name", label: "Name", by: (a, b) => a.name.localeCompare(b.name) },
	{ id: "created", label: "Created", by: (a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name) },
] as const satisfies readonly {
	readonly id: string;
	readonly label: string;
	readonly by: (a: ListedProject, b: ListedProject) => number;
}[];

const CHILDREN = ["children"] as const;

/** Why the list can't be read, `undefined` while it can (or loads): `useProjects` says only that it has none yet. */
function useProblem(place: WorkspaceId): string | undefined {
	const hold = useWorkspace(place, CHILDREN);
	if (hold.kind === "failed") return hold.error;
	if (hold.kind === "unavailable") return "You can't see the projects here.";
	// Read, so the hold is the one `useProjects` shares.
	if (hold.kind === "ready") void hold.held.data.children;
	return undefined;
}

function SortIcon() {
	return (
		<svg aria-hidden="true" className={styles.sortIcon} viewBox="0 0 24 24">
			<path d="M8 19V5M4 9l4-4 4 4M16 5v14M12 15l4 4 4-4" />
		</svg>
	);
}

/** One project's card. It holds its own project and threads, so a change draws this card alone. */
function Card({
	row,
	now,
	pinned,
	open,
	toggle,
	archive,
}: {
	readonly row: ListedProject;
	readonly now: number;
	readonly pinned: boolean;
	readonly open: () => void;
	readonly toggle: () => void;
	/** Undefined for one who may not. */
	readonly archive: (() => void) | undefined;
}) {
	const project = useProject(row.space);
	const threads = useThreads(row.space);
	const [menu, setMenu] = useState<MenuAt | null>(null);
	if (project === "missing") return null;
	if (project === "loading") return <Skeleton />;

	const repository = project.repositories[0];
	const items: MenuItem[] = [
		{ id: "open", label: "Open", icon: OpenInFullIcon, run: open },
		{ id: "pin", label: pinned ? "Unpin" : "Pin", icon: pinned ? KeepOffIcon : KeepIcon, run: toggle },
		...(archive === undefined ? [] : [{ id: "archive", label: "Archive", icon: ArchiveIcon, run: archive }]),
	];
	return (
		<li
			className={styles.card}
			data-menu={menu === null ? undefined : ""}
			data-rocket-project-card={row.space}
			data-rocket-project-name={row.name}
			onContextMenu={(event) => {
				event.preventDefault();
				setMenu(pointAt(event));
			}}
		>
			<button className={styles.open} data-rocket-project-open="" onClick={open} type="button">
				<ProjectIcon color={project.color} icon={project.icon} size="large" />
				<span className={styles.words}>
					<span className={styles.name} title={row.name}>
						{row.name}
					</span>
					<span className={styles.about}>
						{repository === undefined ? null : (
							<span className={styles.repository} title={project.repositories.join(", ")}>
								{repository}
							</span>
						)}
						{project.problem !== "" ? (
							<span className={styles.line} data-tone="danger" title={project.problem}>
								Couldn't be set up
							</span>
						) : (
							<span className={styles.line} data-rocket-project-line="">
								{threads === undefined
									? "\u00a0"
									: lineParts(threads, project.activityAt, now).map(({ text, tone }, index) => (
											<Fragment key={text}>
												{index === 0 ? null : " · "}
												<span data-tone={tone}>{text}</span>
											</Fragment>
										))}
							</span>
						)}
					</span>
				</span>
			</button>
			<span className={styles.actions}>
				<button
					aria-label={pinned ? `Unpin ${row.name}` : `Pin ${row.name}`}
					aria-pressed={pinned}
					className={styles.icon}
					data-rocket-project-pin=""
					onClick={toggle}
					title={pinned ? "Unpin" : "Pin"}
					type="button"
				>
					{pinned ? <KeepOffIcon /> : <KeepIcon />}
				</button>
				<button
					aria-expanded={menu !== null}
					aria-haspopup="menu"
					aria-label={`More for ${row.name}`}
					className={styles.icon}
					data-rocket-project-more=""
					onClick={(event) => setMenu(pressed(menu, event.currentTarget))}
					title="More"
					type="button"
				>
					<MoreHorizIcon />
				</button>
			</span>
			{menu === null ? null : <ProjectMenu at={menu} close={() => setMenu(null)} items={items} label={row.name} />}
		</li>
	);
}

function Skeleton() {
	return (
		<li aria-hidden="true" className={`${styles.card} ${styles.skeleton}`} data-rocket-project-skeleton="">
			<i />
			<span>
				<i />
				<i />
			</span>
		</li>
	);
}

/** A search that waits as an icon and opens into a field; left empty, it folds away again. */
function Search({ typed, setTyped }: { readonly typed: string; readonly setTyped: (typed: string) => void }) {
	const [open, setOpen] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	if (!open)
		return (
			<button
				aria-label="Search projects"
				className={app.navIcon}
				data-rocket-projects-search=""
				onClick={() => setOpen(true)}
				ref={trigger}
				title="Search projects"
				type="button"
			>
				<SearchIcon />
			</button>
		);
	const shut = () => {
		setTyped("");
		setOpen(false);
		requestAnimationFrame(() => trigger.current?.focus());
	};
	return (
		<div className={styles.search}>
			<SearchIcon />
			<input
				aria-label="Search projects"
				autoComplete="off"
				// biome-ignore lint/a11y/noAutofocus: the field opens for typing right away
				autoFocus
				data-rocket-projects-query=""
				onBlur={() => {
					if (typed.trim() === "") setOpen(false);
				}}
				onChange={(event) => setTyped(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key !== "Escape") return;
					event.preventDefault();
					shut();
				}}
				placeholder="Search projects"
				spellCheck={false}
				value={typed}
			/>
			{typed === "" ? null : (
				<button aria-label="Clear the search" className={styles.icon} onClick={shut} type="button">
					<CloseSmallIcon />
				</button>
			)}
		</div>
	);
}

export function ProjectsPage({
	place,
	go,
	make,
}: {
	readonly place: WorkspaceId;
	readonly go: Go;
	readonly make: () => void;
}) {
	const { projects, watchers } = useListedProjects(useProjects(place));
	const problem = useProblem(place);
	const at = useProjectsAt(place);
	const mayMake = at.held === undefined || at.make !== undefined;
	const pins = usePinned();
	const action = useActionOn(at.held);
	const now = useNow();
	const [typed, setTyped] = useState("");
	const [sort, setSort] = useState<(typeof SORTS)[number]>(
		() => SORTS.find((one) => one.id === localStorage.getItem(SORT_KEY)) ?? SORTS[0],
	);
	const [sorting, setSorting] = useState<MenuAt | null>(null);
	const [archived, setArchived] = useState<ListedProject | null>(null);

	const archive = at.archive;
	const putAway = async (row: ListedProject) => {
		if (archive === undefined) return;
		if ((await action.run((ctx) => archive(row.space, ctx))).kind === "done") setArchived(row);
	};
	const bringBack = at.held?.can.move;
	const undo = async (row: ListedProject) => {
		if (bringBack === undefined) return;
		const back = await action.run((ctx) =>
			bringBack.archiveWorkspace({ workspace: row.space, archived: false }, ctx),
		);
		if (back.kind === "done") setArchived(null);
	};

	const words = typed.toLowerCase().split(/\s+/);
	const found = projects?.filter((row) => {
		const hay = `${row.name} ${row.repositories}`.toLowerCase();
		return words.every((word) => hay.includes(word));
	});
	const pinned = pinnedOf(found ?? [], pins.pins);
	const others = (found ?? []).filter((row) => !pins.pins.includes(row.space)).sort(sort.by);

	const grid = (rows: readonly ListedProject[]) => (
		<ul className={styles.grid}>
			{rows.map((row) => (
				<Card
					archive={archive === undefined ? undefined : () => void putAway(row)}
					key={row.space}
					now={now}
					open={() => go({ view: "projects", space: row.space })}
					pinned={pins.pins.includes(row.space)}
					row={row}
					toggle={() => pins.toggle(row.space)}
				/>
			))}
		</ul>
	);
	const newProject = (
		<button className={`${app.primary} ${styles.new}`} data-rocket-make-project="" onClick={make} type="button">
			New project
		</button>
	);

	let body: ReactNode;
	if (problem !== undefined) body = <ErrorLine text={problem} />;
	else if (projects === undefined)
		body = (
			<ul aria-label="Loading projects" className={styles.grid}>
				{["a", "b", "c", "d"].map((one) => (
					<Skeleton key={one} />
				))}
			</ul>
		);
	else if (projects.length === 0)
		body = (
			<EmptyState.Root className={styles.empty} data-rocket-empty-state="" data-rocket-projects-empty="">
				<EmptyState.Illustration>
					<ProjectIcon color="gray" icon="orbit" size="large" />
				</EmptyState.Illustration>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Description>
							A project is one long conversation about related work: say what you want, and it starts threads to
							do it and tells you how they went.
						</EmptyState.Description>
					</EmptyState.Copy>
				</EmptyState.Body>
				{mayMake ? (
					<EmptyState.Actions>{newProject}</EmptyState.Actions>
				) : (
					<EmptyState.Description>Someone who can edit here can make the first one.</EmptyState.Description>
				)}
			</EmptyState.Root>
		);
	else if (found?.length === 0)
		body = (
			<p className={styles.none} data-rocket-projects-none="">
				No project matches “{typed.trim()}”.
			</p>
		);
	else
		body = (
			<>
				{pinned.length === 0 ? null : (
					<section aria-label="Pinned" data-rocket-projects-pinned="">
						<h2 className={styles.heading}>Pinned</h2>
						{grid(pinned)}
					</section>
				)}
				{others.length === 0 ? null : (
					<section aria-label="All projects" data-rocket-projects-all="">
						{pinned.length === 0 ? null : <h2 className={styles.heading}>All projects</h2>}
						{grid(others)}
					</section>
				)}
			</>
		);

	const some = projects === undefined || projects.length > 0;
	return (
		<div className={styles.page} data-rocket-projects-page="">
			{watchers}
			<header className={styles.head}>
				<h1>Projects</h1>
				{some ? (
					<>
						<Search setTyped={setTyped} typed={typed} />
						<button
							aria-expanded={sorting !== null}
							aria-haspopup="menu"
							aria-label={`Sort projects: ${sort.label}`}
							className={app.navIcon}
							data-rocket-projects-sort={sort.id}
							onClick={(event) => setSorting(pressed(sorting, event.currentTarget))}
							title={`Sort: ${sort.label}`}
							type="button"
						>
							<SortIcon />
						</button>
						{mayMake ? newProject : null}
					</>
				) : null}
				{sorting === null ? null : (
					<ProjectMenu
						at={sorting}
						close={() => setSorting(null)}
						items={SORTS.map((one) => ({
							id: one.id,
							label: one.label,
							chosen: one.id === sort.id,
							run: () => {
								localStorage.setItem(SORT_KEY, one.id);
								setSort(one);
							},
						}))}
						label="Sort projects"
					/>
				)}
			</header>
			<ErrorLine text={action.error ?? pins.error} />
			<div aria-live="polite">
				{archived === null ? null : (
					<p className={styles.archived} data-rocket-project-archived="">
						<span>“{archived.name}” is archived.</span>
						<Button
							className={app.link}
							hierarchy="tertiary"
							onClick={() => void undo(archived)}
							pending={action.pending}
						>
							Undo
						</Button>
					</p>
				)}
			</div>
			{body}
		</div>
	);
}
