// Settings → GitHub: connect a personal-account GitHub App by manifest, see its install/repo status, refresh
// installations, read recent webhook deliveries, and disconnect it. Secrets are never shown.

import { Button } from "@earendil-works/elanor-react";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { ConfirmPopover, ErrorLine, NotAvailable, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { GitHubDelivery, GitHubOrigin, GitHubStatus } from "../../contract.ts";
import styles from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { LoadingStatus } from "../components/loading-status.tsx";
import { useAdmin } from "../hooks/use-admin.ts";
import { SettingsPage } from "./settings-page.tsx";

function AdminUnavailable({ wait }: { readonly wait?: string | undefined }) {
	return (
		<div className={styles.notAvailable} data-rocket-admin-refused="">
			<NotAvailable />
			{wait !== undefined && wait !== "" ? <p>{wait}</p> : null}
		</div>
	);
}

const FALLBACK_DELIVERIES = 25;

function when(at: number): string {
	if (at <= 0) return "";
	try {
		return new Date(at).toLocaleString();
	} catch {
		return String(at);
	}
}

/** The signed-in page's bearer token, when this Pi's page keeps it in storage; cookies work as well. */
function pageAuth(): Record<string, string> {
	const token = typeof localStorage === "undefined" ? null : localStorage.getItem(SIGN_IN_STORAGE);
	return token === null || token === "" ? {} : { authorization: "Bearer " + token };
}

function submitManifest(url: string, manifest: string) {
	const form = document.createElement("form");
	form.method = "post";
	form.action = url;
	form.style.display = "none";
	const input = document.createElement("input");
	input.type = "hidden";
	input.name = "manifest";
	input.value = manifest;
	form.append(input);
	document.body.append(form);
	form.submit();
	setTimeout(() => form.remove(), 1_000);
}

function Urls({
	callback,
	setup,
	webhook,
}: {
	readonly callback: string;
	readonly setup: string;
	readonly webhook: string;
}) {
	return (
		<div className={styles.fields} data-rocket-github-urls="">
			<div className={styles.settingsRow}>
				<span className={styles.grow}>Callback URL</span>
				<code data-rocket-github-callback={callback}>{callback}</code>
			</div>
			<div className={styles.settingsRow}>
				<span className={styles.grow}>Setup URL</span>
				<code data-rocket-github-setup={setup}>{setup}</code>
			</div>
			<div className={styles.settingsRow}>
				<span className={styles.grow}>Webhook URL</span>
				<code data-rocket-github-webhook={webhook}>{webhook}</code>
			</div>
		</div>
	);
}

function InstallationList({ status }: { readonly status: GitHubStatus }) {
	if (status.installations.length === 0)
		return (
			<p className={styles.none} data-rocket-github-installations-empty="">
				No repositories are installed yet. Use the install link above to choose them on GitHub.
			</p>
		);
	return (
		<div data-rocket-github-installations="">
			{status.installations.map((installation) => (
				<div
					className={styles.settingsBlock}
					data-rocket-github-installation={String(installation.id)}
					key={installation.id}
				>
					<div className={styles.settingsRow}>
						<span className={styles.grow}>
							<strong>{installation.account || "GitHub installation"}</strong>
							{installation.accountType ? " · " + installation.accountType : ""} · installation {installation.id}
						</span>
					</div>
					{installation.repositories.length === 0 ? (
						<p className={styles.none}>No repositories in this installation.</p>
					) : (
						<ul className={styles.fields}>
							{installation.repositories.map((repository) => (
								<li data-rocket-github-repo={repository.name} key={repository.name}>
									<span>{repository.name}</span>
									{repository.private ? " · private" : ""}
									{repository.about !== "" ? " · " + repository.about : ""}
								</li>
							))}
						</ul>
					)}
				</div>
			))}
		</div>
	);
}

function DeliveryList({ deliveries }: { readonly deliveries: readonly GitHubDelivery[] }) {
	if (deliveries.length === 0)
		return (
			<p className={styles.none} data-rocket-github-deliveries-empty="">
				No webhook deliveries yet.
			</p>
		);
	const shown = deliveries.slice(0, FALLBACK_DELIVERIES);
	return (
		<ul className={styles.fields} data-rocket-github-deliveries="">
			{shown.map((delivery, at) => (
				<li
					data-rocket-github-delivery={delivery.delivery}
					data-rocket-github-delivery-status={delivery.status}
					key={delivery.delivery === "" ? String(at) : delivery.delivery + ":" + String(at)}
				>
					<span>
						<strong data-rocket-github-delivery-event={delivery.event}>{delivery.event}</strong>
						{delivery.action !== "" ? "." + delivery.action : ""}
						{delivery.repo !== "" ? " · " + delivery.repo : ""}
					</span>
					<span>
						{" "}
						{delivery.status} · {delivery.note}
					</span>
					<span className={styles.none}>
						{" "}
						{when(delivery.at)}
						{delivery.delivery !== "" ? " · " + delivery.delivery : ""}
					</span>
				</li>
			))}
		</ul>
	);
}

export function GitHubPage() {
	const admin = useAdmin();
	const connect = useAction(admin.held as never);
	const action = useAction(admin.held as never);
	const check = useAction(admin.held as never);
	const [origin, setOrigin] = useState<GitHubOrigin>();
	const heading = useRef<HTMLHeadingElement>(null);
	const status = admin.data?.github;
	const app = status?.app ?? null;
	const focusAfter = useFocusAfterRemoval(status?.app);
	const loadCheck = check.overlap;

	useEffect(() => {
		if (admin.plain === undefined) return;
		let live = true;
		void loadCheck((ctx) => admin.plain!.githubOrigin({ origin: window.location.origin }, ctx)).then((result) => {
			if (live && result.kind === "done") setOrigin(result.value);
		});
		return () => {
			live = false;
		};
	}, [admin.plain, loadCheck]);

	const base = window.location.origin;
	const callbackUrl = origin?.callbackUrl || (app?.callbackUrl ?? base + "/x/rocket/github/callback");
	const setupUrl = origin?.setupUrl || (app?.setupUrl ?? base + "/x/rocket/github/installed");
	const webhookUrl = origin?.webhookUrl || (app?.webhookUrl ?? base + "/x/rocket/github/webhook");

	const startConnect = async () => {
		if (admin.plain === undefined || origin === undefined || !origin.usable) return;
		const started = await connect.run(async () => {
			const answered = await fetch("/x/rocket/github/start", {
				method: "POST",
				credentials: "same-origin",
				headers: { "content-type": "application/json", ...pageAuth() },
				body: JSON.stringify({ origin: window.location.origin }),
			});
			const said = (await answered.json().catch(() => ({}))) as {
				readonly url?: unknown;
				readonly manifest?: unknown;
				readonly error?: unknown;
			};
			if (!answered.ok || typeof said.url !== "string" || typeof said.manifest !== "string") {
				throw new Error(typeof said.error === "string" ? said.error : "GitHub could not be started.");
			}
			return { url: said.url, manifest: said.manifest };
		});
		if (started.kind === "done") submitManifest(started.value.url, started.value.manifest);
	};

	const refresh = async () => {
		if (admin.plain === undefined) return;
		await action.run((ctx) => admin.plain!.refreshGitHub({}, ctx));
	};

	const startInstall = async () => {
		if (admin.plain === undefined) return;
		const started = await action.run(async () => {
			const answered = await fetch("/x/rocket/github/install", {
				method: "POST",
				credentials: "same-origin",
				headers: { "content-type": "application/json", ...pageAuth() },
			});
			const said = (await answered.json().catch(() => ({}))) as {
				readonly url?: unknown;
				readonly error?: unknown;
			};
			if (!answered.ok || typeof said.url !== "string") {
				throw new Error(typeof said.error === "string" ? said.error : "GitHub could not be opened.");
			}
			return said.url;
		});
		if (started.kind === "done") window.location.assign(started.value);
	};

	return (
		<SettingsPage
			lede="Connect a GitHub App on this Pi so GitHub can deliver signed webhooks. Personal GitHub accounts only for now."
			title="GitHub"
		>
			<section aria-label="GitHub App" className={styles.settingsBlock}>
				<h2 className={styles.heading} ref={heading} tabIndex={-1}>
					GitHub App
				</h2>
				{admin.data === undefined || admin.plain === undefined ? (
					admin.loading ? (
						<LoadingStatus label={admin.wait ?? "Loading…"} />
					) : (
						<AdminUnavailable wait={admin.wait} />
					)
				) : (
					<div data-rocket-github={app === null ? "off" : "on"}>
						{app === null ? (
							<>
								<p className={styles.pageLede}>
									Connect an App on your personal GitHub account. GitHub creates it with Rocket's callback and
									webhook URLs, and Rocket keeps its private key and webhook secret in this Pi's Secrets vault.
								</p>
								<Urls callback={callbackUrl} setup={setupUrl} webhook={webhookUrl} />
								{origin !== undefined && !origin.usable ? (
									<p className={styles.none} data-rocket-github-unavailable="">
										{origin.reason}
									</p>
								) : null}
								<div className={styles.settingsActions}>
									<span className={styles.grow} />
									<Button
										className={styles.primary}
										data-rocket-github-connect=""
										disabled={origin === undefined || !origin.usable}
										hierarchy="primary"
										onClick={() => void startConnect()}
										pending={connect.pending}
									>
										Connect GitHub App
									</Button>
								</div>
								<ErrorLine text={connect.error ?? check.error} />
							</>
						) : (
							<>
								<div className={styles.settingsRow} data-rocket-github-connected="">
									<span className={styles.grow}>
										<span className={`${styles.dot} ${styles.ready} ${styles.inline}`} /> Connected to{" "}
										<strong data-rocket-github-name="">{app.name}</strong> (<span>{app.slug}</span>, App ID{" "}
										<span>{app.id}</span>).
									</span>
								</div>
								<Urls callback={app.callbackUrl} setup={app.setupUrl} webhook={app.webhookUrl} />
								<div className={styles.settingsRow}>
									<span className={styles.grow}>
										<a data-rocket-github-install="" href={app.installUrl} rel="noreferrer" target="_blank">
											Install or configure repositories
										</a>
									</span>
									<Button
										className={styles.quiet}
										data-rocket-github-new-install=""
										hierarchy="secondary"
										onClick={() => void startInstall()}
										pending={action.pending}
									>
										New install link
									</Button>
								</div>
								<p className={styles.pageLede}>
									Installed repositories only: Rocket can reach the repositories you choose under this App's
									installations. Personal GitHub accounts only for now.
								</p>
								<div className={styles.settingsRow}>
									<h3 className={styles.heading}>Installations</h3>
									<span className={styles.grow} />
									<Button
										className={styles.quiet}
										data-rocket-github-refresh=""
										hierarchy="secondary"
										onClick={() => void refresh()}
										pending={action.pending}
									>
										Refresh
									</Button>
									<ConfirmPopover
										act="Disconnect"
										data={{ "data-rocket-confirm": "disconnect-github" }}
										onConfirm={async (ctx) => {
											if (admin.plain === undefined) return;
											await admin.plain.disconnectGitHub({}, ctx);
											if (ctx.abortSignal?.aborted) return;
											focusAfter('[data-rocket-github="on"]', () => heading.current);
										}}
										text="Rocket will remove this App's private key and webhook secret from the Pi, and its webhooks will be rejected."
										title="Disconnect GitHub App?"
										trigger={
											<Button
												className={`${styles.quiet} ${styles.danger}`}
												data-rocket-github-disconnect=""
												hierarchy="secondary"
												semantic="negative"
											>
												Disconnect
											</Button>
										}
									/>
								</div>
								{status !== undefined && status.refreshedAt > 0 ? (
									<p className={styles.none} data-rocket-github-refreshed={String(status.refreshedAt)}>
										Installations updated {when(status.refreshedAt)}.
									</p>
								) : null}
								{status !== undefined ? <InstallationList status={status} /> : null}
								<ErrorLine text={action.error} />
								<h3 className={styles.heading}>Recent deliveries</h3>
								{status !== undefined ? <DeliveryList deliveries={status.deliveries} /> : null}
							</>
						)}
					</div>
				)}
			</section>
		</SettingsPage>
	);
}
