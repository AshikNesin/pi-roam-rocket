// Subtle brand dropdown in the sidebar header for switching between Rocket and other Pi Roam apps (e.g. Coding, Home).

import { CheckIcon, ExpandMoreIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "../app.module.css";
import type { SwitchableApp } from "../hooks/use-apps.ts";
import { RocketMark } from "./logo.tsx";

export function AppSwitcher({ apps }: { readonly apps: readonly SwitchableApp[] }) {
	const [open, setOpen] = useState(false);
	const wrapRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);

	const canSwitch = apps.some((app) => !app.current);

	useEffect(() => {
		if (!open) return;
		const onMouseDown = (event: MouseEvent) => {
			if (wrapRef.current !== null && !wrapRef.current.contains(event.target as Node)) {
				setOpen(false);
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				setOpen(false);
				triggerRef.current?.focus();
				return;
			}
			if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End")
				return;
			const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
			if (items.length === 0) return;
			event.preventDefault();
			const at = items.indexOf(document.activeElement as HTMLElement);
			const next =
				event.key === "Home"
					? 0
					: event.key === "End"
						? items.length - 1
						: event.key === "ArrowDown"
							? at < 0
								? 0
								: (at + 1) % items.length
							: at <= 0
								? items.length - 1
								: at - 1;
			items[next]?.focus();
		};
		document.addEventListener("mousedown", onMouseDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("mousedown", onMouseDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);

	if (!canSwitch) {
		return (
			<div className={styles.brandStatic}>
				<span className={styles.mark}>
					<RocketMark />
				</span>
				<strong>Rocket</strong>
			</div>
		);
	}

	return (
		<div className={styles.brandMenuWrap} ref={wrapRef}>
			<button
				aria-expanded={open}
				aria-haspopup="menu"
				aria-label="Rocket — switch app"
				className={open ? `${styles.brandSwitch} ${styles.brandSwitchOpen}` : styles.brandSwitch}
				data-rocket-app-switcher=""
				onClick={() => setOpen((was) => !was)}
				ref={triggerRef}
				title="Switch app"
				type="button"
			>
				<span className={styles.mark}>
					<RocketMark />
				</span>
				<strong>Rocket</strong>
				<ExpandMoreIcon className={styles.brandCaret} />
			</button>

			{open ? (
				<div aria-label="Switch app" className={styles.appMenu} data-rocket-app-menu="" ref={menuRef} role="menu">
					<p className={styles.appMenuHead}>Apps</p>
					{apps.map((app) => {
						const Icon = app.icon;
						if (app.current) {
							return (
								<button
									className={`${styles.appMenuItem} ${styles.appMenuCurrent}`}
									data-rocket-switch-app={app.id}
									key={app.id}
									onClick={() => setOpen(false)}
									role="menuitem"
									type="button"
								>
									<span className={styles.appMenuIcon}>
										<Icon />
									</span>
									<span className={styles.appMenuLabel}>{app.title}</span>
									<CheckIcon className={styles.appMenuCheck} />
								</button>
							);
						}
						return (
							<a
								className={styles.appMenuItem}
								data-rocket-switch-app={app.id}
								href={app.href}
								key={app.id}
								onClick={(event) => {
									if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
										return;
									event.preventDefault();
									setOpen(false);
									app.open();
								}}
								role="menuitem"
							>
								<span className={styles.appMenuIcon}>
									<Icon />
								</span>
								<span className={styles.appMenuLabel}>{app.title}</span>
							</a>
						);
					})}
				</div>
			) : null}
		</div>
	);
}
