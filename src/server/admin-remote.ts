// `RocketAdmin` (`rocket.admin` v6): owner-only control plane for automations, API keys, project instructions,
// Pushover notifications, GitHub repository listing, and release checks.

import {
	type Admission,
	type Admit,
	allow,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { type Automation, RocketAdmin } from "../contract.ts";
import { knownZone, nextRun, parseTime } from "../domain/schedule.ts";
import { repositoryOf } from "../domain/task-view.ts";
import { RELEASE, versionIn } from "../domain/update.ts";
import { repositories } from "./github.ts";
import { newId, RocketStore } from "./store.ts";

/** Checks the latest published version of Rocket; returns `undefined` when offline or unreachable. */
async function latestReleaseVersion(): Promise<string | undefined> {
	const from = process.env.ROCKET_RELEASE_URL ?? (process.env.ROCKET_OFFLINE === "1" ? undefined : RELEASE);
	if (from === undefined) return undefined;
	try {
		const answered = await fetch(from, { signal: AbortSignal.timeout(10_000) });
		return answered.ok ? versionIn(await answered.text()) : undefined;
	} catch {
		return undefined;
	}
}

export function serveAdminRemote(host: FacetHost<PiRoamPrincipal>, apiBase: string): void {
	const ownersOnly: Admit<typeof RocketAdmin, PiRoamPrincipal> = (_params, principal, self) => {
		if (principal.kind !== "person") return constant(deny("rocket: the Pi's owner only"));
		const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
		return self.derive(
			[access.owner],
			([owner]): Admission<{ person: PersonId }> =>
				owner === true ? allow({ person: principal.person }) : deny("rocket: the Pi's owner only"),
		);
	};

	host.serve(
		RocketAdmin,
		(_params, _principal, { person }, self) => {
			const store = self.get(RocketStore, {});
			return {
				automations: store.automations,
				failures: store.failures,
				keys: store.keys,
				base: constant(apiBase),
				pushover: store.pushover,
				projects: store.projects,
				saveProject: (given, ctx) => store.putProject(given, ctx),
				setPushover: (given, ctx) => store.setPushover(given, ctx),
				removePushover: (_args, ctx) => store.removePushover({}, ctx),
				repositories: async ({ fresh }) => {
					try {
						return [...(await repositories(fresh === true))];
					} catch (error) {
						throw invalid(
							"args",
							`rocket: GitHub's repositories could not be listed: ${String((error as Error).message)}`,
						);
					}
				},
				newest: async () => {
					const version = await latestReleaseVersion();
					return version === undefined ? {} : { version };
				},
				testPushover: (_args, ctx) =>
					store.push(
						{ title: "Rocket can reach you", message: "This is what a task that needs you looks like." },
						ctx,
					),
				saveAutomation: async (input, ctx) => {
					const repository = repositoryOf(input.repository);
					if (repository === undefined) throw invalid("args", "rocket: name the repository as owner/name");
					if (input.every !== "hours" && parseTime(input.at) === undefined)
						throw invalid("args", "rocket: give the time as HH:MM");
					if (!knownZone(input.zone)) throw invalid("args", "rocket: unknown time zone");
					const before = store.automations.value.find((one) => one.id === input.id);
					const when = { every: input.every, hours: input.hours, at: input.at, zone: input.zone };
					const moved =
						before === undefined ||
						!before.enabled ||
						before.every !== when.every ||
						before.hours !== when.hours ||
						before.at !== when.at ||
						before.zone !== when.zone;
					const one: Automation = {
						id: before?.id ?? newId(),
						workspace: input.workspace,
						goal: input.goal.trim(),
						repository,
						model: input.model ?? before?.model ?? null,
						owner: before?.owner ?? person,
						...when,
						enabled: input.enabled,
						nextAt: !input.enabled ? 0 : moved ? nextRun(when, Date.now()) : before.nextAt,
						lastAt: before?.lastAt ?? 0,
						lastTask: before?.lastTask ?? "",
						runs: before?.runs ?? 0,
					};
					await store.putAutomation(one, ctx);
					return one;
				},
				removeAutomation: ({ id }, ctx) => store.dropAutomation({ id }, ctx),
				runAutomation: ({ id }, ctx) => store.run({ id }, ctx),
				createKey: ({ name, scope, workspace }, ctx) =>
					store.createKey({ name, scope, workspace, owner: person }, ctx),
				removeKey: ({ id }, ctx) => store.dropKey({ id }, ctx),
			};
		},
		{ admit: ownersOnly },
	);
}
