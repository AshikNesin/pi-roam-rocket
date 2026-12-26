// The server's own store of threads (`rocket.project-threads`): their patches and the reports they still owe. Its
// contract alone, so a test can hold it; `projects.ts` serves it.

import { bool, int, method, nul, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { rocketPlugin } from "../plugin.ts";

/**
 * A thread that owes its coordinator a report: `since` it was last set to work, by a message or for a review, and
 * `begun` when it first was since the coordinator last heard of it.
 */
export const Owed = obj({ thread: str(), space: str(), since: int(), begun: opt(int()) });
/** A thread that owes a report (see `Owed`). */
export type Owed = Static<typeof Owed>;

/**
 * What the server keeps of threads besides their fields: each one's patch (a file in the Pi's data directory), and the
 * reports still owed. A report is handed over here, on the server's own time: a session's worker may go away the
 * moment its turn ends, and a turn's end that was never heard is found by the sweep.
 */
export const ProjectThreads = rocketPlugin.local("project-threads", {
	version: 1,
	params: {},
	members: {
		/** Adds a piece of a patch at `at`; the first starts it over. Answers why not, "" when it is kept. */
		addPatch: method(obj({ thread: str(), at: int({ min: 0 }), text: str() }), str()),
		/** The thread was set to work: it owes a report. */
		owe: method(obj({ thread: str(), space: str() }), nul()),
		/** Its turn ended: tells the coordinator, once per time it was set to work. */
		settle: method(obj({ thread: str(), said: str(), failed: bool() }), nul()),
		/** Coordinator `session`'s turn starts: by a person's words, or by a thread's report. */
		turn: method(obj({ session: str(), person: bool() }), nul()),
		/** Whether a person started coordinator `session`'s turn. */
		asked: method(obj({ session: str() }), bool()),
		/** It was stopped, put away or deleted: nothing is owed. */
		forgive: method(obj({ thread: str(), patch: bool() }), nul()),
		/** Settles every thread that went idle `grace` ms or more after it was set to work. */
		sweep: method(obj({ grace: int({ min: 0 }) }), nul()),
	},
});
