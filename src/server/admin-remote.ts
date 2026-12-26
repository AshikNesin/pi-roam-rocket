// `RocketAdmin` (`rocket.admin` v8): owner-only control plane for API keys, Pushover notifications, GitHub repository
// listing, and release checks.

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
import { RocketAdmin } from "../contract.ts";
import { RELEASE, versionIn } from "../domain/update.ts";
import { repositories } from "./github.ts";
import { RocketStore } from "./store.ts";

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
				keys: store.keys,
				base: constant(apiBase),
				pushover: store.pushover,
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
						{ title: "Rocket can reach you", message: "This is what a thread that needs you looks like." },
						ctx,
					),
				createKey: ({ name, scope, workspace }, ctx) =>
					store.createKey({ name, scope, workspace, owner: person }, ctx),
				removeKey: ({ id }, ctx) => store.dropKey({ id }, ctx),
			};
		},
		{ admit: ownersOnly },
	);
}
