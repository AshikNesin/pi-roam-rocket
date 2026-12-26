// React-scoped release update state shared between the status bar notice and Settings -> General -> Version.
// Keeps zero module-level mutable globals so plugin reloads release all state cleanly.

import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { RocketAdmin } from "../../contract.ts";
import {
	AUTO_ATTEMPT_KEY,
	type AutoAttempt,
	autoAttemptOf,
	autoAttemptText,
	isNewer,
	LOOK_EVERY,
	rocketIn,
	type Source,
	shouldAutoUpdate,
	type UpdatesBusy,
	VERSION,
	type Way,
	wayOf,
} from "../../domain/update.ts";

const NONE = {} as const;
const ADMIN_BASE = [] as const;
const PLUGIN_SOURCES = ["sources", "updates"] as const;

/** The automatic attempt kept across reloads of this tab, if the browser lets us read it. */
function readAttempt(): AutoAttempt | undefined {
	try {
		return autoAttemptOf(window.sessionStorage.getItem(AUTO_ATTEMPT_KEY));
	} catch {
		return undefined;
	}
}

/** Keeps the automatic attempt across reloads of this tab, so a stuck update cannot reload in a loop. */
function keepAttempt(attempt: AutoAttempt): void {
	try {
		window.sessionStorage.setItem(AUTO_ATTEMPT_KEY, autoAttemptText(attempt));
	} catch {
		// Storage can be unavailable; the ref still prevents retrying within this page.
	}
}

export type Updates = {
	/** Latest released version found; `null` until checked. */
	readonly out: string | null;
	/** Released version if strictly newer than `VERSION`; otherwise `undefined`. */
	readonly newer: string | undefined;
	readonly way: Way | undefined;
	readonly automatic: boolean;
	readonly busy: UpdatesBusy;
	/** Whether the last check could not reach GitHub. */
	readonly missed: boolean;
	/** Error from the last update attempt, if any. */
	readonly trouble: string | null;
	readonly look: () => Promise<void>;
	readonly update: () => Promise<void>;
};

const UpdatesContext = createContext<Updates | undefined>(undefined);

/** Provides shared owner-only release checking & one-click updates across Rocket's shell and Settings. */
export function UpdatesProvider({ children }: { readonly children: ReactNode }) {
	const admin = useHeld(RocketAdmin, NONE, ADMIN_BASE);
	const plugins = useHeld(ControlPlugins, NONE, PLUGIN_SOURCES);
	const looking = useAction(admin.kind === "ready" ? admin.held : undefined);
	const updating = useAction(plugins.kind === "ready" ? plugins.held : undefined);
	const [out, setOut] = useState<string | null>(null);
	const [stood, setStood] = useState<string | null>(null);
	const [missed, setMissed] = useState(false);
	const lookedAt = useRef(0);
	const attempted = useRef<AutoAttempt | undefined | null>(null);
	if (attempted.current === null) attempted.current = readAttempt();

	const ready = admin.kind === "ready" && plugins.kind === "ready";
	const adminPlain = admin.kind === "ready" ? admin.held.plain : undefined;
	const controlPlain = plugins.kind === "ready" ? plugins.held.plain : undefined;
	const sourcesData = plugins.kind === "ready" ? plugins.held.data.sources : undefined;
	const automatic = plugins.kind === "ready" ? plugins.held.data.updates?.automatic !== false : false;

	const way = useMemo<Way | undefined>(() => {
		if (!ready) return undefined;
		const held = sourcesData as unknown as readonly Source[] | { readonly rows?: readonly Source[] } | undefined;
		const rows: readonly Source[] = Array.isArray(held)
			? held
			: ((held as { rows?: readonly Source[] } | undefined)?.rows ?? []);
		return wayOf(rocketIn(rows));
	}, [ready, sourcesData]);

	const { run: runLook } = looking;
	const look = useCallback(async () => {
		if (adminPlain === undefined) return;
		lookedAt.current = Date.now();
		const looked = await runLook((ctx) => adminPlain.newest({}, ctx));
		const version = looked.kind === "done" ? (looked.value as { version?: string }).version : undefined;
		setMissed(version === undefined);
		if (version !== undefined) setOut(version);
	}, [adminPlain, runLook]);

	const newer = out !== null && isNewer(out, VERSION) ? out : undefined;
	const { run: runUpdate } = updating;
	const startUpdate = useCallback(
		async (version?: string) => {
			if (controlPlain === undefined || way?.kind !== "press") return;
			const remember = (outcome: AutoAttempt["outcome"]) => {
				if (version === undefined) return;
				attempted.current = { version, outcome };
				keepAttempt(attempted.current);
			};
			setStood(null);
			remember("running");
			const done = await runUpdate(async (ctx) => {
				const checked = (await controlPlain.checkUpdates({}, ctx)) as unknown as readonly Source[];
				const found = rocketIn(checked)?.update?.result;
				if (found?.kind === "available")
					return await controlPlain.update(
						{ source: way.source as Parameters<typeof controlPlain.update>[0]["source"] },
						ctx,
					);
				if (found?.kind === "blocked") return `It needs Pi Roam ${found.needs}. Update Pi Roam first.`;
				return found?.why ?? "Pi Roam doesn't see the new version yet. Try again in a few minutes.";
			});
			if (done.kind !== "done") {
				remember("failed");
				return;
			}
			if (typeof done.value === "string") {
				remember("failed");
				setStood(done.value);
				return;
			}
			const outcome = (done.value as { sources?: { outcome: { kind: string; why?: string } }[] }).sources?.[0]
				?.outcome;
			if (outcome?.kind === "updated" || outcome?.kind === "installed") {
				remember(outcome.kind === "updated" ? "updated" : "installed");
				window.location.reload();
			} else {
				remember("failed");
				setStood(outcome?.why ?? "The update didn't go through.");
			}
		},
		[controlPlain, way, runUpdate],
	);
	const update = useCallback(async () => {
		await startUpdate(newer);
	}, [startUpdate, newer]);

	const busy: Updates["busy"] = updating.pending ? "updating" : looking.pending ? "looking" : undefined;

	const maybeLook = useRef(() => {});
	maybeLook.current = () => {
		if (!ready || !automatic || busy !== undefined || document.hidden) return;
		if (Date.now() - lookedAt.current >= LOOK_EVERY) void look();
	};

	useEffect(() => {
		if (!ready) return;
		const tick = () => maybeLook.current();
		tick();
		const timer = setInterval(tick, 60_000);
		document.addEventListener("visibilitychange", tick);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
		};
	}, [ready]);

	// A newer release that can be installed with a press updates itself once: a failed/blocked/stuck attempt for this
	// version is remembered above and waits for a newer release or the person's Try again.
	useEffect(() => {
		if (newer === undefined) return;
		if (
			!shouldAutoUpdate({
				newer,
				way,
				automatic,
				busy,
				attempted: attempted.current ?? undefined,
			})
		)
			return;
		void startUpdate(newer);
	}, [newer, way, automatic, busy, startUpdate]);

	const value = useMemo<Updates | undefined>(() => {
		if (!ready) return undefined;
		return {
			out,
			newer,
			way,
			automatic,
			busy,
			missed,
			trouble: updating.error ?? stood,
			look,
			update,
		};
	}, [ready, out, newer, way, automatic, busy, missed, updating.error, stood, look, update]);

	return <UpdatesContext.Provider value={value}>{children}</UpdatesContext.Provider>;
}

/** Reads the shared update state for the owner; `undefined` for non-owners or while loading. */
export function useUpdates(): Updates | undefined {
	return useContext(UpdatesContext);
}
