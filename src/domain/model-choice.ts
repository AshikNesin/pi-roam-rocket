// Which model Rocket's picker shows before its person picks one, and the model it remembers for next time: Pi Roam's
// session defaults' model (the default new sessions start with) while it is offered, else the model picked here last
// time while it is still offered; with neither, the caller falls back to Pi Roam's `firstOffered` (what a new session
// whose defaults name none starts with). The last pick is kept on this device, as the quick switch is.

import { type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";

/** Where the model picked last time is kept on this device (its `localStorage` key). */
export const MODEL_KEY = "rocket.model";

/** Whether `choice`'s provider still offers its model among `models`. */
export function isOffered(models: readonly ProviderRows[], choice: ModelChoice): boolean {
	return models.some(
		(row) => row.provider === choice.provider && row.models.some((info) => info.model === choice.model),
	);
}

/**
 * The model the picker shows before its person picks one, and so what a send uses: `defaults` (Pi Roam's session
 * defaults' model) while offered, else `last` (the model picked here last time) while offered; `null` while `models`
 * loads, when neither is offered, or when none is chosen.
 */
export function preferredModel(
	models: readonly ProviderRows[] | undefined,
	defaults: ModelChoice | null,
	last: ModelChoice | null,
): ModelChoice | null {
	if (models === undefined) return null;
	if (defaults !== null && isOffered(models, defaults)) return defaults;
	return last !== null && isOffered(models, last) ? last : null;
}

/** The model kept in `stored` (the device's text for `MODEL_KEY`, `null` when none): `null` if none or unreadable. */
export function storedModel(stored: string | null): ModelChoice | null {
	if (stored === null) return null;
	try {
		const value: unknown = JSON.parse(stored);
		if (typeof value !== "object" || value === null) return null;
		const { provider, model, thinking } = value as Record<string, unknown>;
		if (typeof provider !== "string" || provider === "" || typeof model !== "string" || model === "") return null;
		if (typeof thinking !== "string" || !(THINKING_LEVELS as readonly string[]).includes(thinking)) return null;
		return {
			provider: provider as ModelChoice["provider"],
			model: model as ModelChoice["model"],
			thinking: thinking as ModelChoice["thinking"],
		};
	} catch {
		return null;
	}
}
