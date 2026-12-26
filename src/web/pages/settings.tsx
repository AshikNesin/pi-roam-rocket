// Personal Settings pages: General (Theme & Version), Notifications (Browser & Pushover), and Login (device link).

import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { Theme } from "@earendil-works/pi-roam/v1/web/chrome";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { SignInAnotherDevice } from "@earendil-works/pi-roam/v1/web/sign-in";
import { useState } from "react";
import styles from "../app.module.css";
import { VersionSetting } from "../components/update-notice.tsx";
import { useAdmin } from "../hooks/use-admin.ts";
import { SettingsPage } from "./settings-page.tsx";

const THEMES = [
	["system", "System"],
	["light", "Light"],
	["dark", "Dark"],
] as const;

function ThemeSetting() {
	const [theme, setTheme] = usePreference(Theme);
	const action = useAction();

	return (
		<section aria-label="Appearance" className={styles.settingsBlock}>
			<h2 className={styles.heading}>Appearance</h2>
			<div className={styles.settingsRow}>
				<span className={styles.grow}>
					{theme === "system"
						? "Light or dark, as your device is set."
						: "The same on every device you sign in on."}
				</span>
				<fieldset aria-label="Theme" className={`${styles.tabs} ${styles.themes}`}>
					{THEMES.map(([value, label]) => (
						<button
							aria-pressed={theme === value}
							data-rocket-theme={value}
							key={value}
							onClick={() => void action.run((ctx) => setTheme(value, ctx))}
							type="button"
						>
							{label}
						</button>
					))}
				</fieldset>
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}

export function GeneralSettingsPage() {
	return (
		<SettingsPage lede="How Rocket looks, and which version this Pi runs." title="General">
			<ThemeSetting />
			<VersionSetting />
		</SettingsPage>
	);
}

export function NotificationsPage({
	notify,
	setNotify,
}: {
	readonly notify: string;
	readonly setNotify: (permission: NotificationPermission) => void;
}) {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	const [user, setUser] = useState("");
	const [token, setToken] = useState("");
	const [tested, setTested] = useState<string | null>(null);

	const test = async () => {
		if (admin.plain === undefined) return;
		const plain = admin.plain;
		setTested(null);
		const sent = await action.run((ctx) => plain.testPushover({}, ctx));
		if (sent.kind === "done") setTested(sent.value.message);
	};

	const save = async () => {
		if (admin.plain === undefined) return;
		const plain = admin.plain;
		const saved = await action.run((ctx) =>
			plain.setPushover({ user: user.trim(), token: token.trim(), origin: window.location.origin }, ctx),
		);
		if (saved.kind !== "done") return;
		setUser("");
		setToken("");
		await test();
	};

	return (
		<SettingsPage lede="How Rocket reaches you when a thread needs you." title="Notifications">
			<section aria-label="This browser" className={styles.settingsBlock}>
				<h2 className={styles.heading}>This browser</h2>
				<div className={styles.settingsRow}>
					<span className={styles.grow}>
						{notify === "granted"
							? "Notifications are on while a Rocket tab is open."
							: notify === "denied"
								? "Notifications are blocked for this site in the browser's settings."
								: "Shows a notification while a Rocket tab is open in the background."}
					</span>
					{notify === "default" ? (
						<button
							className={styles.quiet}
							onClick={() => void Notification.requestPermission().then(setNotify)}
							type="button"
						>
							Turn on
						</button>
					) : null}
				</div>
			</section>

			<section aria-label="Pushover" className={styles.settingsBlock}>
				<h2 className={styles.heading}>Pushover</h2>
				{admin.data === undefined || admin.plain === undefined ? (
					<p className={styles.none}>{admin.wait}</p>
				) : (
					<div data-rocket-pushover={admin.data.pushover ? "on" : "off"}>
						<p className={styles.pageLede}>
							Reaches your phone with nothing open. From{" "}
							<a href="https://pushover.net" rel="noreferrer" target="_blank">
								pushover.net
							</a>
							, give your user key and the API token of an application you made there. They stay on this Pi and
							are not shown again.
						</p>
						{admin.data.pushover ? (
							<div className={styles.settingsRow}>
								<span className={styles.grow}>
									<span className={`${styles.dot} ${styles.ready} ${styles.inline}`} /> Pushover is set up.
								</span>
								<button
									className={styles.quiet}
									disabled={action.pending}
									onClick={() => void test()}
									type="button"
								>
									Send a test
								</button>
								<button
									className={`${styles.quiet} ${styles.danger}`}
									disabled={action.pending}
									onClick={() => void action.run((ctx) => admin.plain!.removePushover({}, ctx))}
									type="button"
								>
									Remove
								</button>
							</div>
						) : (
							<div className={styles.fields}>
								<input
									aria-label="User key"
									autoComplete="off"
									className={styles.field}
									data-rocket-pushover-user=""
									onChange={(event) => setUser(event.currentTarget.value)}
									placeholder="Your user key"
									type="password"
									value={user}
								/>
								<input
									aria-label="API token"
									autoComplete="off"
									className={`${styles.field} ${styles.grow}`}
									data-rocket-pushover-token=""
									onChange={(event) => setToken(event.currentTarget.value)}
									placeholder="Application API token"
									type="password"
									value={token}
								/>
								<button
									className={styles.primary}
									data-rocket-pushover-save=""
									disabled={action.pending || user.trim() === "" || token.trim() === ""}
									onClick={() => void save()}
									type="button"
								>
									Save and test
								</button>
							</div>
						)}
						{tested !== null ? (
							<p className={styles.none} data-rocket-pushover-tested="">
								{tested}
							</p>
						) : null}
						<ErrorLine text={action.error} />
					</div>
				)}
			</section>
		</SettingsPage>
	);
}

export function LoginPage() {
	return (
		<SettingsPage lede="A one-time Pi Roam link signs one more browser or device in as you." title="Login">
			<section aria-label="Sign in another device" className={styles.settingsBlock} data-rocket-device-link="">
				<h2 className={styles.heading}>Sign in another device</h2>
				<SignInAnotherDevice />
			</section>
		</SettingsPage>
	);
}
