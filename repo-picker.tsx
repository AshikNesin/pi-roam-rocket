// Where a repository is picked: a field that completes from the GitHub repositories the Pi can reach, so nobody types
// an owner/name by hand. The projects already worked in come first; typing narrows; anything typed still stands.

import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import styles from "./app.module.css";
import { Avatar, type Can } from "./app.tsx";
import { type Repository, RocketAdmin } from "./contract.ts";
import { rank } from "./rank.ts";

const NONE = {} as const;
const NOTHING = [] as const;
const SHOWN = 8;

/** The page's one list of GitHub's repositories, asked for once however many fields show. */
let asked: Promise<readonly Repository[]> | undefined;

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
	/** The projects already worked in, the last one first. */
	readonly known: readonly string[];
	/** Enter with nothing to pick. */
	readonly onEnter?: (event: KeyboardEvent) => void;
	readonly className?: string;
	/** The field's name for tests (`data-rocket-<name>`). */
	readonly name: string;
	/** What the empty field says. */
	readonly placeholder?: string;
	/** A repository taken from the list (not merely typed). */
	readonly onPick?: (repository: string) => void;
}) {
	const hold = useHeld(RocketAdmin, NONE, NOTHING);
	const plain = hold.kind === "ready" ? (hold.held.plain as Can) : undefined;
	const { run, error } = useAction();
	const [github, setGithub] = useState<readonly Repository[] | null>(null);
	const [open, setOpen] = useState(false);
	const [at, setAt] = useState(0);
	// What is typed since the list opened: an untouched field shows everything, not only what it already says.
	const [typed, setTyped] = useState<string | null>(null);
	const list = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (plain === undefined) return;
		let current = true;
		asked ??= run((ctx) => plain.repositories({}, ctx)).then((got) => {
			if (got.kind === "done") return got.value as readonly Repository[];
			asked = undefined;
			return [];
		});
		void asked.then((rows) => {
			if (current) setGithub(rows);
		});
		return () => {
			current = false;
		};
	}, [plain, run]);

	const options = useMemo(() => {
		const all = new Map<string, Repository>();
		for (const one of known) all.set(one.toLowerCase(), { name: one, private: false, about: "" });
		for (const one of github ?? []) all.set(one.name.toLowerCase(), one);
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
	}, [known, github, typed]);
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
			// Enter takes what is lit; once taken, Enter is the form's again.
			if (event.key === "Enter") event.preventDefault();
			pick(options[active].one.name);
		} else if (event.key === "Enter") {
			onEnter?.(event);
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
							// Before the field's blur, so the click lands.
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
							{github === null && plain !== undefined
								? "Reading your repositories from GitHub…"
								: error !== undefined && error !== ""
									? error
									: value.trim() === ""
										? "No repositories found. Type one as owner/name."
										: `No repository matches. "${value.trim()}" is used as typed.`}
						</p>
					) : null}
				</div>
			) : null}
		</span>
	);
}
