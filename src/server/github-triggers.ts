// Webhook dispatch to per-project GitHub triggers: matches installed repositories against enabled triggers, renders
// their safe templates, runs start-thread/tell-coordinator through the project runner, and enriches the delivery note.

import {
	clipText,
	renderTriggerBrief,
	renderTriggerTitle,
	triggerMatchesFacts,
	webhookFacts,
} from "../domain/triggers.ts";
import { RocketGithubStore } from "./github-store.ts";
import { listProjects, runProjectTrigger } from "./projects.ts";
import type { Root } from "./sessions.ts";

/** Delivery+trigger keys accepted while this process lives; the persisted run log also dedupes per project. */
const fired = new Set<string>();
const FIRED_MAX = 2_000;

function remember(key: string) {
	if (fired.size >= FIRED_MAX) {
		const oldest = fired.values().next().value;
		if (oldest !== undefined) fired.delete(oldest);
	}
	fired.add(key);
}

function resultText(result: {
	readonly name: string;
	readonly outcome: "started" | "told" | "skipped" | "error";
	readonly thread: string;
	readonly reason: string;
}): string {
	if (result.outcome === "started") return `${result.name}: started thread ${result.thread}`;
	if (result.outcome === "told") return `${result.name}: told the coordinator`;
	if (result.outcome === "skipped")
		return `${result.name}: skipped${result.reason === "" ? "" : ` (${result.reason})`}`;
	return `${result.name}: error${result.reason === "" ? "" : ` (${result.reason})`}`;
}

/**
 * Dispatches one accepted webhook to matching project triggers in the background. Never throws: a trigger failure
 * leaves the webhook accepted and is recorded in the project's run log instead.
 */
export async function dispatchGithubTriggers(
	root: Root,
	input: { readonly event: string; readonly delivery: string; readonly payload: unknown; readonly at: number },
): Promise<void> {
	try {
		const store = await root.get(RocketGithubStore, {});
		const snapshot = await store.snapshot({}, root);
		if (snapshot.app === null) return;
		const installedRepositories = snapshot.installations.flatMap((installation) =>
			installation.repositories.map((repository) => repository.name),
		);
		const facts = webhookFacts(input.event, input.payload, input.delivery);
		const projects = await listProjects(root);
		const results: {
			readonly name: string;
			readonly outcome: "started" | "told" | "skipped" | "error";
			readonly thread: string;
			readonly reason: string;
		}[] = [];
		let matched = 0;

		for (const project of projects) {
			for (const trigger of project.fields.triggers) {
				if (
					!triggerMatchesFacts(trigger, facts, {
						installedRepositories,
						appSlug: snapshot.app.slug,
					})
				)
					continue;
				matched++;
				const key = input.delivery === "" ? "" : `${input.delivery}\u0000${project.space}\u0000${trigger.id}`;
				if (key !== "" && fired.has(key)) continue;
				if (key !== "") remember(key);

				const title = renderTriggerTitle(trigger.title, facts);
				const brief = renderTriggerBrief(trigger.brief, facts, trigger.do);
				const repository = trigger.repository.trim() !== "" ? trigger.repository : facts.repo.fullName;
				const result = await runProjectTrigger(root, project.space, {
					trigger,
					title,
					brief,
					repository,
					event: input.event,
					action: facts.action,
					repo: facts.repo.fullName,
					delivery: input.delivery,
					at: input.at,
				});
				if (result.duplicate === true) continue;
				results.push({ name: trigger.name, ...result });
			}
		}

		let status = "ignored";
		let note = `Ignored ${input.event} event (no matching trigger).`;
		if (matched > 0 && results.length === 0) return;
		if (results.length > 0) {
			const acted = results.filter((one) => one.outcome === "started" || one.outcome === "told").length;
			const errors = results.filter((one) => one.outcome === "error").length;
			status = acted > 0 ? "ok" : errors > 0 ? "error" : "skipped";
			const label = `${input.event}${facts.action === "" ? "" : `.${facts.action}`}`;
			note = clipText(`${label}: ${results.map(resultText).join("; ")}`, 600);
		}
		await store.updateDelivery({ delivery: input.delivery, status, note }, root);
	} catch {
		// A trigger dispatch failure never breaks the webhook response or other deliveries.
	}
}
