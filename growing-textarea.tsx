// A textarea without the browser's resize grip that grows to fit its text, easing to its new height when typing or a
// pasted block makes it taller (and back again when the text shrinks). Its CSS `max-block-size` caps how tall it gets;
// past that it scrolls.

import { type TextareaHTMLAttributes, useLayoutEffect, useRef } from "react";

const GROW_MS = 180;
const GROW_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

export function GrowingTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
	const ref = useRef<HTMLTextAreaElement>(null);
	const mounted = useRef(false);
	const value = props.value;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the field remeasures whenever its value changes
	useLayoutEffect(() => {
		const area = ref.current;
		if (area === null) return;
		const before = area.getBoundingClientRect().height;
		area.style.height = "auto";
		const style = getComputedStyle(area);
		const border =
			(Number.parseFloat(style.getPropertyValue("border-top-width")) || 0) +
			(Number.parseFloat(style.getPropertyValue("border-bottom-width")) || 0);
		const full = area.scrollHeight + border;
		const max = Number.parseFloat(style.getPropertyValue("max-block-size"));
		const min = Number.parseFloat(style.getPropertyValue("min-block-size")) || 0;
		const next = Math.max(min, Number.isFinite(max) ? Math.min(full, max) : full);
		area.style.height = `${next}px`;
		if (
			mounted.current &&
			before > 0 &&
			Math.abs(before - next) > 0.5 &&
			!window.matchMedia("(prefers-reduced-motion: reduce)").matches
		)
			area.animate([{ height: `${before}px` }, { height: `${next}px` }], {
				duration: GROW_MS,
				easing: GROW_EASE,
			});
		mounted.current = true;
	}, [value]);
	return <textarea {...props} ref={ref} />;
}
