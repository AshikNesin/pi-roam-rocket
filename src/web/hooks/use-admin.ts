// Owner-only `RocketAdmin` remote hook and automation failure selector, memoized for stable object identity.

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import {
	type ApiKey,
	type Automation,
	type AutomationInput,
	type Failure,
	type Project,
	type Repository,
	RocketAdmin,
	type Scope,
	type ToolAnswer,
} from "../../contract.ts";

const NONE = {} as const;
const ADMIN_READ = ["automations", "failures", "keys", "base", "pushover", "projects"] as const;

export type AdminData = {
	readonly automations: readonly Automation[];
	readonly failures: readonly Failure[];
	readonly keys: readonly ApiKey[];
	readonly base: string;
	readonly pushover: boolean;
	readonly projects: readonly Project[];
};

export type AdminPlain = {
	readonly setPushover: (
		args: { readonly user: string; readonly token: string; readonly origin: string },
		ctx: Context,
	) => Promise<null>;
	readonly removePushover: (args: Record<string, never>, ctx: Context) => Promise<null>;
	readonly saveProject: (args: Project, ctx: Context) => Promise<null>;
	readonly repositories: (args: { readonly fresh?: boolean }, ctx: Context) => Promise<readonly Repository[]>;
	readonly newest: (args: Record<string, never>, ctx: Context) => Promise<{ readonly version?: string }>;
	readonly testPushover: (args: Record<string, never>, ctx: Context) => Promise<ToolAnswer>;
	readonly saveAutomation: (args: AutomationInput, ctx: Context) => Promise<Automation>;
	readonly removeAutomation: (args: { readonly id: string }, ctx: Context) => Promise<null>;
	readonly runAutomation: (args: { readonly id: string }, ctx: Context) => Promise<{ readonly task: string }>;
	readonly createKey: (
		args: { readonly name: string; readonly scope: Scope; readonly workspace: string },
		ctx: Context,
	) => Promise<{ readonly key: ApiKey; readonly token: string }>;
	readonly removeKey: (args: { readonly id: string }, ctx: Context) => Promise<null>;
};

export type AdminHold = {
	readonly data?: AdminData;
	readonly plain?: AdminPlain;
	readonly held?: unknown;
	readonly wait?: string;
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
		if (hold.kind === "loading") return { wait: "" };
		return { wait: hold.kind === "failed" ? hold.error : "Only this Pi's owner sets this up." };
	}, [hold]);
}

/** Repositories that have standing instructions, so they are projects before their first task. */
export function useSavedProjects(): readonly string[] {
	const admin = useAdmin();
	return useMemo(
		() => (admin.data?.projects ?? []).map((one) => one.repository).filter((name) => name !== ""),
		[admin.data],
	);
}

/** An automation in this workspace whose most recent scheduled/manual run failed to start. */
export type FailedAutomation = Failure & { readonly goal: string };

/** Lists failed automations for `place`; empty for non-owners. */
export function useFailures(place: WorkspaceId): readonly FailedAutomation[] {
	const admin = useAdmin();
	return useMemo(() => {
		const data = admin.data;
		if (data === undefined) return [];
		return data.failures.flatMap((failed) => {
			const one = data.automations.find((other) => other.id === failed.id && other.workspace === place);
			return one === undefined ? [] : [{ ...failed, goal: one.goal }];
		});
	}, [admin.data, place]);
}
