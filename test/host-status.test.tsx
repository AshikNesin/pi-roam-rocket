// The status bar's host-status readout on a jsdom page with a scripted Chord host: it shows CPU, RAM and free memory
// from the owner-only `hostStatus` method, refreshes on demand through an accessible button, refreshes itself every
// 30 s while visible, pauses while hidden, and keeps failures quiet.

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
import { callerKey } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { waitFor } from "@testing-library/dom";
import { userEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RocketAdmin } from "../src/contract.ts";
import { HostStatus } from "../src/web/components/host-status.tsx";

type Page = {
	render(node: ReactNode): void;
	readonly user: ReturnType<typeof userEvent.setup>;
	readonly errors: unknown[];
	close(): Promise<void>;
};

let page: Page | undefined;
let restoreTimers: (() => void) | undefined;
afterEach(async () => {
	restoreTimers?.();
	restoreTimers = undefined;
	await page?.close();
	page = undefined;
});

type Reading = {
	readonly cpuPercent: number | null;
	readonly ramPercent: number;
	readonly freeBytes: number;
	readonly at: number;
};

/** Opens the HostStatus component on a RocketAdmin stub whose hostStatus answers `first`, then follows `setReading`. */
async function opened(first: Reading | Error, hold = false) {
	let reading = first;
	let release: (() => void) | undefined;
	const gate = hold
		? new Promise<void>((resolve) => {
				release = resolve;
			})
		: undefined;
	const calls = { hostStatus: 0 };
	const intervals: { readonly every: number; readonly tick: () => void }[] = [];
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
				newest: async () => ({}),
				hostStatus: async () => {
					calls.hostStatus += 1;
					if (gate !== undefined && calls.hostStatus === 1) await gate;
					if (reading instanceof Error) throw reading;
					return reading;
				},
				testPushover: async () => ({ ok: true, message: "" }),
				createKey: async () => ({ key: {}, token: "" }),
				removeKey: async () => null,
				startThread: async () => ({ space: "", thread: "" }),
			})) as never,
			{ admit: () => constant(allow({})) } as never,
		);
	});
	const loaded = await server.load([{ name: "test.host-status", facet: served }], context);
	if (loaded.failed.length > 0) throw new Error("test.host-status failed to load", { cause: loaded.failed[0]?.error });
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
			await Promise.all([host.close(context), server.close(context)]);
		},
	};
	page = current;

	// Intercept only the readout's 30 s interval so the test can drive it instead of waiting.
	const realSetInterval = window.setInterval.bind(window);
	const realClearInterval = window.clearInterval.bind(window);
	const fake = new Set<number>();
	window.setInterval = ((handler: TimerHandler, timeout?: number) => {
		if (timeout === 30_000 && typeof handler === "function") {
			intervals.push({ every: timeout, tick: handler as () => void });
			const id = fake.size + 1_000_000;
			fake.add(id);
			return id;
		}
		return realSetInterval(handler, timeout);
	}) as typeof window.setInterval;
	window.clearInterval = ((id?: number) => {
		if (id !== undefined && fake.delete(id)) return;
		realClearInterval(id);
	}) as typeof window.clearInterval;
	restoreTimers = () => {
		window.setInterval = realSetInterval as unknown as typeof window.setInterval;
		window.clearInterval = realClearInterval as unknown as typeof window.clearInterval;
	};

	current.render(<HostStatus />);
	return {
		calls,
		intervals,
		release() {
			release?.();
		},
		setReading(value: Reading | Error) {
			reading = value;
		},
	};
}

const host = () => document.querySelector<HTMLElement>("[data-rocket-host]");
const refresh = () => document.querySelector<HTMLButtonElement>("[data-rocket-host-refresh]");

describe("host-status readout", () => {
	it("shows a loading state until the first reading, then CPU, RAM, free memory and its sampled time", async () => {
		const at = 1_700_000_000_000;
		const test = await opened({ cpuPercent: 70.4, ramPercent: 31.2, freeBytes: 14 * 1024 ** 3, at }, true);
		await waitFor(() => assert.equal(host()?.dataset.rocketHostState, "loading"));
		await waitFor(() => assert.match(host()?.textContent ?? "", /Reading host/));
		await waitFor(() => assert.equal(test.calls.hostStatus, 1));
		assert.equal(host()?.dataset.rocketHostState, "loading");

		test.release();
		await waitFor(() => assert.equal(host()?.dataset.rocketHostState, "ready"));
		await waitFor(() => assert.match(host()?.textContent ?? "", /CPU 70% · RAM 31% · 14G free/));
		assert.equal(host()?.dataset.rocketHostAt, String(at));
		assert.match(host()?.querySelector(".hostWords")?.getAttribute("title") ?? "", /Sampled at/);
		assert.equal(test.intervals.length, 1);
		assert.equal(test.intervals[0]!.every, 30_000);
		assert.deepEqual(page!.errors, []);
	});

	it("marks CPU unknown while there is no tick delta, and its accessible refresh button fetches again", async () => {
		const at = 1_700_000_000_000;
		const test = await opened({ cpuPercent: null, ramPercent: 31.2, freeBytes: 14 * 1024 ** 3, at });
		await waitFor(() => assert.match(host()?.textContent ?? "", /CPU – · RAM 31% · 14G free/));
		assert.equal(host()?.dataset.rocketHostState, "ready");
		assert.equal(host()?.dataset.rocketHostAt, String(at));
		assert.equal(test.calls.hostStatus, 1);

		const button = refresh();
		assert.ok(button !== null);
		assert.equal(button.tagName, "BUTTON");
		assert.equal(button.type, "button");
		assert.equal(button.getAttribute("aria-label"), "Refresh host status");
		assert.equal(button.getAttribute("title"), "Refresh host status");
		assert.ok(button.querySelector("svg[aria-hidden='true']") !== null);
		assert.ok(host()?.className.includes("hostStatus"), "quiet status-bar styling");

		test.setReading({ cpuPercent: 12.2, ramPercent: 50.1, freeBytes: 512 * 1024 ** 2, at: at + 30_000 });
		await page!.user.click(button);
		await waitFor(() => assert.match(host()?.textContent ?? "", /CPU 12% · RAM 50% · 512M free/));
		assert.equal(test.calls.hostStatus, 2);
		assert.equal(host()?.dataset.rocketHostAt, String(at + 30_000));
		assert.deepEqual(page!.errors, []);
	});

	it("refreshes every 30 s while visible and pauses while the page is hidden", async () => {
		const test = await opened({ cpuPercent: 10, ramPercent: 20, freeBytes: 3 * 1024 ** 3, at: Date.now() });
		await waitFor(() => assert.match(host()?.textContent ?? "", /CPU 10% · RAM 20% · 3G free/));
		const tick = test.intervals[0]!.tick;

		const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
		Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
		tick();
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.equal(test.calls.hostStatus, 1, "no automatic read while hidden");
		Object.defineProperty(document, "hidden", hidden ?? { configurable: true, value: false });

		test.setReading({ cpuPercent: 30, ramPercent: 40, freeBytes: 2 * 1024 ** 3, at: Date.now() });
		tick();
		await waitFor(() => assert.match(host()?.textContent ?? "", /CPU 30% · RAM 40% · 2G free/));
		assert.equal(test.calls.hostStatus, 2);
		assert.deepEqual(page!.errors, []);
	});

	it("shows unavailable when no reading can be had, and recovers on the next refresh", async () => {
		const test = await opened(new Error("host is unreachable"));
		await waitFor(() => assert.equal(test.calls.hostStatus, 1));
		await waitFor(() => assert.equal(host()?.dataset.rocketHostState, "unavailable"));
		await waitFor(() => assert.match(host()?.textContent ?? "", /Host unavailable/));
		assert.equal(host()?.dataset.rocketHostAt, undefined);
		assert.ok(refresh() !== null);

		test.setReading({ cpuPercent: 5, ramPercent: 6, freeBytes: 1024 ** 3, at: Date.now() });
		await page!.user.click(refresh()!);
		await waitFor(() => assert.equal(host()?.dataset.rocketHostState, "ready"));
		await waitFor(() => assert.match(host()?.textContent ?? "", /CPU 5% · RAM 6% · 1G free/));
		assert.deepEqual(page!.errors, []);
	});
});
