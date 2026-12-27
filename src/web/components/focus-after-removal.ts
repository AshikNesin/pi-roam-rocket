// After a row action removes something, move the keyboard focus to the next row or a heading instead of letting it
// fall back to the body when the pressed control disappears.

import { useEffect, useRef, useState } from "react";

type Pending = {
	/** Selector for the removed thing; waits until it has left the DOM before moving focus. */
	readonly gone: string;
	/** Where the focus goes once the removal is drawn. */
	readonly next: () => HTMLElement | null;
};

/** Returns a function that schedules focus after `dep` changes and the removed element is gone. */
export function useFocusAfterRemoval(dep: unknown): (gone: string, next: () => HTMLElement | null) => void {
	const pending = useRef<Pending | null>(null);
	const [tick, setTick] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: dep and tick are the triggers that re-run this after render
	useEffect(() => {
		const waiting = pending.current;
		if (waiting === null) return;
		if (waiting.gone !== "" && document.querySelector(waiting.gone) !== null) return;
		pending.current = null;
		const target = waiting.next();
		if (target !== null) target.focus({ preventScroll: true });
	}, [dep, tick]);

	return (gone, next) => {
		pending.current = { gone, next };
		setTick((now) => now + 1);
	};
}
