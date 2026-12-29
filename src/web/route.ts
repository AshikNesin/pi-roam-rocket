// URL route parsing and formatting for the Rocket app, plus Settings section metadata.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export const VIEWS = [
	"home",
	"inbox",
	"threads",
	"projects",
	"schedules",
	"stats",
	"api",
	"github",
	"settings",
	"notifications",
	"login",
] as const;

export type View = (typeof VIEWS)[number];

/** Tabs shown on an open thread besides its conversation. */
const THREAD_TABS = ["diff", "proof", "reviewer"] as const;
export type ThreadTab = (typeof THREAD_TABS)[number];
const tabOf = (segment: string | undefined): ThreadTab | undefined => THREAD_TABS.find((one) => one === segment);

/** The Inbox's tabs: the threads that need their person, and the stopped ones. */
const INBOX_TABS = ["needs", "stopped"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];
const inboxTabOf = (segment: string | undefined): InboxTab | undefined => INBOX_TABS.find((one) => one === segment);

/**
 * Rocket's piece of the browser URL: Home, a named page (the Inbox with its tab: `inbox/[needs|stopped]`), or a
 * project (`space/<id>`) with the thread open beside it (`t/<thread>[/diff|/proof|/reviewer]`).
 */
export type Screen = {
	readonly view: View;
	/** A project's place (`space/<id>`). */
	readonly space?: string;
	/** The thread open beside its project, and the tab it shows. */
	readonly thread?: string;
	readonly tab?: ThreadTab;
	/** The Inbox's tab; its first, the threads that need their person, when left out. */
	readonly inbox?: InboxTab;
};

export type Go = (screen: Screen) => void;

export const rocketRoute: RouteShape<Screen> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: { view: "home" }, inner: [] };
		const view = VIEWS.find((one) => one !== "home" && one === segments[0]);
		if (view !== undefined && segments.length === 1) return { value: { view }, inner: [] };
		// The Inbox's old All tab is the Threads page now.
		if (segments[0] === "inbox" && segments[1] === "all" && segments.length === 2)
			return { value: { view: "threads" }, inner: [] };
		if (segments[0] === "inbox" && segments.length === 2) {
			const inbox = inboxTabOf(segments[1]);
			if (inbox !== undefined) return { value: { view: "inbox", inbox }, inner: [] };
		}
		// Older Library links land on Threads, whose page every thread has now.
		if (segments[0] === "library") return { value: { view: "threads" }, inner: [] };
		if (segments[0] === "space" && segments[1] !== undefined) {
			const at = { view: "projects", space: segments[1] } as const;
			if (segments.length === 2) return { value: at, inner: [] };
			const thread = segments[2] === "t" ? segments[3] : undefined;
			if (thread !== undefined && segments.length === 4) return { value: { ...at, thread }, inner: [] };
			const tab = tabOf(segments[4]);
			if (thread !== undefined && segments.length === 5 && tab !== undefined)
				return { value: { ...at, thread, tab }, inner: [] };
		}
		// Older links (`/p/<owner>/<name>`, `/p/scratch`, or a task's `/t/<id>`) land on Home: tasks are projects'
		// threads now.
		if (segments[0] === "p" || segments[0] === "t") return { value: { view: "home" }, inner: [] };
		return undefined;
	},
	format: (value) => {
		if (value.space !== undefined)
			return [
				"space",
				value.space,
				...(value.thread !== undefined ? ["t", value.thread, ...(value.tab !== undefined ? [value.tab] : [])] : []),
			];
		if (value.view === "home") return [];
		return value.inbox === undefined ? [value.view] : [value.view, value.inbox];
	},
};

export const UNDER_SETTINGS = [
	["settings", "General"],
	["notifications", "Notifications"],
	["login", "Login"],
	["schedules", "Schedules"],
	["stats", "Stats"],
	["api", "API"],
	["github", "GitHub"],
] as const satisfies readonly (readonly [View, string])[];

export const SETTINGS_GROUPS: readonly { readonly label: string; readonly views: readonly View[] }[] = [
	{ label: "You", views: ["settings", "notifications", "login"] },
	{ label: "Rocket", views: ["schedules", "stats", "api", "github"] },
];

export const settingsLabel = (view: View): string => UNDER_SETTINGS.find(([one]) => one === view)?.[1] ?? view;

export const isUnderSettings = (screen: Screen): boolean =>
	screen.space === undefined && screen.thread === undefined && UNDER_SETTINGS.some(([view]) => view === screen.view);
