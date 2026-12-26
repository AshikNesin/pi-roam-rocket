// Fuzzy subsequence ranking for repository names and command palette entries.

/** Ranks how well `name` matches `typed`: lower is better, `-1` for no match. */
export function rank(name: string, typed: string): number {
	const hay = name.toLowerCase();
	const needle = typed.trim().toLowerCase();
	if (needle === "") return 0;
	const at = hay.indexOf(needle);
	// A contiguous run scores best at the start of the string or right after a `/`.
	if (at >= 0) return at === 0 || hay[at - 1] === "/" ? 0 : 1 + at / 1000;
	let from = 0;
	for (const letter of needle) {
		from = hay.indexOf(letter, from) + 1;
		if (from === 0) return -1;
	}
	return 10;
}
