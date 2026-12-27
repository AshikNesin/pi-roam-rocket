// A side view (steps, a file, a terminal, a subagent, or a thing) opened from a project's chat inside the right pane.
// Wraps its content in the same SessionSideProvider area as the chat so the transcript keeps its pressed line marked
// and anything opened inside the side view replaces it in place.

import {
	type ManagedRow,
	type SessionId,
	type ThingId,
	ThingPlace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowBackIcon,
	CloseIcon,
	ErrorLine,
	HostedView,
	locatedThing,
	NotAvailable,
	type OnPiece,
	OpenInFullIcon,
	type SidePartToken,
	useHeld,
	useLocate,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	type OpenConversation,
	OpenConversationProvider,
	type SessionPart,
	type SessionSide,
	SessionSideProvider,
	type SideOpenOptions,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";
import css from "./project-view.module.css";

export type SidePart = Extract<SessionPart, { readonly slot: "side" }>;

/** What a conversation asks the project page to open in its right pane. */
export type SideRequest =
	| {
			readonly kind: "part";
			readonly session: SessionId;
			readonly conversation: ConversationKey;
			readonly part: string;
			readonly value: unknown;
	  }
	| {
			readonly kind: "thing";
			readonly session: SessionId;
			readonly conversation: ConversationKey;
			readonly thing: ThingId;
	  };

/** The side view currently open in the project page's right pane. */
export type OpenSide =
	| {
			readonly kind: "part";
			readonly session: SessionId;
			readonly conversation: ConversationKey;
			readonly part: string;
			readonly piece: readonly string[];
			readonly from: "coordinator" | "thread";
	  }
	| {
			readonly kind: "thing";
			readonly session: SessionId;
			readonly conversation: ConversationKey;
			readonly thing: ThingId;
			readonly piece: readonly string[];
			readonly from: "coordinator" | "thread";
	  };

const WORKSPACE = ["workspace"] as const;

type PlacedThing =
	| { readonly kind: "loading" }
	| { readonly kind: "unavailable" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly workspace: WorkspaceId; readonly name: string | undefined };

function usable(row: ManagedRow | undefined): row is ManagedRow {
	return row?.letIn === true && !row.hidden;
}

/** Where a thing opened from `session` is seen from (its home workspace if readable, else from the session). */
function useThingPlace(session: SessionId, thing: ThingId | undefined): PlacedThing {
	const place = useHeld(ThingPlace, thing === undefined ? undefined : { thing }, WORKSPACE);
	const home = place.kind === "ready" && place.held.data.workspace !== "" ? place.held.data.workspace : undefined;
	const fromHome = useLocate(
		thing !== undefined && home !== undefined ? { kind: "thing", workspace: home, thing } : undefined,
	);
	const refused =
		thing !== undefined &&
		(place.kind === "unavailable" ||
			(place.kind === "ready" &&
				(home === undefined ||
					(fromHome.kind !== "loading" && fromHome.kind !== "failed" && !usable(locatedThing(fromHome))))));
	const fromSession = useLocate(refused ? { kind: "thing", workspace: session, thing } : undefined);

	if (thing === undefined || place.kind === "loading") return { kind: "loading" };
	if (place.kind === "failed") return place;
	if (home !== undefined) {
		if (fromHome.kind === "loading") return { kind: "loading" };
		if (fromHome.kind === "failed") return fromHome;
		const row = locatedThing(fromHome);
		if (usable(row)) return { kind: "ready", workspace: home, name: row.name };
	}
	if (fromSession.kind === "loading") return { kind: "loading" };
	if (fromSession.kind === "failed") return fromSession;
	const row = locatedThing(fromSession);
	return usable(row) ? { kind: "ready", workspace: session, name: row.name } : { kind: "unavailable" };
}

/** Reports a side entry's live tab name (for example a subagent's name), clearing it on unmount. */
function PartNameReporter({
	session,
	piece,
	reporter: Reporter,
	onName,
}: {
	readonly session: SessionId;
	readonly piece: readonly string[];
	readonly reporter: NonNullable<SidePart["tabName"]>;
	readonly onName: (name: string | undefined) => void;
}) {
	useEffect(() => () => onName(undefined), [onName]);
	return <Reporter onName={onName} piece={piece} session={session} />;
}

/** Whether Escape from `event` belongs to a field or an open popup rather than closing the side view. */
function escapeTaken(event: KeyboardEvent<HTMLElement>): boolean {
	if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return true;
	const target = event.target;
	if (
		target instanceof HTMLElement &&
		target.closest('input, textarea, [contenteditable], [role="combobox"], [role="menu"], [role="listbox"]') !== null
	)
		return true;
	return document.querySelector('[role="menu"], [role="listbox"]') !== null;
}

export function SidePane({
	view,
	entry,
	area,
	narrow,
	wide,
	closeFullIcon,
	toggleWide,
	back,
	close,
	onOpenSide,
	onPiece,
}: {
	readonly view: OpenSide;
	readonly entry: SidePart | undefined;
	readonly area: string;
	readonly narrow: boolean;
	readonly wide: boolean;
	readonly closeFullIcon: ReactNode;
	readonly toggleWide: () => void;
	readonly back: () => void;
	readonly close: () => void;
	readonly onOpenSide: (request: SideRequest) => void;
	readonly onPiece: OnPiece;
}) {
	const text = useMessageText();
	const root = useRef<HTMLDivElement>(null);
	const [reportedName, setReportedName] = useState<string | undefined>(undefined);
	const thingPlace = useThingPlace(view.session, view.kind === "thing" ? view.thing : undefined);

	// Focus the side container when a new view opens so Escape immediately closes it without stealing scroll.
	const focusKey =
		view.kind === "part"
			? `part:${view.session}:${view.part}:${view.piece.join("/")}`
			: `thing:${view.session}:${view.thing}`;
	const focusedKey = useRef("");
	useEffect(() => {
		if (focusedKey.current === focusKey) return;
		focusedKey.current = focusKey;
		const el = root.current;
		if (el !== null && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
	}, [focusKey]);

	const latest = useRef({ view, onOpenSide, close });
	latest.current = { view, onOpenSide, close };

	const side = useMemo<SessionSide>(
		() => ({
			area,
			open: (target: SidePartToken<unknown> | ThingId, value?: unknown, _options?: SideOpenOptions) => {
				const { session, conversation } = latest.current.view;
				if (typeof target === "string")
					latest.current.onOpenSide({ kind: "thing", session, conversation, thing: target });
				else latest.current.onOpenSide({ kind: "part", session, conversation, part: target.part, value });
			},
		}),
		[area],
	);

	const openConversation = useCallback<OpenConversation>(
		(conversation) => {
			if (conversation === latest.current.view.conversation) latest.current.close();
			else side.open(SubagentPane, conversation);
		},
		[side],
	);

	const title =
		view.kind === "part"
			? entry === undefined
				? "Not available"
				: (reportedName ?? entry.tabTitle(view.piece) ?? text(entry.title))
			: thingPlace.kind === "ready"
				? (thingPlace.name ?? "Item")
				: thingPlace.kind === "loading"
					? "Loading…"
					: "Not available";

	const reporter = view.kind === "part" ? entry?.tabName : undefined;
	const reporterKey = view.kind === "part" ? `${view.session}:${view.part}:${view.piece.join("/")}` : "";

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: pane container catches unhandled Escape while focused
		<div
			className={css.side}
			data-rocket-side={view.kind === "part" ? view.part : view.thing}
			onKeyDown={(event) => {
				if (escapeTaken(event)) return;
				event.preventDefault();
				event.stopPropagation();
				close();
			}}
			ref={root}
			tabIndex={-1}
		>
			{reporter === undefined ? null : (
				<PartNameReporter
					key={reporterKey}
					onName={setReportedName}
					piece={view.piece}
					reporter={reporter}
					session={view.session}
				/>
			)}
			<header className={css.paneHead}>
				<button
					aria-label="Back"
					className={styles.navIcon}
					data-rocket-side-back=""
					onClick={back}
					title="Back"
					type="button"
				>
					<ArrowBackIcon />
				</button>
				<h2 className={css.sideTitle} data-rocket-side-title="" title={title}>
					{title}
				</h2>
				{narrow ? null : (
					<button
						aria-label={wide ? "Show the chat beside it" : "Give it the whole width"}
						aria-pressed={wide}
						className={styles.navIcon}
						data-rocket-thread-expand=""
						onClick={toggleWide}
						title={wide ? "Back to the side" : "Expand"}
						type="button"
					>
						{wide ? closeFullIcon : <OpenInFullIcon />}
					</button>
				)}
				<button
					aria-label="Close"
					className={styles.navIcon}
					data-rocket-side-close=""
					onClick={close}
					title="Close"
					type="button"
				>
					<CloseIcon />
				</button>
			</header>
			<div className={`${styles.task} ${css.sideBody}`}>
				<OpenConversationProvider value={openConversation}>
					<SessionSideProvider value={side}>
						{view.kind === "part" ? (
							entry === undefined ? (
								<div className={css.gone}>
									<NotAvailable />
								</div>
							) : (
								<entry.component
									conversation={view.conversation}
									onPiece={onPiece}
									piece={view.piece}
									session={view.session}
								/>
							)
						) : thingPlace.kind === "loading" ? (
							<LoadingStatus label="Opening…" />
						) : thingPlace.kind === "unavailable" ? (
							<div className={css.gone}>
								<NotAvailable />
							</div>
						) : thingPlace.kind === "failed" ? (
							<div className={css.gone}>
								<ErrorLine text={thingPlace.error} />
							</div>
						) : (
							<HostedView
								onPiece={onPiece}
								piece={view.piece}
								target={{ kind: "thing", workspace: thingPlace.workspace, thing: view.thing }}
							/>
						)}
					</SessionSideProvider>
				</OpenConversationProvider>
			</div>
		</div>
	);
}
