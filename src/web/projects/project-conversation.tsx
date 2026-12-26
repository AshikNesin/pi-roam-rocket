// A session's conversation, Pi Roam's own, in the look Rocket gives it on a task's page.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useComponent, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { memo } from "react";
import styles from "../app.module.css";

const NO_READ = [] as const;

/**
 * Session `session`'s conversation; for a reader who is not let in on it, `closed`. Memoized: a project's page renders
 * at every step of its threads, a conversation only for its own.
 */
export const Conversation = memo(function Conversation({
	session,
	closed,
}: {
	readonly session: SessionId;
	/** What a session a person shares with nobody says to the others. */
	readonly closed: string;
}) {
	const Frame = useComponent(SessionFrame);
	const hold = useWorkspace(session, NO_READ);
	if (hold.kind === "unavailable")
		return (
			<p className={styles.empty} data-rocket-conversation-closed="">
				{closed}
			</p>
		);
	return (
		<div className={styles.task} data-rocket-conversation={session}>
			<div className={styles.body}>{Frame === undefined ? null : <Frame session={session} />}</div>
		</div>
	);
});
