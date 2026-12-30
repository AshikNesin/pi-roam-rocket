// A thread's Diff tab: one changed file at a time, chosen from a grouped, importance-ordered navigator. A muted
// "Probably skip" group holds lockfiles, generated files, snapshots and binary assets collapsed and dimmed, never
// hidden for good. Diff HTML comes from `@pierre/diffs` inside the selected file's shadow root (keeping constructed
// stylesheets bounded and CSP-compliant without inline `<style>` tags).

import type { Context } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon, CheckIcon, ErrorLine, SearchIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileDiff, FileStatus } from "../../contract.ts";
import {
	analyzeChangedFiles,
	type ChangedFile,
	FILE_STATUS_LABEL,
	FILE_STATUS_LETTER,
	neighborFile,
	searchChangedFiles,
} from "../../domain/changed-files.ts";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import css from "./diff.module.css";

/** Bounded cache of constructed `CSSStyleSheet`s shared across rendered file diffs. */
const MAX_SHEETS = 32;
const sheetCache = new Map<string, CSSStyleSheet>();

function stylesheetFor(text: string): CSSStyleSheet {
	const existing = sheetCache.get(text);
	if (existing !== undefined) return existing;
	if (sheetCache.size >= MAX_SHEETS) {
		const oldest = sheetCache.keys().next().value;
		if (oldest !== undefined) sheetCache.delete(oldest);
	}
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(text);
	sheetCache.set(text, sheet);
	return sheet;
}

function FileView({ html, name }: { readonly html: string; readonly name: string }) {
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = host.current;
		if (element === null) return;
		const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
		const parsed = new DOMParser().parseFromString(html, "text/html");
		root.adoptedStyleSheets = [...parsed.querySelectorAll("style")].map((style) => {
			const text = style.textContent ?? "";
			style.remove();
			return stylesheetFor(text);
		});
		root.replaceChildren(...parsed.head.childNodes, ...parsed.body.childNodes);
		for (const styled of root.querySelectorAll<HTMLElement>("[style]"))
			styled.style.cssText = styled.getAttribute("style") ?? "";
	}, [html]);
	return <div className={css.file} data-rocket-diff-file-view={name} ref={host} />;
}

const FOCUSABLE =
	'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
const jumpKeys = () => (isMac() ? "⌘O" : "Ctrl+O");

function StatusBadge({ status }: { readonly status: FileStatus }) {
	return (
		<span aria-hidden="true" className={css.badge} data-status={status} title={FILE_STATUS_LABEL[status]}>
			{FILE_STATUS_LETTER[status]}
		</span>
	);
}

function Chevron({ direction }: { readonly direction: "up" | "down" | "right" }) {
	const rotate = direction === "up" ? 180 : direction === "right" ? -90 : 0;
	return (
		<svg aria-hidden="true" style={{ rotate: `${rotate}deg` }} viewBox="0 0 16 16">
			<path
				d="m4 6 4 4 4-4"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.5"
			/>
		</svg>
	);
}

function FileRow({
	entry,
	selected,
	viewed,
	label,
	onPick,
}: {
	readonly entry: ChangedFile;
	readonly selected: boolean;
	readonly viewed: boolean;
	readonly label: string;
	readonly onPick: (entry: ChangedFile) => void;
}) {
	const { file } = entry;
	const name = `${FILE_STATUS_LABEL[file.status]}, ${file.name}, +${file.additions} −${file.deletions}${
		viewed ? ", viewed" : ""
	}${entry.muted ? ", probably skip" : ""}`;
	return (
		<button
			aria-current={selected ? "true" : undefined}
			aria-label={name}
			className={`${css.row} ${selected ? css.rowSelected : ""} ${entry.muted ? css.rowMuted : ""} ${
				viewed ? css.rowViewed : ""
			}`}
			data-rocket-diff-file={file.name}
			data-rocket-diff-muted={entry.muted ? "true" : undefined}
			data-rocket-diff-status={file.status}
			data-rocket-diff-viewed={viewed ? "true" : "false"}
			onClick={() => onPick(entry)}
			title={file.name}
			type="button"
		>
			<StatusBadge status={file.status} />
			<span className={css.rowName}>{label}</span>
			{entry.muted ? <span className={css.mutedTag}>skip</span> : null}
			{viewed ? <CheckIcon className={css.rowCheck} /> : null}
			<span aria-hidden="true" className={css.rowCounts}>
				<span className={css.added}>+{file.additions}</span>
				<span className={css.removed}>−{file.deletions}</span>
			</span>
		</button>
	);
}

function FileFinder({
	entries,
	onPick,
	onClose,
}: {
	readonly entries: readonly ChangedFile[];
	readonly onPick: (entry: ChangedFile) => void;
	readonly onClose: () => void;
}) {
	const [typed, setTyped] = useState("");
	const [at, setAt] = useState(0);
	const dialog = useRef<HTMLDivElement>(null);
	const previous = useRef<HTMLElement | null>(
		document.activeElement instanceof HTMLElement ? document.activeElement : null,
	);
	const shown = useMemo(() => searchChangedFiles(entries, typed), [entries, typed]);
	const active = Math.min(at, shown.length - 1);

	// Escape dismisses from anywhere while open; Tab stays inside the dialog; closing gives focus back.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				if (event.defaultPrevented || event.isComposing) return;
				event.preventDefault();
				event.stopPropagation();
				onClose();
				return;
			}
			if (event.key !== "Tab") return;
			const root = dialog.current;
			if (root === null) return;
			const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
				(one) => one.tabIndex >= 0 && !one.hasAttribute("disabled"),
			);
			if (stops.length === 0) {
				event.preventDefault();
				root.focus();
				return;
			}
			const activeElement = document.activeElement;
			const first = stops[0];
			const last = stops.at(-1);
			if (first === undefined || last === undefined) return;
			if (!(activeElement instanceof Node) || !root.contains(activeElement)) {
				event.preventDefault();
				(event.shiftKey ? last : first).focus();
			} else if (event.shiftKey && (activeElement === first || activeElement === root)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && activeElement === last) {
				event.preventDefault();
				first.focus();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);

	useEffect(
		() => () => {
			const back = previous.current;
			if (back?.isConnected) back.focus({ preventScroll: true });
		},
		[],
	);

	const pick = (entry: ChangedFile | undefined) => {
		if (entry === undefined) return;
		onClose();
		onPick(entry);
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: backdrop click dismisses the finder alongside Escape
		<div
			className={styles.veil}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			role="presentation"
		>
			<div
				aria-label="Jump to a file"
				aria-modal="true"
				className={styles.palette}
				data-rocket-diff-finder=""
				ref={dialog}
				role="dialog"
				tabIndex={-1}
			>
				<input
					aria-activedescendant={shown[active] !== undefined ? `rocket-diff-finder-${active}` : undefined}
					aria-controls="rocket-diff-finder-list"
					aria-expanded="true"
					aria-label="Filter changed files"
					autoComplete="off"
					// biome-ignore lint/a11y/noAutofocus: the finder opens specifically for immediate typing
					autoFocus
					className={styles.paletteInput}
					data-rocket-diff-finder-input=""
					onChange={(event) => {
						setTyped(event.currentTarget.value);
						setAt(0);
					}}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing) return;
						if (event.key === "ArrowDown" || event.key === "ArrowUp") {
							event.preventDefault();
							const step = event.key === "ArrowDown" ? 1 : -1;
							const next = (active + step + shown.length) % Math.max(1, shown.length);
							setAt(next);
							document.getElementById(`rocket-diff-finder-${next}`)?.scrollIntoView({ block: "nearest" });
						} else if (event.key === "Enter") {
							event.preventDefault();
							pick(shown[active]);
						}
					}}
					placeholder="Jump to a file…"
					role="combobox"
					spellCheck={false}
					value={typed}
				/>
				<div className={styles.paletteList} id="rocket-diff-finder-list" role="listbox">
					{shown.map((entry, index) => (
						<button
							aria-label={`${FILE_STATUS_LABEL[entry.file.status]}, ${entry.file.name}, +${entry.file.additions} −${entry.file.deletions}${entry.muted ? ", probably skip" : ""}`}
							aria-selected={index === active}
							className={`${styles.option} ${css.finderOption} ${index === active ? styles.optionLit : ""}`}
							data-rocket-diff-finder-option={entry.file.name}
							id={`rocket-diff-finder-${index}`}
							key={entry.file.name}
							onClick={() => pick(entry)}
							onMouseMove={() => setAt(index)}
							role="option"
							tabIndex={-1}
							type="button"
						>
							<StatusBadge status={entry.file.status} />
							<span className={css.finderName}>{entry.file.name}</span>
							{entry.muted ? <span className={css.mutedTag}>skip</span> : null}
							<span className={css.rowCounts}>
								<span className={css.added}>+{entry.file.additions}</span>
								<span className={css.removed}>−{entry.file.deletions}</span>
							</span>
						</button>
					))}
					{shown.length === 0 ? <p className={styles.optionNone}>No files match.</p> : null}
				</div>
				<p className={styles.paletteFoot}>
					<kbd>↑</kbd>
					<kbd>↓</kbd> to move <kbd>↵</kbd> to choose <kbd>esc</kbd> to close
				</p>
			</div>
		</div>
	);
}

function viewedStorageKey(viewKey: string | undefined): string | undefined {
	return viewKey === undefined ? undefined : `rocket.diff-viewed:${viewKey}`;
}

function readViewed(key: string | undefined): ReadonlySet<string> {
	if (key === undefined) return new Set();
	try {
		const raw = localStorage.getItem(key);
		if (raw === null) return new Set();
		const parsed: unknown = JSON.parse(raw);
		return new Set(Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === "string") : []);
	} catch {
		return new Set();
	}
}

/**
 * A thread's changes, a file at a time, read again whenever `asked` changes (a new pull request, a push, a review).
 * `diff` is the thread's own read; undefined for one who may only see that there are changes. `viewKey` names the
 * thread revision whose "Viewed" marks are kept on this device.
 */
export function DiffView({
	held,
	diff,
	asked,
	viewKey,
}: {
	readonly held: unknown;
	readonly diff: ((args: Record<string, never>, ctx: Context) => Promise<readonly FileDiff[]>) | undefined;
	readonly asked: string;
	readonly viewKey?: string;
}) {
	const action = useAction(held as never);
	const [files, setFiles] = useState<readonly FileDiff[] | null>(null);
	const { run } = action;

	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` carries what signals new pushes
	useEffect(() => {
		if (diff === undefined) return;
		let current = true;
		void run((ctx) => diff({}, ctx)).then((got) => {
			if (current && got.kind === "done") setFiles(got.value);
		});
		return () => {
			current = false;
		};
	}, [diff, run, asked]);

	const triage = useMemo(() => analyzeChangedFiles(files ?? []), [files]);
	const entries = triage.entries;
	const [chosen, setChosen] = useState<string | null>(null);
	const [skipOpen, setSkipOpen] = useState(false);
	const [includeSkipped, setIncludeSkipped] = useState(false);
	const [finderOpen, setFinderOpen] = useState(false);
	const [showList, setShowList] = useState(false);
	const storageKey = viewedStorageKey(viewKey);
	const [viewed, setViewed] = useState<ReadonlySet<string>>(() => readViewed(storageKey));

	useEffect(() => {
		setViewed(readViewed(storageKey));
	}, [storageKey]);

	const selected = useMemo(() => entries.find((entry) => entry.file.name === chosen) ?? entries[0], [entries, chosen]);

	const choose = useCallback((entry: ChangedFile) => {
		setChosen(entry.file.name);
		setShowList(false);
		if (entry.muted) setSkipOpen(true);
	}, []);

	const toggleViewed = useCallback(
		(name: string) => {
			setViewed((was) => {
				const next = new Set(was);
				if (next.has(name)) next.delete(name);
				else next.add(name);
				if (storageKey !== undefined) {
					const current = new Set(entries.map((entry) => entry.file.name));
					try {
						localStorage.setItem(storageKey, JSON.stringify([...next].filter((one) => current.has(one))));
					} catch {
						// Storage is off: viewed marks last for this visit only.
					}
				}
				return next;
			});
		},
		[entries, storageKey],
	);

	// Local shortcuts: Ctrl/Cmd+O opens the finder; Alt+Up/Down move between files (skipping muted by default).
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			const target = event.target;
			const typing =
				target instanceof HTMLElement &&
				target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") !== null;
			const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
			if (command && event.key.toLowerCase() === "o") {
				if (typing || finderOpen) return;
				event.preventDefault();
				setFinderOpen(true);
				return;
			}
			if (finderOpen || typing || event.metaKey || event.ctrlKey) return;
			if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
				if (selected === undefined) return;
				const next = neighborFile(entries, selected.file.name, event.key === "ArrowUp" ? -1 : 1, includeSkipped);
				if (next === undefined) return;
				event.preventDefault();
				choose(next);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [choose, entries, finderOpen, includeSkipped, selected]);

	if (action.error !== undefined && action.error !== "") return <ErrorLine text={action.error} />;
	if (files === null) return <LoadingStatus className={styles.empty} label="Reading the diff…" />;
	if (files.length === 0) return <p className={styles.empty}>The pull request changes nothing yet.</p>;
	if (selected === undefined) return null;

	const { file } = selected;
	const viewedCount = entries.reduce((count, entry) => count + (viewed.has(entry.file.name) ? 1 : 0), 0);
	const isViewed = viewed.has(file.name);
	const previous = neighborFile(entries, file.name, -1, includeSkipped);
	const next = neighborFile(entries, file.name, 1, includeSkipped);
	const shortcut = jumpKeys();

	return (
		<div
			className={css.view}
			data-rocket-diff={entries.length}
			data-rocket-diff-asked={asked}
			data-rocket-diff-selected={file.name}
			data-rocket-diff-show={showList ? "list" : "diff"}
		>
			<div className={css.layout}>
				<nav aria-label="Changed files" className={css.nav} data-rocket-diff-nav="">
					<div className={css.navHead}>
						<span className={css.viewedCount} data-rocket-diff-viewed-count="">
							{viewedCount} of {entries.length} viewed
						</span>
						<button
							aria-label="Jump to file"
							className={css.jump}
							data-rocket-diff-jump=""
							onClick={() => setFinderOpen(true)}
							title={`Jump to file (${shortcut})`}
							type="button"
						>
							<SearchIcon />
							Jump to file
						</button>
					</div>
					<div className={css.navScroll}>
						{triage.groups.map((group) => {
							const folder = group.folder === "" ? "/" : group.folder;
							return (
								<section
									className={css.group}
									data-rocket-diff-group={folder}
									key={group.folder === "" ? "/" : group.folder}
								>
									<header className={css.groupHead}>
										<span className={css.folder} title={folder}>
											{folder}
										</span>
										<span
											className={css.groupCounts}
											title={`${group.count} ${group.count === 1 ? "file" : "files"}, +${group.additions} −${group.deletions}`}
										>
											<span>{group.count}</span>
											<span className={css.added}>+{group.additions}</span>
											<span className={css.removed}>−{group.deletions}</span>
										</span>
									</header>
									{group.files.map((entry) => (
										<FileRow
											entry={entry}
											key={entry.file.name}
											label={entry.base}
											onPick={choose}
											selected={entry.file.name === file.name}
											viewed={viewed.has(entry.file.name)}
										/>
									))}
								</section>
							);
						})}
						{triage.skipped.length > 0 ? (
							<section className={css.skip} data-rocket-diff-skip={triage.skipped.length}>
								<button
									aria-controls="rocket-diff-skip-list"
									aria-expanded={skipOpen}
									className={css.skipToggle}
									data-rocket-diff-skip-toggle=""
									onClick={() => setSkipOpen((was) => !was)}
									type="button"
								>
									<svg aria-hidden="true" className={css.skipChevron} viewBox="0 0 16 16">
										<path
											d="m4 6 4 4 4-4"
											fill="none"
											stroke="currentColor"
											strokeLinecap="round"
											strokeLinejoin="round"
											strokeWidth="1.5"
										/>
									</svg>
									Probably skip ({triage.skipped.length})
								</button>
								{skipOpen ? (
									<div className={css.skipList} id="rocket-diff-skip-list">
										{triage.skipped.map((entry) => (
											<FileRow
												entry={entry}
												key={entry.file.name}
												label={entry.file.name}
												onPick={choose}
												selected={entry.file.name === file.name}
												viewed={viewed.has(entry.file.name)}
											/>
										))}
									</div>
								) : null}
							</section>
						) : null}
					</div>
				</nav>
				<section aria-label="Selected file diff" className={css.detail} data-rocket-diff-detail="">
					<header className={css.detailHead} data-rocket-diff-head="">
						<button
							aria-label="Back to files"
							className={css.back}
							data-rocket-diff-back=""
							onClick={() => setShowList(true)}
							title="Back to files"
							type="button"
						>
							<ArrowBackIcon />
						</button>
						<div className={css.fileInfo}>
							<div className={css.fileLine}>
								<StatusBadge status={file.status} />
								<h3 className={css.filePath} data-rocket-diff-path="" title={file.name}>
									{file.name}
								</h3>
							</div>
							<div className={css.fileMeta}>
								<span data-rocket-diff-status-text="">{FILE_STATUS_LABEL[file.status]}</span>
								{file.oldName !== undefined && file.oldName !== file.name ? (
									<span className={css.oldName} title={file.oldName}>
										from {file.oldName}
									</span>
								) : null}
								{file.binary ? <span>Binary</span> : null}
								<span>
									<span className={css.added}>+{file.additions}</span>{" "}
									<span className={css.removed}>−{file.deletions}</span>
								</span>
							</div>
						</div>
						<div className={css.actions}>
							<button
								aria-pressed={isViewed}
								className={css.viewedBtn}
								data-rocket-diff-viewed-toggle=""
								onClick={() => toggleViewed(file.name)}
								title={isViewed ? "Mark as not viewed" : "Mark as viewed"}
								type="button"
							>
								{isViewed ? <CheckIcon /> : null}
								Viewed
							</button>
							<button
								aria-keyshortcuts="Alt+ArrowUp"
								aria-label="Previous file"
								className={css.iconBtn}
								data-rocket-diff-prev=""
								disabled={previous === undefined}
								onClick={() => {
									if (previous !== undefined) choose(previous);
								}}
								title="Previous file (Alt+↑)"
								type="button"
							>
								<Chevron direction="up" />
							</button>
							<button
								aria-keyshortcuts="Alt+ArrowDown"
								aria-label="Next file"
								className={css.iconBtn}
								data-rocket-diff-next=""
								disabled={next === undefined}
								onClick={() => {
									if (next !== undefined) choose(next);
								}}
								title="Next file (Alt+↓)"
								type="button"
							>
								<Chevron direction="down" />
							</button>
							<label className={css.include} title="Include skipped files in previous and next">
								<input
									checked={includeSkipped}
									data-rocket-diff-include-skipped=""
									onChange={(event) => setIncludeSkipped(event.currentTarget.checked)}
									type="checkbox"
								/>
								<span>Include skipped</span>
							</label>
							<button
								aria-label="Jump to file"
								className={css.iconBtn}
								data-rocket-diff-jump-detail=""
								onClick={() => setFinderOpen(true)}
								title={`Jump to file (${shortcut})`}
								type="button"
							>
								<SearchIcon />
							</button>
						</div>
					</header>
					<div className={css.scroll} data-rocket-diff-scroll="">
						<div className={css.reading}>
							{file.binary ? (
								<p className={css.notice} data-rocket-diff-binary="">
									Binary file — its contents are not shown here.
								</p>
							) : null}
							{file.status === "renamed" && file.oldName !== undefined && file.oldName !== file.name ? (
								<p className={css.notice}>
									Renamed from <code>{file.oldName}</code>.
								</p>
							) : null}
							{file.status === "copied" && file.oldName !== undefined && file.oldName !== file.name ? (
								<p className={css.notice}>
									Copied from <code>{file.oldName}</code>.
								</p>
							) : null}
							<FileView html={file.html} name={file.name} />
						</div>
					</div>
				</section>
			</div>
			{finderOpen ? (
				<FileFinder
					entries={entries}
					onClose={() => setFinderOpen(false)}
					onPick={(entry) => {
						choose(entry);
						setFinderOpen(false);
					}}
				/>
			) : null}
		</div>
	);
}
