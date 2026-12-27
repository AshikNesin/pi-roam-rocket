// Owner-only `RocketAdmin` remote hook, memoized for stable object identity.

import type { Context } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import {
	type ApiKey,
	type HostStatus,
	type Repository,
	RocketAdmin,
	type Scope,
	type ToolAnswer,
} from "../../contract.ts";

const NONE = {} as const;
const ADMIN_READ = ["keys", "base", "pushover", "globalInstructions"] as const;

export type AdminData = {
	readonly keys: readonly ApiKey[];
	readonly base: string;
	readonly pushover: boolean;
	readonly globalInstructions: string;
};

export type AdminPlain = {
	readonly setPushover: (
		args: { readonly user: string; readonly token: string; readonly origin: string },
		ctx: Context,
	) => Promise<null>;
	readonly removePushover: (args: Record<string, never>, ctx: Context) => Promise<null>;
	readonly setGlobalInstructions: (args: { readonly text: string }, ctx: Context) => Promise<null>;
	readonly clearGlobalInstructions: (args: Record<string, never>, ctx: Context) => Promise<null>;
	readonly repositories: (args: { readonly fresh?: boolean }, ctx: Context) => Promise<readonly Repository[]>;
	readonly newest: (args: Record<string, never>, ctx: Context) => Promise<{ readonly version?: string }>;
	readonly hostStatus: (args: Record<string, never>, ctx: Context) => Promise<HostStatus>;
	readonly testPushover: (args: Record<string, never>, ctx: Context) => Promise<ToolAnswer>;
	readonly createKey: (
		args: { readonly name: string; readonly scope: Scope; readonly workspace: string },
		ctx: Context,
	) => Promise<{ readonly key: ApiKey; readonly token: string }>;
	readonly removeKey: (args: { readonly id: string }, ctx: Context) => Promise<null>;
	/** Starts a thread in the quick project (or the project named), as Home's quick start does. */
	readonly startThread: (
		args: {
			readonly text: string;
			readonly repository?: string;
			readonly title?: string;
			readonly project?: string;
		},
		ctx: Context,
	) => Promise<{ readonly space: string; readonly thread: string }>;
};

export type AdminHold = {
	readonly data?: AdminData;
	readonly plain?: AdminPlain;
	readonly held?: unknown;
	/** The loading label while loading, or why the owner's controls are not available. */
	readonly wait?: string;
	/** Whether the remote is still loading (as opposed to refused or failed). */
	readonly loading?: boolean;
};

/** Holds the owner's `RocketAdmin` remote and returns a memoized view of its state and methods. */
export function useAdmin(): AdminHold {
	const hold = useHeld(RocketAdmin, NONE, ADMIN_READ);
	return useMemo<AdminHold>(() => {
		if (hold.kind === "ready") {
			return {
				data: hold.held.data,
				plain: hold.held.plain as unknown as AdminPlain,
				held: hold.held,
			};
		}
		if (hold.kind === "loading") return { wait: "Loading…", loading: true };
		return {
			wait: hold.kind === "failed" ? hold.error : "Only this Pi's owner sets this up.",
			loading: false,
		};
	}, [hold]);
}
