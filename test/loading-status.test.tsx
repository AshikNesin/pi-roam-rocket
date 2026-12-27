// LoadingStatus on a jsdom page: a labelled `<output>` status region, and an empty one when there is no label yet.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { HostProvider } from "@earendil-works/chord/react";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	memoryLinkPair,
	type PiRoamPrincipal,
	Server,
} from "@earendil-works/pi-roam/v1";
import { callerKey } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { waitFor } from "@testing-library/dom";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LoadingStatus } from "../src/web/components/loading-status.tsx";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
	await close?.();
	close = undefined;
});

async function render(node: ReactNode): Promise<HTMLElement> {
	const onError = () => {};
	const server = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		onError,
	});
	const host = createHost<PiRoamPrincipal>({ principalKey: callerKey, onError });
	const [toServer, fromPage] = memoryLinkPair();
	server.accept(fromPage, { principal: { kind: "person", person: ids.person("owner"), name: "Owner" } }, context);
	host.connect(toServer, { principal: { kind: "server" } }, context);
	const loaded = await host.load([], context);
	if (loaded.failed.length > 0) throw new Error("page host failed to load", { cause: loaded.failed[0]?.error });
	const container = document.createElement("div");
	document.body.append(container);
	const root: Root = createRoot(container);
	root.render(<HostProvider host={host}>{node}</HostProvider>);
	close = async () => {
		root.unmount();
		container.remove();
		await Promise.all([host.close(context), server.close(context)]);
	};
	return container;
}

describe("LoadingStatus", () => {
	it("shows its label in a status output region, and stays an empty region without one", async () => {
		const container = await render(<LoadingStatus label="Reading the threads…" />);
		await waitFor(() => {
			const output = container.querySelector("output[data-rocket-loading]");
			assert.ok(output !== null);
			assert.equal(output.textContent, "Reading the threads…");
		});
		const output = container.querySelector("output");
		assert.ok(output !== null);
		assert.equal(output.getAttribute("role"), null, "the output element supplies its status role");
	});

	it("leaves an empty live region when there is no label", async () => {
		const container = await render(<LoadingStatus />);
		await waitFor(() => assert.ok(container.querySelector("output[data-rocket-loading]") !== null));
		assert.equal(container.querySelector("output")?.textContent, "");
	});
});
