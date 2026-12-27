// Release update indicator in the status bar and Settings -> General -> Version block.

import { Button } from "@earendil-works/elanor-react";
import { useState } from "react";
import { VERSION } from "../../domain/update.ts";
import styles from "../app.module.css";
import { useUpdates } from "../hooks/use-updates.tsx";

/** Shown at the end of the status bar whenever a newer Rocket release is available. */
export function UpdateNotice({ settings }: { readonly settings: () => void }) {
	const updates = useUpdates();
	if (updates?.newer === undefined) return null;
	const { way, busy, trouble, newer } = updates;
	return (
		<span className={styles.update} data-rocket-update="" title={trouble ?? undefined}>
			<span className={styles.updateWords}>
				{busy === "updating" ? "Updating Rocket…" : (trouble ?? `Update available · ${newer}`)}
			</span>
			{busy === "updating" ? null : (
				<button
					className={styles.link}
					data-rocket-update-now=""
					onClick={() => (way?.kind === "press" ? void updates.update() : settings())}
					type="button"
				>
					{way?.kind !== "press" ? "How" : trouble !== null ? "Try again" : "Update"}
				</button>
			)}
		</span>
	);
}

/** Version row in Settings -> General showing the running version, check button, and upgrade action/command. */
export function VersionSetting() {
	const updates = useUpdates();
	const [asked, setAsked] = useState(false);
	if (updates === undefined) return null;
	const { newer, way, busy, missed } = updates;
	const trouble = updates.trouble ?? (missed ? "GitHub could not be reached." : null);
	const words =
		busy === "looking"
			? "checking…"
			: busy === "updating"
				? "updating…"
				: newer !== undefined
					? `${newer} is out`
					: updates.out !== null
						? "the newest version"
						: "";
	return (
		<section aria-label="Version" className={styles.settingsBlock}>
			<h2 className={styles.heading}>Version</h2>
			<div className={styles.settingsRow} data-rocket-version={VERSION}>
				<span className={styles.grow}>
					Rocket {VERSION}
					{words === "" ? "" : ` · ${words}`}
				</span>
				{newer !== undefined && way?.kind === "press" ? (
					<Button
						className={styles.primary}
						hierarchy="primary"
						onClick={() => {
							setAsked(true);
							void updates.update();
						}}
						pending={busy !== undefined}
					>
						Update
					</Button>
				) : (
					<Button
						className={styles.quiet}
						data-rocket-check=""
						hierarchy="secondary"
						onClick={() => {
							setAsked(true);
							void updates.look();
						}}
						pending={busy !== undefined}
					>
						Check for updates
					</Button>
				)}
			</div>
			{newer !== undefined && way?.kind === "command" ? (
				<div className={styles.updateHow} data-rocket-update-how="">
					<p className={styles.pageLede}>{way.why}</p>
					<pre className={styles.code}>{way.command}</pre>
				</div>
			) : null}
			{asked && trouble !== null ? <p className={styles.none}>{trouble}</p> : null}
		</section>
	);
}
