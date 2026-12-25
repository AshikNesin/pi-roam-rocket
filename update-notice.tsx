// A newer Rocket, for the Pi's owner: said at the status line's end, and in Settings beside the version that runs.

import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import styles from "./app.module.css";
import type { Can } from "./app.tsx";
import { RocketAdmin } from "./contract.ts";
import { isNewer, LOOK_EVERY, rocketIn, type Source, VERSION, type Way, wayOf } from "./update.ts";

const NONE = {} as const;
const OWN = ["base"] as const;
const SOURCES = ["sources", "updates"] as const;

// The version that is out, as last read: one for the page, so a look from Settings shows in the status line too.
let out: string | null = null;
let lookedAt = 0;
const hearing = new Set<() => void>();
const hear = (heard: () => void) => {
	hearing.add(heard);
	return () => void hearing.delete(heard);
};

type Updates = {
	/** The version that is out; null while it isn't known. */
	readonly out: string | null;
	/** The newer version; undefined while the newest runs. */
	readonly newer: string | undefined;
	readonly way: Way | undefined;
	readonly automatic: boolean;
	readonly busy: "looking" | "updating" | undefined;
	/** Whether the last look could not reach GitHub. */
	readonly missed: boolean;
	/** Why the last update did not go through. */
	readonly trouble: string | null;
	readonly look: () => Promise<void>;
	readonly update: () => Promise<void>;
};

/** What the owner can know and do about a newer Rocket; undefined for anyone else. */
function useUpdates(): Updates | undefined {
	const admin = useHeld(RocketAdmin, NONE, OWN);
	const plugins = useHeld(ControlPlugins, NONE, SOURCES);
	const known = useSyncExternalStore(hear, () => out);
	const looking = useAction();
	const updating = useAction();
	const [stood, setStood] = useState<string | null>(null);
	const [missed, setMissed] = useState(false);
	if (admin.kind !== "ready" || plugins.kind !== "ready") return undefined;
	const own = admin.held.plain as Can;
	const control = plugins.held.plain as Can;
	// A followed list comes as its rows; read either shape, so a change of Pi Roam's never stops the page for a notice.
	const held = plugins.held.data.sources as unknown as
		| readonly Source[]
		| { readonly rows?: readonly Source[] }
		| undefined;
	const rows: readonly Source[] = Array.isArray(held)
		? held
		: ((held as { rows?: readonly Source[] } | undefined)?.rows ?? []);
	const way = wayOf(rocketIn(rows));
	return {
		out: known,
		newer: known !== null && isNewer(known, VERSION) ? known : undefined,
		way,
		automatic: plugins.held.data.updates?.automatic !== false,
		busy: updating.pending ? "updating" : looking.pending ? "looking" : undefined,
		missed,
		trouble: updating.error ?? stood,
		look: async () => {
			lookedAt = Date.now();
			const looked = await looking.run((ctx) => own.newest({}, ctx));
			const version = looked.kind === "done" ? (looked.value as { version?: string }).version : undefined;
			setMissed(version === undefined);
			if (version === undefined) return;
			out = version;
			for (const heard of hearing) heard();
		},
		update: async () => {
			if (way.kind !== "press") return;
			setStood(null);
			// Pi Roam updates a source to what its own check found: check first, so a press installs what is out now.
			const done = await updating.run(async (ctx) => {
				const found = rocketIn((await control.checkUpdates({}, ctx)) as readonly Source[])?.update?.result;
				if (found?.kind === "available") return await control.update({ source: way.source }, ctx);
				if (found?.kind === "blocked") return `It needs Pi Roam ${found.needs}. Update Pi Roam first.`;
				return found?.why ?? "Pi Roam doesn't see the new version yet. Try again in a few minutes.";
			});
			if (done.kind !== "done") return;
			if (typeof done.value === "string") return setStood(done.value);
			const outcome = (done.value as { sources?: { outcome: { kind: string; why?: string } }[] }).sources?.[0]
				?.outcome;
			if (outcome?.kind === "updated" || outcome?.kind === "installed") window.location.reload();
			else setStood(outcome?.why ?? "The update didn't go through.");
		},
	};
}

/**
 * The status line's end while a newer Rocket is out, with the press that installs it, or the way to Settings where only
 * a command does. It is what looks: as Rocket opens, as its person comes back to it, and while it stays open.
 */
export function UpdateNotice({ settings }: { readonly settings: () => void }) {
	const updates = useUpdates();
	const look = useRef(() => {});
	look.current = () => {
		if (updates === undefined || !updates.automatic || updates.busy !== undefined || document.hidden) return;
		if (Date.now() - lookedAt >= LOOK_EVERY) void updates.look();
	};
	const ready = updates !== undefined;
	useEffect(() => {
		if (!ready) return;
		const now = () => look.current();
		now();
		const timer = setInterval(now, 60_000);
		document.addEventListener("visibilitychange", now);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", now);
		};
	}, [ready]);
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

/** Settings' first lines for the owner: the version that runs, whether a newer one is out, and how to get it. */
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
					<button
						className={styles.primary}
						disabled={busy !== undefined}
						onClick={() => {
							setAsked(true);
							void updates.update();
						}}
						type="button"
					>
						Update
					</button>
				) : (
					<button
						className={styles.quiet}
						data-rocket-check=""
						disabled={busy !== undefined}
						onClick={() => {
							setAsked(true);
							void updates.look();
						}}
						type="button"
					>
						Check for updates
					</button>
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
