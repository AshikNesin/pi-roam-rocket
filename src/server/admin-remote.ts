// `RocketAdmin` (`rocket.admin` v12): owner-only control plane for API keys, Pushover notifications, GitHub repository
// listing, release checks, host metrics, Home's quick start, and the global instructions every project's sessions get.

import {
	type Admission,
	type Admit,
	allow,
	BACKGROUND_CONTEXT,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Http, OwnerAccess, PublicAddresses, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { RocketAdmin } from "../contract.ts";
import { quickTitle } from "../domain/readable.ts";
import { RELEASE, versionIn } from "../domain/update.ts";
import { repositories } from "./github.ts";
import { checkOriginFor, disconnectGithubApp, hostedOriginsOf, refreshStoredInstallations } from "./github-app.ts";
import { RocketGithubStore } from "./github-store.ts";
import { createHostStatusReader } from "./host-status.ts";
import { startThreadAnywhere } from "./projects.ts";
import { placeOf, RocketStore } from "./store.ts";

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
	const hostStatus = createHostStatusReader();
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
			const githubStore = self.get(RocketGithubStore, {});
			const runtime = self.registry(ServerRuntime);
			const http = self.registry(Http);
			const addresses = self.registry(PublicAddresses);
			return {
				keys: store.keys,
				base: constant(apiBase),
				pushover: store.pushover,
				github: githubStore.github,
				githubOrigin: async ({ origin }) =>
					checkOriginFor(origin, http.value.hosts, hostedOriginsOf(addresses.value)),
				refreshGitHub: async (_args, ctx) => {
					await refreshStoredInstallations(ctx);
					return null;
				},
				disconnectGitHub: async (_args, ctx) => {
					await disconnectGithubApp(ctx);
					return null;
				},
				setPushover: (given, ctx) => store.setPushover(given, ctx),
				removePushover: (_args, ctx) => store.removePushover({}, ctx),
				globalInstructions: store.globalInstructions,
				setGlobalInstructions: ({ text }, ctx) => store.setGlobalInstructions({ text }, ctx),
				clearGlobalInstructions: (_args, ctx) => store.clearGlobalInstructions({}, ctx),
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
				hostStatus: async () => hostStatus.read(),
				testPushover: (_args, ctx) =>
					store.push(
						{ title: "Rocket can reach you", message: "This is what a thread that needs you looks like." },
						ctx,
					),
				createKey: ({ name, scope, workspace }, ctx) =>
					store.createKey({ name, scope, workspace, owner: person }, ctx),
				removeKey: ({ id }, ctx) => store.dropKey({ id }, ctx),
				startThread: async ({ text, repository, title, project }, ctx) =>
					runtime.value.host.root(async (root) => {
						const made = await startThreadAnywhere(
							root,
							await placeOf(root, PI_WORKSPACE),
							{
								title: title?.trim() || quickTitle(text),
								brief: text.trim(),
								...(repository !== undefined && repository.trim() !== ""
									? { repository: repository.trim() }
									: {}),
								...(project !== undefined ? { project } : {}),
							},
							person,
							store,
							BACKGROUND_CONTEXT,
						);
						return { space: made.project, thread: made.id };
					}, ctx ?? BACKGROUND_CONTEXT),
			};
		},
		{ admit: ownersOnly },
	);
}
