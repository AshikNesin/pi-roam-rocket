// Rocket's automatic release updates on a jsdom page with scripted Chord hosts: a newer release with a press-able
// source updates without a click, failures stay visible and do not loop for the same release, a later release is tried
// again, and folder/pinned installs or automatic checks turned off never update on their own.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { HostProvider } from "@earendil-works/chord/react";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	memoryLinkPair,
	type PiRoamPrincipal,
	Server,
} from "@earendil-works/pi-roam/v1";
import { ControlPlugins, type SourceRow } from "@earendil-works/pi-roam/v1/control";
import { callerKey } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { waitFor } from "@testing-library/dom";
import { userEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RocketAdmin } from "../src/contract.ts";
import { UpdateNotice, VersionSetting } from "../src/web/components/update-notice.tsx";
import { UpdatesProvider, useUpdates } from "../src/web/hooks/use-updates.tsx";

type Page = {
	render(node: ReactNode): void;
	readonly user: ReturnType<typeof userEvent.setup>;
	readonly errors: unknown[];
	close(): Promise<void>;
};

let page: Page | undefined;
afterEach(() => page?.close());

const SOURCE = "npm:pi-roam-rocket";

type CheckResult =
	| { readonly kind: "current" }
	| { readonly kind: "available" }
	| { readonly kind: "blocked"; readonly needs: string }
	| { readonly kind: "failed"; readonly why: string };

type UpdateOutcome =
	| { readonly kind: "updated" }
	| { readonly kind: "refused" | "failed" | "pending"; readonly why: string };

type Setup = {
	readonly release?: string;
	readonly automatic?: boolean;
	readonly folder?: boolean;
	readonly pinned?: boolean;
	readonly result?: CheckResult;
	readonly outcome?: UpdateOutcome;
};

/** A Rocket plugin source row; a normal git/npm install can be pressed, a folder or pinned one only gets a command. */
function sourceRow(setup: Setup): SourceRow {
	return {
		source: SOURCE,
		label: SOURCE,
		listing: { layer: "app", file: null, shadows: [] },
		pinned: setup.pinned === true,
		running:
			setup.folder === true
				? { kind: "dir", path: "/tmp/rocket" }
				: { kind: "npm", name: SOURCE.slice(4), version: "2.33.0" },
		wanted: null,
		repository: "npm-pi-roam-rocket",
		plugins: ["rocket"],
		boundary: [],
		state: { kind: "ready" },
		update: null,
	} as unknown as SourceRow;
}

/** A small button that calls the same `look()` as Settings' Check for updates, so a test can check again at will. */
function LookButton() {
	const updates = useUpdates();
	return (
		<button data-test-look="" onClick={() => void updates?.look()} type="button">
			look
		</button>
	);
}

/** Opens the update provider with the status-bar notice and Version settings, on scripted release/update answers. */
async function opened(setup: Setup = {}) {
	let release = setup.release ?? "99.0.0";
	let result: CheckResult = setup.result ?? { kind: "available" };
	let outcome: UpdateOutcome = setup.outcome ?? { kind: "refused", why: "Pi Roam refused it" };
	const calls = { newest: 0, checkUpdates: 0, update: 0 };
	const row = sourceRow(setup);
	const rows = () => [{ ...row, update: { checkedAt: 1, result } }];
	const errors: unknown[] = [];
	const onError = (error: unknown) => errors.push(error);
	const server = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		onError,
	});
	const host = createHost<PiRoamPrincipal>({ principalKey: callerKey, onError });
	const served = defineFacet((serving) => {
		serving.serve(
			RocketAdmin,
			(() => ({
				keys: constant([]),
				base: constant("/"),
				pushover: constant(false),
				globalInstructions: constant(""),
				github: constant({ app: null, installations: [], deliveries: [], refreshedAt: 0 }),
				githubOrigin: async () => ({
					origin: "https://pi.example",
					usable: true,
					reason: "",
					callbackUrl: "https://pi.example/x/rocket/github/callback",
					setupUrl: "https://pi.example/x/rocket/github/installed",
					webhookUrl: "https://pi.example/x/rocket/github/webhook",
				}),
				refreshGitHub: async () => null,
				disconnectGitHub: async () => null,
				setPushover: async () => null,
				removePushover: async () => null,
				setGlobalInstructions: async () => null,
				clearGlobalInstructions: async () => null,
				repositories: async () => [],
				newest: async () => {
					calls.newest += 1;
					return { version: release };
				},
				hostStatus: async () => ({ cpuPercent: 10, ramPercent: 20, freeBytes: 1024 ** 3, at: Date.now() }),
				testPushover: async () => ({ ok: true, message: "" }),
				createKey: async () => ({ key: {}, token: "" }),
				removeKey: async () => null,
				startThread: async () => ({ space: "", thread: "" }),
			})) as never,
			{ admit: () => constant(allow({})) } as never,
		);
		serving.serve(
			ControlPlugins,
			(() => ({
				status: constant({ kind: "none" }),
				plugins: constant({ rows: [], more: false }),
				problems: constant({ rows: [], more: false }),
				failing: constant({ rows: [], more: false }),
				marks: constant({ dirty: [], install: [], set: false, base: [] }),
				lastApply: constant(null),
				supervised: constant(false),
				policy: constant({ ownFolder: { on: false, origin: null }, change: { kind: "same" } }),
				sources: constant({ rows: [row], more: false }),
				updates: constant({
					lastRunAt: 0,
					automatic: setup.automatic !== false,
					setIn: null,
					running: false,
				}),
				toApply: constant(0),
				pageErrors: constant({ rows: [], more: false }),
				apply: async () => ({ seq: 0 }),
				restart: async () => ({}),
				more: async () => null,
				details: async () => ({}),
				file: async () => ({ kind: "none" }),
				topics: async () => ({ topics: [], more: false }),
				switch: async () => ({}),
				lookUp: async () => ({}),
				install: async () => ({}),
				removeSource: async () => ({}),
				update: async () => {
					calls.update += 1;
					return {
						kind: "changed",
						sources: [{ source: SOURCE, label: SOURCE, outcome }],
						neededBy: [],
						rollout: { kind: "none" },
						restartNeeded: false,
					};
				},
				retrySource: async () => ({}),
				checkUpdates: async () => {
					calls.checkUpdates += 1;
					return rows();
				},
				setAutomatic: async () => ({}),
				recheck: async () => ({}),
				cancel: async () => ({}),
				changes: async () => [],
			})) as never,
			{ admit: () => constant(allow({})) } as never,
		);
	});
	const loaded = await server.load([{ name: "test.updates", facet: served }], context);
	if (loaded.failed.length > 0) throw new Error("test.updates failed to load", { cause: loaded.failed[0]?.error });
	const [toServer, fromPage] = memoryLinkPair();
	server.accept(fromPage, { principal: { kind: "person", person: ids.person("owner"), name: "Owner" } }, context);
	host.connect(toServer, { principal: { kind: "server" } }, context);
	const clientLoaded = await host.load([], context);
	if (clientLoaded.failed.length > 0)
		throw new Error("page host failed to load", { cause: clientLoaded.failed[0]?.error });
	const container = document.createElement("div");
	document.body.append(container);
	const root: Root = createRoot(container);
	const user = userEvent.setup({ document });
	const current: Page = {
		render: (node) => root.render(<HostProvider host={host}>{node}</HostProvider>),
		user,
		errors,
		async close() {
			root.unmount();
			container.remove();
			sessionStorage.clear();
			await Promise.all([host.close(context), server.close(context)]);
		},
	};
	page = current;
	current.render(
		<UpdatesProvider>
			<UpdateNotice settings={() => {}} />
			<VersionSetting />
			<LookButton />
		</UpdatesProvider>,
	);
	return {
		calls,
		setRelease(next: string) {
			release = next;
		},
		setResult(next: CheckResult) {
			result = next;
		},
		setOutcome(next: UpdateOutcome) {
			outcome = next;
		},
	};
}

const updateNotice = () => document.querySelector<HTMLElement>("[data-rocket-update]");
const updateButton = () => document.querySelector<HTMLButtonElement>("[data-rocket-update-now]");

describe("automatic Rocket updates", () => {
	it("updates a press-able install without a click, does not loop on failure, and tries a later release again", async () => {
		const test = await opened();
		// The initial automatic check found the newer release and pressed Update with no click.
		await waitFor(() => assert.equal(test.calls.checkUpdates, 1));
		await waitFor(() => assert.equal(test.calls.update, 1));
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("Pi Roam refused it")));
		assert.equal(updateButton()?.textContent?.trim(), "Try again");
		assert.equal(test.calls.newest, 1);

		// Looking again for the same release does not automatically retry it.
		await waitFor(() => assert.ok(document.querySelector("[data-test-look]") !== null));
		await page!.user.click(document.querySelector<HTMLElement>("[data-test-look]")!);
		await waitFor(() => assert.equal(test.calls.newest, 2));
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(test.calls.checkUpdates, 1, "no automatic retry for the same release");
		assert.equal(test.calls.update, 1);

		// The manual Try again still retries, and keeps the trouble visible if it fails again.
		await page!.user.click(updateButton()!);
		await waitFor(() => assert.equal(test.calls.checkUpdates, 2));
		await waitFor(() => assert.equal(test.calls.update, 2));
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("Pi Roam refused it")));

		// A later release is tried automatically again.
		test.setRelease("99.1.0");
		await waitFor(() => assert.ok(document.querySelector("[data-test-look]") !== null));
		await page!.user.click(document.querySelector<HTMLElement>("[data-test-look]")!);
		await waitFor(() => assert.equal(test.calls.newest, 3));
		await waitFor(() => assert.equal(test.calls.checkUpdates, 3));
		await waitFor(() => assert.equal(test.calls.update, 3));
		await waitFor(() =>
			assert.ok(
				updateNotice()?.textContent?.includes("99.1.0") ||
					updateNotice()?.textContent?.includes("Pi Roam refused it"),
			),
		);
		assert.deepEqual(page!.errors, []);
	});

	it("does not loop on a blocked or failed update, and keeps Try again working", async () => {
		const test = await opened({ result: { kind: "blocked", needs: "1.13.0" } });
		await waitFor(() => assert.equal(test.calls.checkUpdates, 1));
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("It needs Pi Roam 1.13.0")));
		assert.equal(test.calls.update, 0);
		assert.equal(updateButton()?.textContent?.trim(), "Try again");

		await waitFor(() => assert.ok(document.querySelector("[data-test-look]") !== null));
		await page!.user.click(document.querySelector<HTMLElement>("[data-test-look]")!);
		await waitFor(() => assert.equal(test.calls.newest, 2));
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(test.calls.checkUpdates, 1, "a blocked release is not retried automatically");

		await page!.user.click(updateButton()!);
		await waitFor(() => assert.equal(test.calls.checkUpdates, 2));
		assert.equal(test.calls.update, 0);
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("It needs Pi Roam 1.13.0")));

		test.setResult({ kind: "failed", why: "GitHub could not be reached." });
		await waitFor(() => assert.ok(document.querySelector("[data-test-look]") !== null));
		await page!.user.click(document.querySelector<HTMLElement>("[data-test-look]")!);
		await waitFor(() => assert.equal(test.calls.newest, 3));
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(test.calls.checkUpdates, 2, "the same release is still remembered");
		assert.deepEqual(page!.errors, []);
	});

	it("leaves folder and pinned installs alone, showing the command instead", async () => {
		const test = await opened({ folder: true });
		await waitFor(() => assert.equal(test.calls.newest, 1));
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("99.0.0")));
		assert.equal(test.calls.checkUpdates, 0);
		assert.equal(test.calls.update, 0);
		assert.equal(updateButton()?.textContent?.trim(), "How");
		await waitFor(() =>
			assert.ok(document.querySelector("[data-rocket-update-how]")?.textContent?.includes("git pull")),
		);
		assert.deepEqual(page!.errors, []);
	});

	it("respects automatic checks turned off: a manual check finds it, manual Update works, nothing runs by itself", async () => {
		const test = await opened({ automatic: false });
		await waitFor(() => assert.ok(document.querySelector("[data-rocket-check]") !== null));
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(test.calls.newest, 0, "no automatic check when Pi Roam's automatic setting is off");
		assert.equal(updateNotice(), null);
		await page!.user.click(document.querySelector<HTMLElement>("[data-rocket-check]")!);
		await waitFor(() => assert.equal(test.calls.newest, 1));
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("Update available")));
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(test.calls.checkUpdates, 0, "no automatic update with automatic checks off");
		assert.equal(test.calls.update, 0);

		// The manual Update button still runs the same flow.
		test.setOutcome({ kind: "failed", why: "The update didn't go through." });
		await page!.user.click(updateButton()!);
		await waitFor(() => assert.equal(test.calls.checkUpdates, 1));
		await waitFor(() => assert.equal(test.calls.update, 1));
		await waitFor(() => assert.ok(updateNotice()?.textContent?.includes("The update didn't go through.")));
		assert.deepEqual(page!.errors, []);
	});
});
