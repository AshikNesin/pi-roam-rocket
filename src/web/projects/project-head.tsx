// The head over a project's chat: its mark, its name (pressed to rename it), its main repository, a pin, and a menu.

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	ConfirmPopover,
	DockToRightIcon,
	EditIcon,
	ErrorLine,
	KeepIcon,
	KeepOffIcon,
	MoreHorizIcon,
	SettingsIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import styles from "../app.module.css";
import css from "./project-head.module.css";
import { ProjectIcon } from "./project-icon.tsx";
import { type Project, useActionOn, usePins, useProjectName, useProjectsAt } from "./use-projects.ts";

type Ask = {
	readonly title: string;
	readonly text: string;
	readonly act: string;
	readonly onConfirm: (ctx: Context) => Promise<void>;
	readonly data?: Readonly<Record<`data-${string}`, string>>;
};

type Item = {
	readonly id: string;
	readonly label: string;
	readonly icon: ReactNode;
	readonly run?: () => void;
	readonly ask?: Ask;
};

/** The project's `...` menu: arrows move through it, Escape and a press elsewhere close it. */
function Menu({ items }: { readonly items: readonly Item[] }) {
	const [open, setOpen] = useState(false);
	const wrap = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!open) return;
		wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
		const outside = (event: MouseEvent) => {
			const target = event.target;
			if (wrap.current?.contains(target as Node)) return;
			if (target instanceof Element && target.closest("[data-things-confirm-popover]") !== null) return;
			setOpen(false);
		};
		document.addEventListener("mousedown", outside);
		return () => document.removeEventListener("mousedown", outside);
	}, [open]);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: no control of its own; its button and menu take the keys
		<div
			className={css.menu}
			onKeyDown={(event) => {
				if (!open) return;
				if (event.key === "Escape") {
					setOpen(false);
					trigger.current?.focus();
				} else if (event.key === "Tab") return setOpen(false);
				else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					const all = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
					const step = event.key === "ArrowDown" ? 1 : -1;
					all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
				} else return;
				event.preventDefault();
			}}
			ref={wrap}
		>
			<button
				aria-expanded={open}
				aria-haspopup="menu"
				aria-label="Project menu"
				className={styles.navIcon}
				data-rocket-project-menu=""
				onClick={() => setOpen((was) => !was)}
				ref={trigger}
				title="More"
				type="button"
			>
				<MoreHorizIcon />
			</button>
			{open ? (
				<div aria-label="Project" className={`${styles.appMenu} ${css.popup}`} role="menu">
					{items.map((item) => {
						const content = (
							<>
								<span className={styles.appMenuIcon}>{item.icon}</span>
								<span className={styles.appMenuLabel}>{item.label}</span>
							</>
						);
						return item.ask === undefined ? (
							<button
								className={styles.appMenuItem}
								data-rocket-project-do={item.id}
								key={item.id}
								onClick={() => {
									setOpen(false);
									item.run?.();
								}}
								role="menuitem"
								type="button"
							>
								{content}
							</button>
						) : (
							<ConfirmPopover
								act={item.ask.act}
								data={item.ask.data}
								key={item.id}
								onConfirm={item.ask.onConfirm}
								text={item.ask.text}
								title={item.ask.title}
								trigger={
									<button
										className={styles.appMenuItem}
										data-rocket-project-do={item.id}
										role="menuitem"
										type="button"
									>
										{content}
									</button>
								}
							/>
						);
					})}
				</div>
			) : null}
		</div>
	);
}

/** The name as a field: Enter or leaving it saves, Escape keeps the name it had. */
function NameField({
	name,
	save,
	close,
}: {
	readonly name: string;
	readonly save: (name: string) => void;
	readonly close: () => void;
}) {
	const [text, setText] = useState(name);
	const left = useRef(false);
	const leave = (keep: boolean) => {
		if (left.current) return;
		left.current = true;
		const next = text.trim();
		if (keep && next !== "" && next !== name) save(next);
		close();
	};
	return (
		<input
			aria-label="Project name"
			// biome-ignore lint/a11y/noAutofocus: it takes the place of the name just pressed
			autoFocus
			className={css.rename}
			data-rocket-project-rename=""
			maxLength={90}
			onBlur={() => leave(true)}
			onChange={(event) => setText(event.currentTarget.value)}
			onFocus={(event) => event.currentTarget.select()}
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
				event.preventDefault();
				leave(event.key === "Enter");
			}}
			size={Math.max(8, text.length)}
			value={text}
		/>
	);
}

export function ProjectHead({
	project,
	place,
	paneShown,
	togglePane,
	openSettings,
	left,
}: {
	readonly project: Project;
	readonly place: WorkspaceId;
	readonly paneShown: boolean;
	readonly togglePane: () => void;
	/** Undefined for one who may not change the project. */
	readonly openSettings: (() => void) | undefined;
	/** The project was archived: there is nothing here any more. */
	readonly left: () => void;
}) {
	const { space } = project;
	const { name, rename, held } = useProjectName(space);
	const { pins, toggle } = usePins();
	const { archive } = useProjectsAt(place);
	const naming = useActionOn(held);
	const pinning = useActionOn(undefined);
	const [renaming, setRenaming] = useState(false);
	// The new name shows while it is saved; a refusal gives the old one back.
	const [saving, setSaving] = useState<string | undefined>(undefined);
	const pinned = pins.includes(space);
	const pin = () => void pinning.run((ctx) => toggle(space, ctx));
	const primary = project.repositories[0];
	const items: Item[] = [
		...(rename !== undefined
			? [{ id: "rename", label: "Rename", icon: <EditIcon />, run: () => setRenaming(true) }]
			: []),
		{ id: "pin", label: pinned ? "Unpin" : "Pin", icon: pinned ? <KeepOffIcon /> : <KeepIcon />, run: pin },
		...(openSettings !== undefined
			? [{ id: "settings", label: "Settings", icon: <SettingsIcon />, run: openSettings }]
			: []),
		...(archive !== undefined
			? [
					{
						id: "archive",
						label: "Archive",
						icon: <ArchiveIcon />,
						ask: {
							title: "Archive this project?",
							text: "It leaves your projects and keeps everything in it.",
							act: "Archive",
							data: { "data-rocket-project-archive-ask": "" },
							onConfirm: async (ctx: Context) => {
								await archive(space, ctx);
								if (ctx.abortSignal?.aborted) return;
								left();
							},
						},
					},
				]
			: []),
	];
	return (
		<>
			<header className={css.head} data-end={paneShown ? undefined : ""}>
				<ProjectIcon color={project.color} icon={project.icon} />
				{renaming && rename !== undefined ? (
					<NameField
						close={() => setRenaming(false)}
						name={name}
						save={(next) => {
							setSaving(next);
							void naming.run((ctx) => rename(next, ctx)).then(() => setSaving(undefined));
						}}
					/>
				) : (
					<h1 className={css.name} data-rocket-project-name="">
						{rename === undefined ? (
							name
						) : (
							<button onClick={() => setRenaming(true)} title="Rename" type="button">
								{saving ?? name}
							</button>
						)}
					</h1>
				)}
				{primary !== undefined ? (
					<a
						className={css.repository}
						href={`https://github.com/${primary}`}
						rel="noreferrer"
						target="_blank"
						title="Open on GitHub"
					>
						{primary}
					</a>
				) : null}
				<span className={css.tools}>
					<button
						aria-label={pinned ? "Unpin the project" : "Pin the project"}
						aria-pressed={pinned}
						className={`${styles.navIcon} ${css.pin}`}
						data-rocket-project-pin=""
						disabled={pinning.pending}
						onClick={pin}
						title={pinned ? "Unpin" : "Pin"}
						type="button"
					>
						<KeepIcon />
					</button>
					<Menu items={items} />
					{paneShown ? null : (
						<button
							aria-label="Show threads and context"
							className={styles.navIcon}
							data-rocket-pane-show=""
							onClick={togglePane}
							title="Show threads and context"
							type="button"
						>
							<DockToRightIcon />
						</button>
					)}
				</span>
			</header>
			<ErrorLine text={naming.error ?? pinning.error} />
		</>
	);
}
