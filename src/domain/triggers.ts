// Pure GitHub trigger logic: what a webhook payload means, whether a project trigger matches it, bot detection, and
// safe placeholder-only templates. No I/O and no server code, so the server and the page share the same rules.

import type { Trigger } from "../project-contract.ts";

/** The GitHub events Rocket's App subscribes to and project triggers may act on. */
export const TRIGGER_EVENTS = ["issues", "issue_comment", "pull_request", "pull_request_review"] as const;
export type TriggerEvent = (typeof TRIGGER_EVENTS)[number];

/** The actions each event commonly carries, for the trigger form's action picker. */
export const TRIGGER_EVENT_ACTIONS: Readonly<Record<TriggerEvent, readonly string[]>> = {
	issues: [
		"opened",
		"closed",
		"reopened",
		"labeled",
		"unlabeled",
		"edited",
		"assigned",
		"unassigned",
		"milestoned",
		"demilestoned",
	],
	issue_comment: ["created", "edited", "deleted"],
	pull_request: [
		"opened",
		"closed",
		"reopened",
		"synchronize",
		"labeled",
		"unlabeled",
		"edited",
		"ready_for_review",
		"converted_to_draft",
		"assigned",
		"unassigned",
	],
	pull_request_review: ["submitted", "edited", "dismissed"],
};

/** The placeholders a trigger template may name; anything else renders empty. */
export const TRIGGER_PLACEHOLDERS = {
	common: ["event", "action", "repo.full_name", "repo.url", "sender.login", "delivery"],
	issues: ["issue.number", "issue.title", "issue.body", "issue.url", "issue.labels", "issue.author"],
	prs: ["pr.number", "pr.title", "pr.body", "pr.url", "pr.branch", "pr.base", "pr.author", "pr.draft"],
	comments: ["comment.body", "comment.url", "comment.author", "review.state"],
} as const;

/** The longest rendered title, brief and run reason Rocket keeps. */
export const TRIGGER_TITLE_MAX = 200;
export const TRIGGER_BRIEF_MAX = 40_000;
export const TRIGGER_MESSAGE_MAX = 20_000;
export const TRIGGER_REASON_MAX = 500;

/** A parsed view of one webhook payload, independent of the raw JSON shape. */
export type TriggerFacts = {
	readonly event: string;
	readonly action: string;
	readonly delivery: string;
	readonly repo: { readonly fullName: string; readonly url: string };
	readonly sender: { readonly login: string; readonly type: string };
	readonly issue?: {
		readonly number: number;
		readonly title: string;
		readonly body: string;
		readonly url: string;
		readonly labels: readonly string[];
		readonly author: string;
		readonly isPullRequest: boolean;
	};
	readonly pr?: {
		readonly number: number;
		readonly title: string;
		readonly body: string;
		readonly url: string;
		readonly branch: string;
		readonly base: string;
		readonly author: string;
		readonly draft: boolean;
		readonly labels: readonly string[];
	};
	readonly comment?: {
		readonly body: string;
		readonly url: string;
		readonly author: string;
	};
	readonly review?: {
		readonly state: string;
		readonly author: string;
	};
};

type UnknownRecord = Record<string, unknown>;

function recordOf(value: unknown): UnknownRecord | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as UnknownRecord) : undefined;
}

function stringOf(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function numberFrom(value: unknown): number {
	const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
	return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function labelsOf(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const row of value) {
		const name = typeof row === "string" ? row : stringOf(recordOf(row)?.name);
		const trimmed = name.trim();
		if (trimmed !== "" && !out.includes(trimmed)) out.push(trimmed);
	}
	return out;
}

/** Reads one webhook payload into the facts triggers match and templates render. */
export function webhookFacts(event: string, payload: unknown, delivery = ""): TriggerFacts {
	const body = recordOf(payload) ?? {};
	const repository = recordOf(body.repository);
	const fullName = stringOf(repository?.full_name);
	const repoUrl = stringOf(repository?.html_url) || (fullName === "" ? "" : `https://github.com/${fullName}`);
	const sender = recordOf(body.sender);
	const action = stringOf(body.action);

	const issueRow = recordOf(body.issue);
	let issue: TriggerFacts["issue"];
	if (issueRow !== undefined) {
		issue = {
			number: numberFrom(issueRow.number),
			title: stringOf(issueRow.title),
			body: stringOf(issueRow.body),
			url: stringOf(issueRow.html_url),
			labels: labelsOf(issueRow.labels),
			author: stringOf(recordOf(issueRow.user)?.login),
			isPullRequest: issueRow.pull_request !== undefined && issueRow.pull_request !== null,
		};
	}

	const prRow = recordOf(body.pull_request);
	let pr: TriggerFacts["pr"];
	if (prRow !== undefined) {
		pr = {
			number: numberFrom(prRow.number),
			title: stringOf(prRow.title),
			body: stringOf(prRow.body),
			url: stringOf(prRow.html_url),
			branch: stringOf(recordOf(prRow.head)?.ref),
			base: stringOf(recordOf(prRow.base)?.ref),
			author: stringOf(recordOf(prRow.user)?.login),
			draft: prRow.draft === true,
			labels: labelsOf(prRow.labels),
		};
	}

	const commentRow = recordOf(body.comment);
	const comment =
		commentRow === undefined
			? undefined
			: {
					body: stringOf(commentRow.body),
					url: stringOf(commentRow.html_url),
					author: stringOf(recordOf(commentRow.user)?.login),
				};

	const reviewRow = recordOf(body.review);
	const review =
		reviewRow === undefined
			? undefined
			: {
					state: stringOf(reviewRow.state),
					author: stringOf(recordOf(reviewRow.user)?.login),
				};

	return {
		event,
		action,
		delivery,
		repo: { fullName, url: repoUrl },
		sender: { login: stringOf(sender?.login), type: stringOf(sender?.type) },
		...(issue === undefined ? {} : { issue }),
		...(pr === undefined ? {} : { pr }),
		...(comment === undefined ? {} : { comment }),
		...(review === undefined ? {} : { review }),
	};
}

/** The login the `author` filter compares against, by what the event is about. */
export function authorOf(facts: TriggerFacts): string {
	if (facts.event === "issue_comment") return facts.comment?.author || facts.issue?.author || facts.sender.login;
	if (facts.event === "pull_request_review") return facts.review?.author || facts.pr?.author || facts.sender.login;
	if (facts.event === "pull_request") return facts.pr?.author || facts.sender.login;
	return facts.issue?.author || facts.pr?.author || facts.sender.login;
}

/** Every label the event's issue or pull request carries. */
export function labelsOfFacts(facts: TriggerFacts): readonly string[] {
	return facts.pr?.labels ?? facts.issue?.labels ?? [];
}

/** Whether `sender` is a bot: GitHub's Bot type, a `[bot]` login, or this App's own bot login. */
export function isBotSender(facts: Pick<TriggerFacts, "sender">, appSlug = ""): boolean {
	if (facts.sender.type.toLowerCase() === "bot") return true;
	const login = facts.sender.login.trim().toLowerCase();
	if (login === "") return false;
	if (login.endsWith("[bot]")) return true;
	const slug = appSlug.trim().toLowerCase();
	return slug !== "" && login === `${slug}[bot]`;
}

/** The normalized installed repositories set (case-insensitive names). */
export function installedSet(repositories: readonly string[]): Set<string> {
	const set = new Set<string>();
	for (const one of repositories) {
		const name = one.trim().toLowerCase();
		if (name !== "") set.add(name);
	}
	return set;
}

/** What matching needs beyond the trigger and the payload. */
export type TriggerMatchOptions = {
	/** The repositories installed under the connected App; triggers only act on these. */
	readonly installedRepositories: readonly string[];
	/** The connected App's slug, so its own bot login is ignored too. */
	readonly appSlug?: string;
};

/** Whether `trigger` matches already-parsed `facts`. Disabled triggers and uninstalled repositories never match. */
export function triggerMatchesFacts(
	trigger: Pick<
		Trigger,
		"enabled" | "repository" | "event" | "action" | "labels" | "author" | "branch" | "ignoreBots"
	>,
	facts: TriggerFacts,
	options: TriggerMatchOptions,
): boolean {
	if (!trigger.enabled) return false;
	if (trigger.event !== facts.event) return false;

	const repo = facts.repo.fullName.trim().toLowerCase();
	if (repo === "" || !installedSet(options.installedRepositories).has(repo)) return false;
	const wantedRepo = trigger.repository.trim().toLowerCase();
	if (wantedRepo !== "" && wantedRepo !== repo) return false;

	const wantedAction = trigger.action.trim().toLowerCase();
	if (wantedAction !== "" && facts.action.trim().toLowerCase() !== wantedAction) return false;

	if (trigger.ignoreBots !== false && isBotSender(facts, options.appSlug ?? "")) return false;

	const present = new Set(labelsOfFacts(facts).map((one) => one.trim().toLowerCase()));
	for (const wanted of trigger.labels ?? []) {
		const name = wanted.trim().toLowerCase();
		if (name !== "" && !present.has(name)) return false;
	}

	const wantedAuthor = trigger.author.trim().toLowerCase();
	if (wantedAuthor !== "" && authorOf(facts).trim().toLowerCase() !== wantedAuthor) return false;

	const wantedBranch = trigger.branch.trim();
	if (wantedBranch !== "" && facts.pr?.branch !== wantedBranch) return false;

	return true;
}

/** Whether `trigger` matches a raw webhook payload. */
export function triggerMatches(
	trigger: Parameters<typeof triggerMatchesFacts>[0],
	input: TriggerMatchOptions & {
		readonly event: string;
		readonly payload: unknown;
		readonly delivery?: string;
	},
): boolean {
	return triggerMatchesFacts(trigger, webhookFacts(input.event, input.payload, input.delivery ?? ""), input);
}

/** The whitelisted placeholder values for `facts`. */
export function templateValues(facts: TriggerFacts): Map<string, string> {
	const values = new Map<string, string>();
	const set = (key: string, value: string | number | boolean) => values.set(key, String(value));
	set("event", facts.event);
	set("action", facts.action);
	set("repo.full_name", facts.repo.fullName);
	set("repo.url", facts.repo.url);
	set("sender.login", facts.sender.login);
	set("delivery", facts.delivery);
	if (facts.issue !== undefined) {
		set("issue.number", facts.issue.number === 0 ? "" : String(facts.issue.number));
		set("issue.title", facts.issue.title);
		set("issue.body", facts.issue.body);
		set("issue.url", facts.issue.url);
		set("issue.labels", facts.issue.labels.join(", "));
		set("issue.author", facts.issue.author);
	}
	if (facts.pr !== undefined) {
		set("pr.number", facts.pr.number === 0 ? "" : String(facts.pr.number));
		set("pr.title", facts.pr.title);
		set("pr.body", facts.pr.body);
		set("pr.url", facts.pr.url);
		set("pr.branch", facts.pr.branch);
		set("pr.base", facts.pr.base);
		set("pr.author", facts.pr.author);
		set("pr.draft", facts.pr.draft ? "true" : "false");
	}
	if (facts.comment !== undefined) {
		set("comment.body", facts.comment.body);
		set("comment.url", facts.comment.url);
		set("comment.author", facts.comment.author);
	}
	if (facts.review !== undefined) set("review.state", facts.review.state);
	return values;
}

/** Clips `text` to at most `max` characters, marking a cut with an ellipsis when there is room. */
export function clipText(text: string, max: number): string {
	if (max <= 0) return "";
	if (text.length <= max) return text;
	if (max === 1) return "…";
	return `${text.slice(0, max - 1)}…`;
}

/**
 * Renders a trigger template: only `{{name}}` placeholders from `templateValues` are substituted, unknown names render
 * empty, and the result is bounded to `maxLength`. Never evaluates code.
 */
export function renderTemplate(template: string, facts: TriggerFacts, maxLength = TRIGGER_BRIEF_MAX): string {
	const values = templateValues(facts);
	const rendered = template.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_whole, key: string) => values.get(key.trim()) ?? "");
	return rendered.length > maxLength ? rendered.slice(0, maxLength) : rendered;
}

/** A clear default title for `facts`: "Issue #123: <title>", "PR #45: <title>", or a fallback. */
export function defaultTitle(facts: TriggerFacts): string {
	let title = "";
	if (facts.pr !== undefined) {
		const number = facts.pr.number === 0 ? "" : `#${facts.pr.number}`;
		title = [`PR ${number}`.trim(), facts.pr.title.trim()].filter((part) => part !== "").join(": ");
	} else if (facts.issue !== undefined) {
		const number = facts.issue.number === 0 ? "" : `#${facts.issue.number}`;
		title = [`Issue ${number}`.trim(), facts.issue.title.trim()].filter((part) => part !== "").join(": ");
	}
	if (title === "") title = `${facts.event} on ${facts.repo.fullName}`.trim();
	return clipText(title, TRIGGER_TITLE_MAX);
}

/** The title a trigger uses: its template rendered (single line, bounded), else the default title. */
export function renderTriggerTitle(template: string, facts: TriggerFacts): string {
	const rendered =
		template.trim() === ""
			? defaultTitle(facts)
			: renderTemplate(template, facts, TRIGGER_TITLE_MAX).replace(/\s+/g, " ").trim() || defaultTitle(facts);
	return clipText(rendered, TRIGGER_TITLE_MAX);
}

/** The brief or coordinator message a trigger renders; started threads add a source reference when missing. */
export function renderTriggerBrief(
	template: string,
	facts: TriggerFacts,
	doAction: "start-thread" | "tell-coordinator",
): string {
	const max = doAction === "tell-coordinator" ? TRIGGER_MESSAGE_MAX : TRIGGER_BRIEF_MAX;
	let brief = renderTemplate(template, facts, max).trim();
	if (doAction === "start-thread" && brief !== "") {
		const url = facts.pr?.url || facts.issue?.url || facts.comment?.url || "";
		if (url === "" || !brief.includes(url)) {
			const source = sourceLine(facts);
			if (source !== "") {
				const room = TRIGGER_BRIEF_MAX - source.length - 2;
				brief = room > 0 ? `${brief.slice(0, room)}\n\n${source}` : source.slice(0, TRIGGER_BRIEF_MAX);
			}
		}
	}
	return brief;
}

/** A short reference to the source issue, pull request or event, appended to a started thread's brief. */
export function sourceLine(facts: TriggerFacts): string {
	const label = `${facts.event}${facts.action === "" ? "" : `.${facts.action}`}`;
	const subject =
		facts.pr !== undefined && facts.pr.number > 0
			? `PR #${facts.pr.number}`
			: facts.issue !== undefined && facts.issue.number > 0
				? `Issue #${facts.issue.number}`
				: "";
	const url = facts.pr?.url || facts.issue?.url || facts.comment?.url || facts.repo.url;
	const parts = [`From GitHub: ${label}`, subject, facts.repo.fullName, url].filter((part) => part !== "");
	return parts.join(" · ");
}

/** Newest first, bounded to `max` runs. */
export function pushTriggerRun<T>(runs: readonly T[], run: T, max: number): T[] {
	return [run, ...runs].slice(0, max);
}

/** A sample webhook payload for the trigger form's preview; never leaves the page. */
export function sampleWebhook(
	event: TriggerEvent,
	repo = "octo/sample",
): { readonly event: TriggerEvent; readonly delivery: string; readonly payload: unknown } {
	const repository = { full_name: repo, html_url: `https://github.com/${repo}` };
	const sender = { login: "octocat", type: "User" };
	const issue = {
		number: 123,
		title: "Login fails for names with spaces",
		body: "People with a space in their name cannot log in.",
		html_url: `https://github.com/${repo}/issues/123`,
		labels: [{ name: "bug" }, { name: "triage" }],
		user: { login: "octocat" },
	};
	const pr = {
		number: 45,
		title: "Trim names at login",
		body: "Trims the name before the lookup and adds a test.",
		html_url: `https://github.com/${repo}/pull/45`,
		labels: [{ name: "bug" }],
		user: { login: "octocat" },
		head: { ref: "fix/trim-login" },
		base: { ref: "main" },
		draft: false,
	};
	if (event === "issues")
		return { event, delivery: "sample-delivery", payload: { action: "opened", repository, sender, issue } };
	if (event === "issue_comment") {
		return {
			event,
			delivery: "sample-delivery",
			payload: {
				action: "created",
				repository,
				sender,
				issue,
				comment: {
					body: "I can reproduce this on my machine.",
					html_url: `https://github.com/${repo}/issues/123#issuecomment-1`,
					user: { login: "octocat" },
				},
			},
		};
	}
	if (event === "pull_request")
		return {
			event,
			delivery: "sample-delivery",
			payload: { action: "opened", repository, sender, pull_request: pr },
		};
	return {
		event,
		delivery: "sample-delivery",
		payload: {
			action: "submitted",
			repository,
			sender,
			pull_request: pr,
			review: { state: "approved", user: { login: "reviewer" } },
		},
	};
}
