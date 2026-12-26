// What an agent wrote, for places that cannot render Markdown (notifications, board cards, single-line summaries).

/** Strips Markdown syntax into readable plain text while keeping code expressions intact. */
export function plain(text: string): string {
	return text
		.replace(/^ {0,3}(?:```|~~~).*(?:\n|$)/gm, "")
		.replace(/!?\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
		.replace(/\*\*(\S(?:[^\n]*?\S)?)\*\*/g, "$1")
		.replace(/`([^`\n]+)`/g, "$1")
		.replace(/^ {0,3}#{1,6} +/gm, "")
		.trim();
}
