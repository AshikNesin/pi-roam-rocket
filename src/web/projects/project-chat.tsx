// What the coordinator's conversation is drawn with: Pi Roam draws the transcript and the composer, and Rocket's pieces
// inside them (thread chips, reports, suggestions) read their project from here. Outside a project's page (Pi Roam's own
// coding app draws the same transcript) there is none, and they show what the call or the entry itself says.

import { createContext } from "react";
import type { Project, Thread } from "./use-projects.ts";

export type ProjectChat = {
	readonly project: Project;
	/** `undefined` while they load. */
	readonly threads: readonly Thread[] | undefined;
	readonly openThread: (thread: string) => void;
	/** Shows the project's memory beside the chat, the note of this title unfolded. */
	readonly openMemory: (title?: string) => void;
};

export const ProjectChatContext = createContext<ProjectChat | undefined>(undefined);
