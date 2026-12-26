// What stands behind a thread's work, newest first: each time it handed over, what it says it checked, and each verdict
// of its reviewer.

import { ago } from "../../domain/task-view.ts";
import type { ThreadProof } from "../../project-contract.ts";
import { Said } from "../components/said.tsx";
import css from "./thread-proof.module.css";
import type { Thread } from "./use-projects.ts";

function Entry({ proof, rounds }: { readonly proof: ThreadProof; readonly rounds: boolean }) {
	const { by, at, round, pass, commit, checked, note } = proof;
	const reviewer = by === "reviewer";
	return (
		<section className={css.entry} data-rocket-proof={by} data-rocket-proof-pass={pass}>
			<header>
				<h3>{reviewer ? "Reviewer" : "Thread"}</h3>
				{rounds ? <span>Round {round}</span> : null}
				{reviewer ? (
					<span className={css.verdict} data-pass={pass}>
						{pass ? "Passed" : "Sent back"}
					</span>
				) : (
					<span>Handed over</span>
				)}
				{commit === "" ? null : <code title={`Commit ${commit}`}>{commit.slice(0, 7)}</code>}
				<span className={css.age}>{ago(at)}</span>
			</header>
			{reviewer && note !== "" ? (
				<div className={css.findings} data-rocket-proof-note="">
					<Said text={note} />
				</div>
			) : null}
			{checked.length > 0 ? (
				<ul>
					{checked.map((one, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: an entry never changes once it is recorded
						<li data-rocket-checked="" key={index}>
							<p>{one.what}</p>
							{one.how === "" ? null : <code>{one.how}</code>}
							{one.saw === "" ? null : <pre>{one.saw}</pre>}
						</li>
					))}
				</ul>
			) : (
				<p className={css.none}>{reviewer ? "It" : "The thread"} doesn't say what it checked.</p>
			)}
			{!reviewer && note !== "" ? (
				<p className={css.untested} data-rocket-proof-note="">
					<strong>Not checked:</strong> {note}
				</p>
			) : null}
		</section>
	);
}

export function ThreadProofs({ thread }: { readonly thread: Thread }) {
	const { proof, workflow } = thread;
	// Without a review there is no second round, and the number says nothing.
	const rounds = workflow.review || proof.some((one) => one.by === "reviewer");
	return (
		<div className={css.proofs} data-rocket-proofs={proof.length}>
			{[...proof].reverse().map((one) => (
				<Entry key={`${one.by}:${one.at}`} proof={one} rounds={rounds} />
			))}
		</div>
	);
}
