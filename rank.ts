// How well a repository's name answers what is typed in the repository field.

/** Whether every letter of `typed` is in `name` in order, and how well: lower is better, -1 for no match. */
export function rank(name: string, typed: string): number {
	const hay = name.toLowerCase();
	const needle = typed.trim().toLowerCase();
	if (needle === "") return 0;
	const at = hay.indexOf(needle);
	// A run of the typed letters, best at the start of the name or of its repository part.
	if (at >= 0) return at === 0 || hay[at - 1] === "/" ? 0 : 1 + at / 1000;
	let from = 0;
	for (const letter of needle) {
		from = hay.indexOf(letter, from) + 1;
		if (from === 0) return -1;
	}
	return 10;
}
