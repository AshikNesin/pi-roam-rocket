// Repository combobox completing from GitHub repositories the Pi can reach, with recent projects first and an
// on-demand refresh button. Anything typed still stands if no match is selected.

import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import type { Repository } from "../../contract.ts";
import { rank } from "../../domain/rank.ts";
import styles from "../app.module.css";
import { useRepositories } from "../hooks/use-repositories.tsx";
import { Avatar } from "./avatar.tsx";

const SHOWN = 8;

export function RepoPicker({
	value,
	onChange,
	known,
	onEnter,
	className,
	name,
	placeholder = "Pick a repository",
	onPick,
}: {
	readonly value: string;
	readonly onChange: (repository: string) => void;
	/** Projects already worked in, most recent first. */
	readonly known: readonly string[];
	/** Invoked when Enter is pressed with no dropdown option selected. */
	readonly onEnter?: (event: KeyboardEvent) => void;
	readonly className?: string;
	/** Test attribute suffix (`data-rocket-<name>`). */
	readonly name: string;
	readonly placeholder?: string;
	/** Invoked when a repository is chosen from the list. */
	readonly onPick?: (repository: string) => void;
}) {
	const repos = useRepositories();
	const [open, setOpen] = useState(false);
	const [at, setAt] = useState(0);
	const [typed, setTyped] = useState<string | null>(null);
	const list = useRef<HTMLDivElement>(null);

	const options = useMemo(() => {
		const all = new Map<string, Repository>();
		for (const one of known) all.set(one.toLowerCase(), { name: one, private: false, about: "" });
		for (const one of repos.rows ?? []) all.set(one.name.toLowerCase(), one);
		const recent = new Set(known.map((one) => one.toLowerCase()));
		return [...all.values()]
			.map((one, order) => ({
				one,
				order,
				score: rank(one.name, typed ?? ""),
				recent: recent.has(one.name.toLowerCase()),
			}))
			.filter((row) => row.score >= 0)
			.sort((a, b) => a.score - b.score || Number(b.recent) - Number(a.recent) || a.order - b.order)
			.slice(0, SHOWN);
	}, [known, repos.rows, typed]);

	const active = Math.min(at, options.length - 1);

	const pick = (repository: string) => {
		onChange(repository);
		onPick?.(repository);
		setOpen(false);
		setTyped(null);
	};

	const onKey = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			if (!open) return setOpen(true);
			const step = event.key === "ArrowDown" ? 1 : -1;
			setAt((active + step + options.length) % Math.max(1, options.length));
		} else if (event.key === "Escape" && open) {
			event.preventDefault();
			setOpen(false);
		} else if (
			(event.key === "Enter" || event.key === "Tab") &&
			open &&
			typed !== null &&
			options[active] !== undefined
		) {
			if (event.key === "Enter") event.preventDefault();
			pick(options[active].one.name);
		} else if (event.key === "Enter") {
			onEnter?.(event);
			if (event.defaultPrevented) setOpen(false);
		}
	};

	return (
		<span className={styles.picker}>
			<input
				aria-autocomplete="list"
				aria-expanded={open}
				aria-label="Repository"
				autoComplete="off"
				className={className}
				onBlur={(event) => {
					if (!list.current?.contains(event.relatedTarget)) setOpen(false);
				}}
				onChange={(event) => {
					onChange(event.currentTarget.value);
					setTyped(event.currentTarget.value);
					setAt(0);
					setOpen(true);
				}}
				onFocus={(event) => {
					event.currentTarget.select();
					setTyped(null);
					setOpen(true);
				}}
				onKeyDown={onKey}
				placeholder={placeholder}
				role="combobox"
				size={Math.max(placeholder.length, value.length, 16)}
				spellCheck={false}
				value={value}
				{...{ [`data-rocket-${name}`]: "" }}
			/>
			{open ? (
				<div
					className={styles.options}
					data-rocket-options={options.length}
					ref={list}
					role="listbox"
					tabIndex={-1}
				>
					{options.map(({ one, recent }, index) => (
						<button
							aria-selected={index === active}
							className={index === active ? `${styles.option} ${styles.optionLit}` : styles.option}
							data-rocket-option={one.name}
							key={one.name}
							onMouseDown={(event) => {
								event.preventDefault();
								pick(one.name);
							}}
							onMouseEnter={() => setAt(index)}
							role="option"
							type="button"
						>
							<Avatar repository={one.name} />
							<span className={styles.optionName}>{one.name}</span>
							<span className={styles.optionAbout}>{one.about}</span>
							{one.private ? <span className={styles.badge}>private</span> : null}
							{recent ? <span className={styles.badge}>recent</span> : null}
						</button>
					))}
					{options.length === 0 ? (
						<p className={styles.optionNone}>
							{repos.rows === null && repos.available
								? "Reading your repositories from GitHub…"
								: repos.error !== undefined && repos.error !== ""
									? repos.error
									: value.trim() === ""
										? "No repositories found. Type one as owner/name."
										: `No repository matches. "${value.trim()}" is used as typed.`}
						</p>
					) : null}
					{repos.available ? (
						<div className={styles.optionsFoot}>
							<button
								className={styles.link}
								data-rocket-repo-refresh=""
								disabled={repos.loading}
								onMouseDown={(event) => {
									event.preventDefault();
									repos.refresh();
								}}
								type="button"
							>
								{repos.loading ? "Refreshing…" : "Refresh GitHub list"}
							</button>
						</div>
					) : null}
				</div>
			) : null}
		</span>
	);
}
