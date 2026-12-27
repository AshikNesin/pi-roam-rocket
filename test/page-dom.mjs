// The register for Rocket's jsdom page tests (`node --import ./test/page-dom.mjs …`): a small window before React DOM
// loads, TSX modules compiled on import, and stylesheets as their class names. Needed until those tests move to
// Pi Roam's browser component tests (`@earendil-works/pi-roam/v1/testing/component`).

import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { JSDOM } from "jsdom";

const CLASS_NAMES =
	"export default new Proxy({}, { get: (_styles, name) => (typeof name === 'string' ? name : undefined) });";

registerHooks({
	load: (url, context, next) => {
		if (!url.startsWith("file:")) return next(url, context);
		if (url.endsWith(".css")) return { format: "module", source: CLASS_NAMES, shortCircuit: true };
		if (!url.endsWith(".tsx")) return next(url, context);
		const path = fileURLToPath(url);
		const { code } = transformSync(readFileSync(path, "utf8"), {
			loader: "tsx",
			format: "esm",
			jsx: "automatic",
			sourcemap: "inline",
			sourcefile: path,
			keepNames: true,
			tsconfigRaw: "{}",
		});
		return { format: "module", source: code, shortCircuit: true };
	},
});

process.setSourceMapsEnabled(true);

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
	url: "http://127.0.0.1/",
	pretendToBeVisual: true,
});
const { window } = dom;
window.Element.prototype.scrollIntoView = () => {};
window.Element.prototype.scrollTo = () => {};
window.Element.prototype.getAnimations = () => [];
window.InputEvent.prototype.getTargetRanges = () => [];
window.Range.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 0, 0);
window.Range.prototype.getClientRects = () => Object.assign([], { item: () => null });
window.HTMLElement.prototype.showPopover = () => {};
window.HTMLElement.prototype.hidePopover = () => {};

// A pointer's capture as jsdom has no hit testing, and layout observers that never call back.
const captured = new Map();
window.Element.prototype.setPointerCapture = function (id) {
	captured.set(id, this);
};
window.Element.prototype.releasePointerCapture = function (id) {
	if (captured.get(id) === this) captured.delete(id);
};
window.Element.prototype.hasPointerCapture = function (id) {
	return captured.get(id) === this;
};
class NoLayout {
	observe() {}
	unobserve() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
}
Object.defineProperty(window, "ResizeObserver", { value: NoLayout, configurable: true });
Object.defineProperty(window, "IntersectionObserver", { value: NoLayout, configurable: true });
window.matchMedia ??= () => ({
	matches: false,
	media: "",
	addEventListener() {},
	removeEventListener() {},
	addListener() {},
	removeListener() {},
	dispatchEvent() {
		return false;
	},
});

// Node's AbortSignal in a DOM listener, as a page passes it.
const addEventListener = window.EventTarget.prototype.addEventListener;
window.EventTarget.prototype.addEventListener = function (type, listener, options) {
	if (
		typeof options === "object" &&
		options?.signal !== undefined &&
		!(options.signal instanceof window.AbortSignal)
	) {
		const bridge = new AbortController();
		if (options.signal.aborted) bridge.abort();
		else options.signal.addEventListener("abort", () => bridge.abort(), { once: true });
		return addEventListener.call(this, type, listener, { ...options, signal: bridge.signal });
	}
	return addEventListener.call(this, type, listener, options);
};

const NODE_GLOBALS = new Set(Object.getOwnPropertyNames(globalThis));
const WINDOWS_OWN = new Set(["navigator", "localStorage", "sessionStorage", "Event", "CustomEvent"]);
const EVENT_METHODS = ["addEventListener", "removeEventListener", "dispatchEvent"];
const named = window;
for (const name of [...Object.getOwnPropertyNames(window), ...EVENT_METHODS]) {
	if (NODE_GLOBALS.has(name) && !WINDOWS_OWN.has(name)) continue;
	const value = named[name];
	const read = typeof value === "function" && /^[a-z]/.test(name) ? () => named[name].bind(window) : () => named[name];
	Object.defineProperty(globalThis, name, { get: read, configurable: true });
}
