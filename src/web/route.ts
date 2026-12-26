// URL route parsing and formatting for the Rocket app, plus Settings section metadata.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export const VIEWS = [
	"home",
	"feed",
	"board",
	"projects",
	"automations",
	"stats",
	"api",
	"settings",
	"notifications",
	"login",
] as const;

export type View = (typeof VIEWS)[number];

/** Tabs shown on an open task besides its builder chat. */
const TASK_TABS = ["diff", "proof", "reviewer"] as const;
export type TaskTab = (typeof TASK_TABS)[number];
const tabOf = (segment: string | undefined): TaskTab | undefined => TASK_TABS.find((one) => one === segment);

/** Rocket's piece of the browser URL: Home, a named page, a task (`t/<id>[/diff|/proof|/reviewer]`), or a project (`space/<id>`). */
export type Screen = {
	readonly view: View;
	readonly task: string | null;
	readonly tab?: TaskTab;
	/** A project's place (`space/<id>`): its coordinator, and the thread open beside it (`/t/<thread>[/diff|/proof|/reviewer]`). */
	readonly space?: string;
	readonly thread?: string;
};

export type Go = (screen: Screen) => void;

export const rocketRoute: RouteShape<Screen> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: { view: "home", task: null }, inner: [] };
		const view = VIEWS.find((one) => one !== "home" && one === segments[0]);
		if (view !== undefined && segments.length === 1) return { value: { view, task: null }, inner: [] };
		if (segments[0] === "t" && segments[1] !== undefined) {
			const tab = tabOf(segments[2]);
			if (segments.length === 2) return { value: { view: "home", task: segments[1] }, inner: [] };
			if (segments.length === 3 && tab !== undefined)
				return { value: { view: "home", task: segments[1], tab }, inner: [] };
		}
		if (segments[0] === "space" && segments[1] !== undefined) {
			const at = { view: "projects", task: null, space: segments[1] } as const;
			if (segments.length === 2) return { value: at, inner: [] };
			const thread = segments[2] === "t" ? segments[3] : undefined;
			if (thread !== undefined && segments.length === 4) return { value: { ...at, thread }, inner: [] };
			const tab = tabOf(segments[4]);
			if (thread !== undefined && segments.length === 5 && tab !== undefined)
				return { value: { ...at, thread, tab }, inner: [] };
		}
		// Old per-repository links (`/p/<owner>/<name>` or `/p/scratch`, optionally with `/t/<task>[/<tab>]`) land on Home or that task.
		if (segments[0] === "p") {
			const names = segments[1] === "scratch" ? 2 : 3;
			if (segments.length === names && segments[names - 1] !== undefined)
				return { value: { view: "home", task: null }, inner: [] };
			if (segments.length === names + 2 && segments[names] === "t" && segments[names + 1] !== undefined)
				return { value: { view: "home", task: segments[names + 1]! }, inner: [] };
			const tab = tabOf(segments[names + 2]);
			if (
				segments.length === names + 3 &&
				segments[names] === "t" &&
				segments[names + 1] !== undefined &&
				tab !== undefined
			)
				return { value: { view: "home", task: segments[names + 1]!, tab }, inner: [] };
		}
		return undefined;
	},
	format: (value) => {
		if (value.space !== undefined)
			return [
				"space",
				value.space,
				...(value.thread !== undefined ? ["t", value.thread, ...(value.tab !== undefined ? [value.tab] : [])] : []),
			];
		const task = value.task === null ? [] : ["t", value.task, ...(value.tab !== undefined ? [value.tab] : [])];
		return value.task !== null ? task : value.view === "home" ? [] : [value.view];
	},
};

export const UNDER_SETTINGS = [
	["settings", "General"],
	["notifications", "Notifications"],
	["login", "Login"],
	["automations", "Automations"],
	["stats", "Stats"],
	["api", "API"],
] as const satisfies readonly (readonly [View, string])[];

export const SETTINGS_GROUPS: readonly { readonly label: string; readonly views: readonly View[] }[] = [
	{ label: "You", views: ["settings", "notifications", "login"] },
	{ label: "Rocket", views: ["automations", "stats", "api"] },
];

export const settingsLabel = (view: View): string => UNDER_SETTINGS.find(([one]) => one === view)?.[1] ?? view;

export const isUnderSettings = (screen: Screen): boolean =>
	screen.space === undefined && screen.task === null && UNDER_SETTINGS.some(([view]) => view === screen.view);
