// What an agent wrote, for the places that can't draw Markdown: a notification, a card on the board.

/** `text` without Markdown's marks: links as their words, code and bold as plain text. Anything unsure stays as written. */
export function plain(text: string): string {
	return text
		.replace(/^ {0,3}(?:```|~~~).*(?:\n|$)/gm, "")
		.replace(/!?\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
		.replace(/\*\*(\S(?:[^\n]*?\S)?)\*\*/g, "$1")
		.replace(/`([^`\n]+)`/g, "$1")
		.replace(/^ {0,3}#{1,6} +/gm, "")
		.trim();
}
