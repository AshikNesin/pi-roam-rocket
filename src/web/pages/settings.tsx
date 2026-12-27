// Personal Settings pages: General (Theme, Global instructions & Version), Notifications (Browser & Pushover), and
// Login (device link).

import { Button, Field, SegmentedControl } from "@earendil-works/elanor-react";
import { type EpochMs, isLoopback, PublicBase } from "@earendil-works/pi-roam/v1";
import { MySignIns, messages as signInMessages } from "@earendil-works/pi-roam/v1/sign-in";
import {
	CheckIcon,
	ConfirmPopover,
	ErrorLine,
	type Held,
	NotAvailable,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { Theme } from "@earendil-works/pi-roam/v1/web/chrome";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { PublicAddressPartsAt, QrCode } from "@earendil-works/pi-roam/v1/web/things";
import { useEffect, useRef, useState } from "react";
import { INSTRUCTIONS_MAX } from "../../contract.ts";
import styles from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { GrowingTextarea } from "../components/growing-textarea.tsx";
import { LoadingStatus } from "../components/loading-status.tsx";
import { VersionSetting } from "../components/update-notice.tsx";
import { useAdmin } from "../hooks/use-admin.ts";
import { SettingsPage } from "./settings-page.tsx";

/** The count of what is written shows from here on. */
const COUNT_FROM = INSTRUCTIONS_MAX - 2_000;

const THEMES = [
	["system", "System"],
	["light", "Light"],
	["dark", "Dark"],
] as const;

type ThemeChoice = (typeof THEMES)[number][0];

/** A refused or unavailable owner remote: the host's neutral state and why it is not shown. */
function AdminUnavailable({ wait }: { readonly wait?: string | undefined }) {
	return (
		<div className={styles.notAvailable} data-rocket-admin-refused="">
			<NotAvailable />
			{wait !== undefined && wait !== "" ? <p>{wait}</p> : null}
		</div>
	);
}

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
				<SegmentedControl.Root<ThemeChoice>
					aria-label="Theme"
					className={`${styles.segmented} ${styles.themes}`}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined && next !== theme) void action.run((ctx) => setTheme(next, ctx));
					}}
					value={[theme]}
				>
					{THEMES.map(([value, label]) => (
						<SegmentedControl.Item data-rocket-theme={value} key={value} value={value}>
							{label}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}

/** The owner's instructions added to every project's sessions, set in the Pi-wide store. */
function GlobalInstructionsSetting() {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	const focusAfter = useFocusAfterRemoval(admin.data?.globalInstructions);
	const heading = useRef<HTMLHeadingElement>(null);
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const [saved, setSaved] = useState("");
	const stored = admin.data?.globalInstructions ?? "";
	const shown = draft ?? stored;
	const length = shown.trim().length;
	const tooLong = length > INSTRUCTIONS_MAX;

	const save = async () => {
		if (admin.plain === undefined || draft === undefined || tooLong) return;
		const done = await action.run((ctx) => admin.plain!.setGlobalInstructions({ text: draft }, ctx));
		if (done.kind !== "done") return;
		setDraft(undefined);
		setSaved("Saved.");
	};

	return (
		<section aria-label="Global instructions" className={styles.settingsBlock} data-rocket-global-instructions="">
			<h2 className={styles.heading} ref={heading} tabIndex={-1}>
				Global instructions
			</h2>
			{admin.data === undefined || admin.plain === undefined ? (
				admin.loading ? (
					<LoadingStatus label={admin.wait ?? "Loading…"} />
				) : (
					<AdminUnavailable wait={admin.wait} />
				)
			) : (
				<>
					<p className={styles.pageLede}>
						Standing instructions for every project's sessions on this Pi: coordinators, threads and reviewers all
						get them, on top of each project's own instructions.
					</p>
					<GrowingTextarea
						aria-label="Global instructions"
						className={styles.settingsWrite}
						data-rocket-global-instructions-text=""
						onChange={(event) => {
							setDraft(event.currentTarget.value);
							setSaved("");
						}}
						placeholder="Conventions to keep everywhere, such as checks to run before reporting or what to leave alone."
						rows={7}
						value={shown}
					/>
					<div className={styles.settingsActions}>
						{length >= COUNT_FROM ? (
							<span
								className={tooLong ? styles.settingsCountOver : styles.settingsCount}
								data-rocket-global-instructions-count={length}
							>
								{length.toLocaleString("en")} of {INSTRUCTIONS_MAX.toLocaleString("en")}
							</span>
						) : (
							<span className={styles.grow} />
						)}
						{saved !== "" ? (
							<span className={styles.savedNote} data-rocket-global-instructions-saved="">
								{saved}
							</span>
						) : null}
						{stored !== "" ? (
							<ConfirmPopover
								act="Clear"
								data={{ "data-rocket-confirm": "clear-global-instructions" }}
								onConfirm={async (ctx) => {
									if (admin.plain === undefined) return;
									await admin.plain.clearGlobalInstructions({}, ctx);
									if (ctx.abortSignal?.aborted) return;
									setDraft(undefined);
									setSaved("Cleared.");
									focusAfter("[data-rocket-global-instructions-clear]", () => heading.current);
								}}
								text="The instructions every project's sessions receive will be removed."
								title="Clear global instructions?"
								trigger={
									<Button
										className={`${styles.quiet} ${styles.danger}`}
										data-rocket-global-instructions-clear=""
										hierarchy="secondary"
										semantic="negative"
									>
										Clear
									</Button>
								}
							/>
						) : null}
						<Button
							className={styles.primary}
							data-rocket-global-instructions-save=""
							disabled={tooLong || draft === undefined || shown.trim() === stored}
							hierarchy="primary"
							onClick={() => void save()}
							pending={action.pending}
						>
							Save
						</Button>
					</div>
					<ErrorLine text={action.error} />
				</>
			)}
		</section>
	);
}

export function GeneralSettingsPage() {
	return (
		<SettingsPage
			lede="How Rocket looks, what every project's sessions are told, and which version this Pi runs."
			title="General"
		>
			<ThemeSetting />
			<GlobalInstructionsSetting />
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
	const focusAfter = useFocusAfterRemoval(admin.data?.pushover);
	const pushoverHeading = useRef<HTMLHeadingElement>(null);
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
				<h2 className={styles.heading} ref={pushoverHeading} tabIndex={-1}>
					Pushover
				</h2>
				{admin.data === undefined || admin.plain === undefined ? (
					admin.loading ? (
						<LoadingStatus label={admin.wait ?? "Loading…"} />
					) : (
						<AdminUnavailable wait={admin.wait} />
					)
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
								<Button
									className={styles.quiet}
									hierarchy="secondary"
									onClick={() => void test()}
									pending={action.pending}
								>
									Send a test
								</Button>
								<ConfirmPopover
									act="Remove"
									data={{ "data-rocket-confirm": "remove-pushover" }}
									onConfirm={async (ctx) => {
										if (admin.plain === undefined) return;
										await admin.plain.removePushover({}, ctx);
										if (ctx.abortSignal?.aborted) return;
										focusAfter('[data-rocket-pushover="on"]', () => pushoverHeading.current);
									}}
									text="Your phone will no longer get Rocket's notifications."
									title="Remove Pushover?"
									trigger={
										<Button
											className={`${styles.quiet} ${styles.danger}`}
											data-rocket-pushover-remove=""
											hierarchy="secondary"
											semantic="negative"
										>
											Remove
										</Button>
									}
								/>
							</div>
						) : (
							<div className={styles.fields}>
								<Field.Root className={styles.fieldGroup}>
									<Field.Label>User key</Field.Label>
									<Field.Control
										autoComplete="off"
										className={styles.field}
										data-rocket-pushover-user=""
										onChange={(event) => setUser(event.currentTarget.value)}
										placeholder="Your user key"
										type="password"
										value={user}
									/>
								</Field.Root>
								<Field.Root className={`${styles.fieldGroup} ${styles.grow}`}>
									<Field.Label>API token</Field.Label>
									<Field.Control
										autoComplete="off"
										className={`${styles.field} ${styles.grow}`}
										data-rocket-pushover-token=""
										onChange={(event) => setToken(event.currentTarget.value)}
										placeholder="Application API token"
										type="password"
										value={token}
									/>
								</Field.Root>
								<Button
									className={styles.primary}
									data-rocket-pushover-save=""
									disabled={user.trim() === "" || token.trim() === ""}
									hierarchy="primary"
									onClick={() => void save()}
									pending={action.pending}
								>
									Save and test
								</Button>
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

/** A device link made: where it leads and when it stops working. */
type MadeLink = { readonly url: string; readonly expiresAt: EpochMs };

/** Nothing read of the person's sign-ins: the panel only calls `linkDevice`. */
const NO_READ = [] as const;

/** What the panel reads of the Pi's public addresses: its host name's. */
const HOSTS = ["host"] as const;

/** Rocket's own Login section: a one-time sign-in link for another browser or device, drawn with Rocket's settings controls. */
function DeviceLinkPanel() {
	const hold = useHeld(MySignIns, {}, NO_READ);
	const origins = useHeld(PublicBase, {}, HOSTS);
	// Waited for: without knowing whether the Pi has a host name the panel would show the wrong wording.
	if (origins.kind === "loading") return <LoadingStatus label="Loading…" />;
	// Not known (failed, unavailable): as with one, the server decides where the link opens.
	const hosted = origins.kind !== "ready" || origins.held.data.host !== null;
	switch (hold.kind) {
		case "loading":
			return <LoadingStatus label="Loading…" />;
		case "unavailable":
			return (
				<p className={styles.none} data-rocket-device-link-unavailable="">
					Sign-in links aren’t available for this sign-in.
				</p>
			);
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return (
				<div className={styles.deviceLink} data-device-link="" data-rocket-device-link-panel="">
					{hosted ? null : <PublicAddressPartsAt slot="device" />}
					<DeviceLinkMaker
						hint={hosted || !isLoopback(new URL(location.href)) ? "deviceLinkHint" : "deviceLinkHere"}
						held={hold.held}
						label={hosted ? "signInAnotherDevice" : "signInAnotherBrowser"}
					/>
				</div>
			);
	}
}

/** The hint or the link made, then the Rocket button making one (or a new one). */
function DeviceLinkMaker({
	held,
	hint,
	label,
}: {
	readonly held: Held<typeof MySignIns, typeof NO_READ>;
	readonly hint: "deviceLinkHint" | "deviceLinkHere";
	readonly label: "signInAnotherDevice" | "signInAnotherBrowser";
}) {
	const { t } = useMessages(signInMessages);
	const action = useAction(held);
	const [made, setMade] = useState<MadeLink>();
	const make = async () => {
		const result = await action.run((ctx) => held.plain.linkDevice({ origin: location.origin }, ctx));
		if (result.kind === "done") setMade(result.value);
	};
	return (
		<div className={styles.deviceLinkFlow} data-rocket-device-link-flow="">
			{made === undefined ? (
				<p className={styles.deviceLinkNote} data-rocket-device-link-hint="">
					{t(hint)}
				</p>
			) : (
				<DeviceLink key={made.url} made={made} />
			)}
			<div className={styles.deviceLinkActions}>
				<Button
					className={made === undefined ? styles.primary : styles.quiet}
					data-device-link-make=""
					hierarchy={made === undefined ? "primary" : "secondary"}
					onClick={() => void make()}
					pending={action.pending}
				>
					{made === undefined ? t(label) : t("newDeviceLink")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** Link `made`: its URL, Copy, when it stops working, its QR code; once expired, a line saying so. */
function DeviceLink({ made }: { readonly made: MadeLink }) {
	const { t } = useMessages(signInMessages);
	const expired = useExpired(made.expiresAt);
	const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	if (expired) {
		return (
			<p className={styles.deviceLinkNote} data-device-link-expired="">
				{t("deviceLinkExpired")}
			</p>
		);
	}
	// A link on a loopback address opens in another browser here, never on another device: no QR code for one.
	const local = isLoopback(new URL(made.url));
	const copy = async () => {
		clearTimeout(timer.current);
		try {
			await writeClipboard(made.url);
			setCopyState("copied");
			timer.current = setTimeout(() => setCopyState("idle"), 2_000);
		} catch {
			setCopyState("error");
		}
	};
	const copyLabel = copyState === "copied" ? "Copied" : copyState === "error" ? "Could not copy" : t("copy");
	return (
		<div className={styles.deviceLinkMade} data-device-link-made="">
			<p className={styles.deviceLinkNote} {...(local ? { "data-device-link-local": "" } : {})}>
				{t(local ? "deviceLinkOpenHere" : "deviceLinkOpen", made.expiresAt)}
			</p>
			<div className={styles.deviceLinkUrlRow}>
				<input
					aria-label={t("deviceLinkLabel")}
					className={`${styles.field} ${styles.deviceLinkUrl}`}
					data-device-link-url=""
					readOnly
					value={made.url}
				/>
				<button
					className={`${styles.quiet} ${styles.deviceLinkCopy}`}
					data-copy-state={copyState}
					data-device-link-copy=""
					onClick={() => void copy()}
					type="button"
				>
					{copyState === "copied" ? <CheckIcon /> : <CopyIcon />}
					{copyLabel}
				</button>
			</div>
			{local ? null : (
				<div className={styles.deviceLinkQr} data-rocket-device-link-qr="">
					<QrCode label={t("deviceLinkQr")} text={made.url} />
				</div>
			)}
		</div>
	);
}

/** Whether `expiresAt` has passed, by this page's clock: true from then on (a timer started while it is mounted). */
function useExpired(expiresAt: EpochMs): boolean {
	const [expired, setExpired] = useState(() => Date.now() >= expiresAt);
	useEffect(() => {
		const timer = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
		return () => clearTimeout(timer);
	}, [expiresAt]);
	return expired;
}

/** Copies `text`, with a selection fallback for pages served without the asynchronous clipboard API. */
async function writeClipboard(text: string): Promise<void> {
	if (navigator.clipboard?.writeText !== undefined) {
		try {
			await navigator.clipboard.writeText(text);
			return;
		} catch {
			// Fall back to a selected field below (an insecure page or denied permission).
		}
	}
	const area = document.createElement("textarea");
	area.value = text;
	area.setAttribute("readonly", "");
	area.style.position = "fixed";
	area.style.opacity = "0";
	document.body.append(area);
	area.select();
	try {
		if (!document.execCommand("copy")) throw new Error("Could not copy");
	} finally {
		area.remove();
	}
}

function CopyIcon() {
	return (
		<svg aria-hidden="true" focusable="false" viewBox="0 -960 960 960">
			<path d="M360-240q-29.7 0-50.85-21.15Q288-282.3 288-312v-480q0-29.7 21.15-50.85Q330.3-864 360-864h384q29.7 0 50.85 21.15Q816-821.7 816-792v480q0 29.7-21.15 50.85Q773.7-240 744-240H360Zm0-72h384v-480H360v480ZM216-96q-29.7 0-50.85-21.15Q144-138.3 144-168v-552h72v552h456v72H216Zm144-216v-480 480Z" />
		</svg>
	);
}

export function LoginPage() {
	return (
		<SettingsPage lede="A one-time Pi Roam link signs one more browser or device in as you." title="Login">
			<section aria-label="Sign in another device" className={styles.settingsBlock} data-rocket-device-link="">
				<h2 className={styles.heading}>Sign in another device</h2>
				<DeviceLinkPanel />
			</section>
		</SettingsPage>
	);
}
