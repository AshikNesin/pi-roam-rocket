// When an automation runs next. Times of day are in the automation's own time zone, so "every day at 09:00" stays at
// nine through a daylight-saving change.

import type { Every } from "./contract.ts";

/** A schedule: every `hours` hours, or at `at` (HH:MM in `zone`) every day or weekday. */
export type When = { readonly every: Every; readonly hours: number; readonly at: string; readonly zone: string };

/** `at` as hours and minutes; undefined unless it is HH:MM. */
export function parseTime(at: string): { readonly hour: number; readonly minute: number } | undefined {
	const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at);
	return match === null ? undefined : { hour: Number(match[1]), minute: Number(match[2]) };
}

/** Whether `zone` is a time zone this machine knows. */
export function knownZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

/** The wall clock of `zone` at `at`, read as if it were UTC. */
function wall(at: number, zone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	}).formatToParts(at);
	const of = (type: string) => Number(parts.find((part) => part.type === type)?.value);
	return Date.UTC(of("year"), of("month") - 1, of("day"), of("hour"), of("minute"), of("second"));
}

/** The instant at which `zone`'s wall clock reads `local` (a wall clock read as if UTC). */
function instant(local: number, zone: string): number {
	let at = local - (wall(local, zone) - local);
	// Across a daylight-saving change the first guess is an hour out: once more settles it.
	at = local - (wall(at, zone) - at);
	return at;
}

/** The first run after `now` (ms since the epoch). */
export function nextRun(when: When, now: number): number {
	if (when.every === "hours") return now + when.hours * 3_600_000;
	const time = parseTime(when.at) ?? { hour: 9, minute: 0 };
	const today = wall(now, when.zone);
	const midnight = today - (today % 86_400_000);
	for (let day = 0; day < 8; day++) {
		const local = midnight + day * 86_400_000 + time.hour * 3_600_000 + time.minute * 60_000;
		const weekday = new Date(local).getUTCDay();
		if (when.every === "weekday" && (weekday === 0 || weekday === 6)) continue;
		const at = instant(local, when.zone);
		if (at > now) return at;
	}
	return now + 86_400_000;
}

/** A schedule in words: "Every 6 hours", "Weekdays at 09:00". */
export function inWords(when: When): string {
	if (when.every === "hours") return when.hours === 1 ? "Every hour" : `Every ${when.hours} hours`;
	return `${when.every === "day" ? "Every day" : "Weekdays"} at ${when.at}`;
}

/** The next `count` runs across the automations that are on, soonest first. */
export function upcomingOf<A extends When & { readonly enabled: boolean; readonly nextAt: number }>(
	automations: readonly A[],
	count: number,
): { readonly one: A; readonly at: number }[] {
	const runs: { readonly one: A; readonly at: number }[] = [];
	for (const one of automations) {
		if (!one.enabled) continue;
		let at = one.nextAt;
		for (let more = 0; more < count; more++) {
			runs.push({ one, at });
			at = nextRun(one, at);
		}
	}
	return runs.sort((a, b) => a.at - b.at).slice(0, count);
}
