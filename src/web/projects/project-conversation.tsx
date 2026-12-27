// A session's conversation on a project's page, built from Pi Roam's public pieces (following coding's FrameBody) so
// Rocket opens side views (steps, files, terminals, subagents) in the project's right pane instead of splitting chat.

import type { SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	NotAvailable,
	type SidePartToken,
	useHeld,
	usePreHold,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { MainConversationOf, type MainConversationTold, NOT_TOLD } from "@earendil-works/pi-roam/v1/web/sessions";
import { ConversationCommands, SubagentPane, SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	AttachDrop,
	type OpenConversation,
	OpenConversationProvider,
	preHoldSessionComposer,
	type Quote,
	SessionCommands,
	SessionComposer,
	type SessionComposerHandle,
	type SessionSide,
	SessionSideProvider,
	type SideOpenOptions,
	Transcript,
	TranscriptDock,
	useMarkRead,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "../app.module.css";
import css from "./project-conversation.module.css";
import type { SideRequest } from "./project-side.tsx";

const NO_READ = [] as const;

/**
 * Session `session`'s conversation; for a reader who is not let in on it, `closed`. Memoized: a project's page renders
 * at every step of its threads, a conversation only for its own.
 */
export const Conversation = memo(function Conversation({
	session,
	closed,
	area,
	onOpenSide,
	onCloseSide,
}: {
	readonly session: SessionId;
	/** What a session a person shares with nobody says to the others. */
	readonly closed: string;
	/** Shared area key so the transcript marks a run's line while the project's right pane shows its steps. */
	readonly area: string;
	readonly onOpenSide: (request: SideRequest) => void;
	readonly onCloseSide?: () => void;
}) {
	const held = useWorkspace(session, NO_READ);
	const [{ main, agent }, setTold] = useState<MainConversationTold>(NOT_TOLD);
	// The first main key fills in the loading frame; a later switch of the session's main conversation restarts it.
	const [frame, setFrame] = useState({ main, key: main ?? "" });
	if (main !== undefined && main !== frame.main) setFrame({ main, key: frame.main === undefined ? frame.key : main });
	const denied = held.kind === "unavailable" || agent?.kind === "unavailable";
	const failure = held.kind === "failed" ? held.error : agent?.kind === "failed" ? agent.error : undefined;

	return (
		<>
			<MainConversationOf onTold={setTold} session={session} />
			{denied ? (
				<div className={css.closed} data-rocket-conversation-closed="">
					<NotAvailable />
					{closed === "" ? null : (
						<p className={css.closedText} data-selectable="">
							{closed}
						</p>
					)}
				</div>
			) : failure !== undefined ? (
				<div className={css.notice}>
					<ErrorLine text={failure} />
				</div>
			) : (
				<ConversationBody
					area={area}
					key={frame.key}
					main={main}
					onCloseSide={onCloseSide}
					onOpenSide={onOpenSide}
					session={session}
				/>
			)}
		</>
	);
});

const ConversationBody = memo(function ConversationBody({
	session,
	main,
	area,
	onOpenSide,
	onCloseSide,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey | undefined;
	readonly area: string;
	readonly onOpenSide: (request: SideRequest) => void;
	readonly onCloseSide?: () => void;
}) {
	// Showing the session counts the reader in its presence.
	useHeld(SessionPresence, { session }, NO_READ);
	const { onShown, error: markError } = useMarkRead(session);
	const composer = useRef<SessionComposerHandle>(null);
	const feed = useHeld(AgentConversation, main === undefined ? undefined : { session, conversation: main }, NO_READ);
	const preHold = usePreHold();
	useEffect(() => {
		if (main !== undefined) preHoldSessionComposer(preHold, session, main);
	}, [preHold, session, main]);

	const writes = feed.kind === "ready" && feed.held.can.send !== undefined;
	const loading = main === undefined || feed.kind === "loading";

	const latest = useRef({ main, onOpenSide, onCloseSide });
	latest.current = { main, onOpenSide, onCloseSide };

	const side = useMemo<SessionSide>(
		() => ({
			area,
			open: (target: SidePartToken<unknown> | ThingId, value?: unknown, _options?: SideOpenOptions) => {
				const conversation = latest.current.main;
				if (conversation === undefined) return;
				if (typeof target === "string")
					latest.current.onOpenSide({ kind: "thing", session, conversation, thing: target });
				else latest.current.onOpenSide({ kind: "part", session, conversation, part: target.part, value });
			},
		}),
		[area, session],
	);

	const openConversation = useCallback<OpenConversation>(
		(conversation) => {
			if (conversation === latest.current.main) latest.current.onCloseSide?.();
			else side.open(SubagentPane, conversation);
		},
		[side],
	);

	const quote = useCallback((quoted: Quote) => composer.current?.quote(quoted), []);
	const pickModel = useCallback(() => composer.current?.pickModel(), []);

	return (
		<div className={styles.task} data-rocket-conversation={session}>
			<div className={styles.body}>
				<OpenConversationProvider value={openConversation}>
					<SessionSideProvider value={side}>
						<AttachDrop to={composer}>
							<div className={css.conversation}>
								{markError === undefined ? null : (
									<div className={css.notice}>
										<ErrorLine text={markError} />
									</div>
								)}
								<Transcript
									conversation={main}
									onPickModel={writes ? pickModel : undefined}
									onQuote={writes ? quote : undefined}
									onShown={onShown}
									session={session}
								/>
								<TranscriptDock>
									{loading ? null : (
										<div className={css.dockLine}>
											<SubagentsBar session={session} />
										</div>
									)}
									{writes && main !== undefined ? (
										<SessionComposer conversation={main} key={main} ref={composer} session={session} />
									) : null}
								</TranscriptDock>
							</div>
						</AttachDrop>
						<ConversationCommands session={session} />
						{main === undefined ? null : <SessionCommands conversation={main} session={session} />}
					</SessionSideProvider>
				</OpenConversationProvider>
			</div>
		</div>
	);
});
