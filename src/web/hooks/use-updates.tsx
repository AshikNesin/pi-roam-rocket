// React-scoped release update state shared between the status bar notice and Settings -> General -> Version.
// Keeps zero module-level mutable globals so plugin reloads release all state cleanly.

import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { RocketAdmin } from "../../contract.ts";
import { isNewer, LOOK_EVERY, rocketIn, type Source, VERSION, type Way, wayOf } from "../../domain/update.ts";

const NONE = {} as const;
const ADMIN_BASE = ["base"] as const;
const PLUGIN_SOURCES = ["sources", "updates"] as const;

export type Updates = {
	/** Latest released version found; `null` until checked. */
	readonly out: string | null;
	/** Released version if strictly newer than `VERSION`; otherwise `undefined`. */
	readonly newer: string | undefined;
	readonly way: Way | undefined;
	readonly automatic: boolean;
	readonly busy: "looking" | "updating" | undefined;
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

	const { run: runUpdate } = updating;
	const update = useCallback(async () => {
		if (controlPlain === undefined || way?.kind !== "press") return;
		setStood(null);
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
		if (done.kind !== "done") return;
		if (typeof done.value === "string") return setStood(done.value);
		const outcome = (done.value as { sources?: { outcome: { kind: string; why?: string } }[] }).sources?.[0]?.outcome;
		if (outcome?.kind === "updated" || outcome?.kind === "installed") window.location.reload();
		else setStood(outcome?.why ?? "The update didn't go through.");
	}, [controlPlain, way, runUpdate]);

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

	const value = useMemo<Updates | undefined>(() => {
		if (!ready) return undefined;
		return {
			out,
			newer: out !== null && isNewer(out, VERSION) ? out : undefined,
			way,
			automatic,
			busy,
			missed,
			trouble: updating.error ?? stood,
			look,
			update,
		};
	}, [ready, out, way, automatic, busy, missed, updating.error, stood, look, update]);

	return <UpdatesContext.Provider value={value}>{children}</UpdatesContext.Provider>;
}

/** Reads the shared update state for the owner; `undefined` for non-owners or while loading. */
export function useUpdates(): Updates | undefined {
	return useContext(UpdatesContext);
}
