// What a project's server shares with the rest of Rocket: the server's own context, and how a session's turn is stopped.

import type { Ctx, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";

export type Root = Ctx<PiRoamPrincipal>;

/** Stops `session`'s running turn, if any. */
export async function halt(ctx: Root, session: string): Promise<void> {
	if (session === "") return;
	const control = await ctx.get(SessionControl, { session: session as SessionId });
	try {
		await control.stop({}, ctx);
	} finally {
		control.release();
	}
}
