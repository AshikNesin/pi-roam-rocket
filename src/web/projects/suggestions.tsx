// What the project offers next, as buttons over the coordinator's composer: a press sends the prompt as the person. A
// part of Pi Roam's composer (its `below` slot), drawn only in this project's own coordinator.

import { CloseSmallIcon, ErrorLine } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useContext, useState } from "react";
import type { Suggestion } from "../../project-contract.ts";
import { type ProjectChat, ProjectChatContext } from "./project-chat.tsx";
import css from "./suggestions.module.css";
import { useActionOn } from "./use-projects.ts";

export function ComposerSuggestions({ where }: ComposerButtonProps) {
	const chat = useContext(ProjectChatContext);
	if (chat === undefined || chat.project.coordinator === "" || where.session !== chat.project.coordinator) return null;
	return <Offered project={chat.project} threads={chat.threads} />;
}

const keyOf = (suggestions: readonly Suggestion[]) => suggestions.map((one) => one.id).join("\n");

function Offered({
	project,
	threads,
}: {
	readonly project: ProjectChat["project"];
	readonly threads: ProjectChat["threads"];
}) {
	const action = useActionOn(project.held);
	const { edit } = project;
	// Merged from the thread's own view, it is still offered here: that offer is out of date.
	const suggestions = project.suggestions.filter(
		(one) => one.id !== `${one.thread}:merge` || threads?.find((thread) => thread.id === one.thread)?.merged !== true,
	);
	const shown = keyOf(suggestions);
	// The ones answered leave at once; the server clears them a moment later. A refusal brings them back.
	const [answered, setAnswered] = useState("");
	if (edit === undefined) return null;

	const answer = async (call: Parameters<typeof action.run>[0]) => {
		setAnswered(shown);
		if ((await action.run(call)).kind !== "done") setAnswered("");
	};
	const gone = suggestions.length === 0 || answered === shown;
	if (gone && action.error === undefined) return null;
	const several = new Set(suggestions.map((one) => one.thread)).size > 1;

	return (
		<div className={css.offered}>
			{gone ? null : (
				<fieldset
					aria-label="Suggestions"
					className={css.row}
					data-rocket-suggestions={suggestions.length}
					key={shown}
				>
					{suggestions.map((one) => (
						<button
							className={css.pill}
							data-rocket-suggestion={one.label}
							key={one.id}
							onClick={() => void answer((ctx) => edit.say({ text: one.prompt }, ctx))}
							title={one.prompt}
							type="button"
						>
							<span>{one.label}</span>
							{several && one.title !== "" ? <small>{one.title}</small> : null}
						</button>
					))}
					<button
						aria-label="Put the suggestions away"
						className={css.away}
						data-rocket-suggestions-away=""
						onClick={() => void answer((ctx) => edit.dismiss({}, ctx))}
						title="Put these away"
						type="button"
					>
						<CloseSmallIcon />
					</button>
				</fieldset>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
