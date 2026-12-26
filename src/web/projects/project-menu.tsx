// A small menu in Rocket's own look, for a project's row or card and the page's sort: opened by a button or at the
// pointer, drawn at the app's end so nothing clips it. Arrows move, Escape and a press outside close it, and the
// focus goes back to where it was.

import { CheckIcon, createPortal } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./project-menu.module.css";

/** Where a menu opens: under a control, its ends aligned, or at the pointer (a box of no size). */
export type MenuAt = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export type MenuItem = {
	readonly id: string;
	readonly label: string;
	readonly icon?: ComponentType;
	/** Given for a choice among several: whether it is the chosen one. */
	readonly chosen?: boolean;
	readonly run: () => void;
};

/** Space kept between a menu and what it hangs from, and between a menu and the window's edge. */
const GAP = 4;
const EDGE = 8;

/** The next state of a menu whose button was pressed: open under it, or closed. */
export const pressed = (now: MenuAt | null, button: Element): MenuAt | null =>
	now === null ? button.getBoundingClientRect() : null;

/** The box of a point, for a menu opened by a right-click. */
export const pointAt = ({
	clientX: x,
	clientY: y,
}: {
	readonly clientX: number;
	readonly clientY: number;
}): MenuAt => ({
	left: x,
	right: x,
	top: y,
	bottom: y,
});

export function ProjectMenu({
	at,
	items,
	label,
	close,
}: {
	readonly at: MenuAt;
	readonly items: readonly MenuItem[];
	/** What the menu is for, read out. */
	readonly label: string;
	readonly close: () => void;
}) {
	const menu = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<{ readonly left: number; readonly top: number } | null>(null);
	const closing = useRef(close);
	closing.current = close;

	useLayoutEffect(() => {
		const box = menu.current;
		if (box === null) return;
		const { offsetWidth: width, offsetHeight: height } = box;
		const pointed = at.left === at.right;
		const left = pointed ? at.left : at.right - width;
		const below = at.bottom + (pointed ? 0 : GAP);
		const top = below + height > window.innerHeight - EDGE ? at.top - height - (pointed ? 0 : GAP) : below;
		setPlace({
			left: Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE)),
			top: Math.max(EDGE, top),
		});
	}, [at]);

	// The keys are heard on the document: a right-click may leave the focus on the row it was made on.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			event.stopPropagation();
			if (event.key === "Escape" || event.key === "Tab") {
				event.preventDefault();
				closing.current();
				return;
			}
			const buttons = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
			const now = buttons.indexOf(document.activeElement as HTMLElement);
			const next = { ArrowDown: now + 1, ArrowUp: Math.max(now, 0) - 1, Home: 0, End: buttons.length - 1 }[
				event.key
			];
			if (next === undefined) return;
			event.preventDefault();
			buttons[(next + buttons.length) % buttons.length]?.focus();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);

	useEffect(() => {
		const before = document.activeElement;
		menu.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
		const leave = (event: Event) => {
			// The menu's own rows act by themselves, and its open button closes it with its click.
			const own = event.target instanceof Element ? event.target : null;
			if (
				event.type === "mousedown" &&
				(menu.current?.contains(own) || own?.closest('[aria-haspopup="menu"][aria-expanded="true"]'))
			)
				return;
			closing.current();
		};
		document.addEventListener("mousedown", leave, true);
		document.addEventListener("scroll", leave, true);
		window.addEventListener("resize", leave);
		return () => {
			document.removeEventListener("mousedown", leave, true);
			document.removeEventListener("scroll", leave, true);
			window.removeEventListener("resize", leave);
			// Only a menu closed with the focus still in it (or nowhere) gives it back: a press elsewhere keeps its own.
			if (document.activeElement === null || document.activeElement === document.body)
				if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
		};
	}, []);

	const app = document.querySelector("[data-rocket-app]");
	if (app === null) return null;
	return createPortal(
		<div
			aria-label={label}
			className={styles.menu}
			data-rocket-project-menu=""
			ref={menu}
			role="menu"
			style={place === null ? { opacity: 0, left: 0, top: 0 } : place}
			tabIndex={-1}
		>
			{items.map(({ id, label: words, icon: Icon, chosen, run }) => (
				<button
					className={styles.item}
					data-rocket-menu-item={id}
					key={id}
					onClick={(event) => {
						event.stopPropagation();
						close();
						run();
					}}
					tabIndex={-1}
					type="button"
					{...(chosen === undefined ? { role: "menuitem" } : { role: "menuitemradio", "aria-checked": chosen })}
				>
					{Icon === undefined ? null : <Icon />}
					<span>{words}</span>
					{chosen === true ? <CheckIcon /> : null}
				</button>
			))}
		</div>,
		app,
	);
}
