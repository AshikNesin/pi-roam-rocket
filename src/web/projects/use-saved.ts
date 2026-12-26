// A setting that saves itself: what a person picks shows at once and is saved behind it, and a refusal puts the saved
// value back with its words.

import type { Context } from "@earendil-works/pi-roam/v1";
import { useEffect, useRef, useState } from "react";
import { useActionOn } from "./use-projects.ts";

/** How long "Saved" stands after a save. */
const SAID_MS = 1_800;

export type SaveState = "" | "saving" | "saved";

export type Saved<T> = {
	/** The value to show: the one being saved, else the saved one. */
	readonly value: T;
	readonly set: (value: T) => void;
	readonly state: SaveState;
	readonly error: string | undefined;
};

/** `saved`, live, and how to change it. Quick changes each count; the last one's end is what is said. */
export function useSaved<T>(
	saved: T,
	held: unknown,
	save: ((value: T, ctx: Context) => Promise<unknown>) | undefined,
): Saved<T> {
	const { overlap, error } = useActionOn(held);
	const [draft, setDraft] = useState<{ readonly value: T } | undefined>(undefined);
	const [state, setState] = useState<SaveState>("");
	const writes = useRef(0);
	useEffect(() => {
		if (state !== "saved") return;
		const timer = setTimeout(() => setState(""), SAID_MS);
		return () => clearTimeout(timer);
	}, [state]);
	const set = async (value: T) => {
		if (save === undefined) return;
		setDraft({ value });
		setState("saving");
		const write = ++writes.current;
		const done = await overlap((ctx) => save(value, ctx));
		if (write !== writes.current) return;
		setDraft(undefined);
		setState(done.kind === "done" ? "saved" : "");
	};
	return { value: draft === undefined ? saved : draft.value, set: (value) => void set(value), state, error };
}
