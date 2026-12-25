// Pure helpers for filtering dead Rocket requests out of Rocket's own Inbox list and count while keeping requests from
// Pi Roam or other plugins intact and preserving cursor-based paging.

import type { RequestId, RequestView, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MergeRequest, QuestionRequest, StoppedRequest } from "./contract.ts";

const ROCKET_TYPES = new Set<string>([MergeRequest.name, QuestionRequest.name, StoppedRequest.name]);

/** Whether `type` is one of Rocket's own request types. */
export const isRocketRequestType = (type: string): boolean => ROCKET_TYPES.has(type);

/**
 * Whether an open waiting row belongs in Rocket's own Inbox list / count:
 * - Requests from Pi Roam or other plugins are always kept.
 * - Rocket requests in `placeId` are kept only if they are still their task's live request (`liveByTask`).
 */
export function isLiveWaitingRow(
	row: Pick<RequestView, "request" | "type" | "workspace" | "input">,
	placeId: WorkspaceId | undefined,
	liveByTask: ReadonlyMap<string, string>,
): boolean {
	if (!isRocketRequestType(row.type)) return true;
	if (placeId !== undefined && row.workspace !== placeId) return true;
	const input = row.input as { readonly task?: unknown } | null;
	if (input === null || typeof input !== "object" || typeof input.task !== "string") return false;
	return liveByTask.get(input.task) === row.request;
}

export type PageSlice<R extends { readonly request: RequestId }> = {
	readonly rows: readonly R[];
	readonly next?: RequestId;
};

/**
 * Fetches `actionablePage` slices until `limit` live rows are gathered or the source ends, so skipped dead Rocket
 * requests never produce short pages or a dangling "Load more" button.
 */
export async function collectLivePage<R extends { readonly request: RequestId }>(
	fetchPage: (after: RequestId | undefined, limit: number) => Promise<PageSlice<R> | undefined>,
	keep: (row: R) => boolean,
	limit: number,
	after?: RequestId,
): Promise<PageSlice<R> | undefined> {
	const kept: R[] = [];
	let cursor = after;
	for (;;) {
		const page = await fetchPage(cursor, limit);
		if (page === undefined)
			return kept.length > 0 ? { rows: kept, ...(cursor === undefined ? {} : { next: cursor }) } : undefined;
		for (const row of page.rows) {
			if (!keep(row)) continue;
			kept.push(row);
			if (kept.length > limit) {
				// We found at least one more live row beyond `limit`, so `next` is the last returned row's id.
				const rows = kept.slice(0, limit);
				return { rows, next: rows.at(-1)!.request };
			}
		}
		if (page.next === undefined) return { rows: kept };
		cursor = page.next;
	}
}

/** Counts all live waiting rows across `actionablePage` (100 rows per page). */
export async function countLiveWaiting<R extends { readonly request: RequestId }>(
	fetchPage: (after: RequestId | undefined, limit: number) => Promise<PageSlice<R> | undefined>,
	keep: (row: R) => boolean,
): Promise<number | undefined> {
	let total = 0;
	let cursor: RequestId | undefined;
	for (;;) {
		const page = await fetchPage(cursor, 100);
		if (page === undefined) return undefined;
		for (const row of page.rows) if (keep(row)) total++;
		if (page.next === undefined) return total;
		cursor = page.next;
	}
}
