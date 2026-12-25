// A task's proof: what shows that it was done right, on one page a person can read before merging. What the agents say
// they checked is theirs and says so; GitHub's checks are GitHub's.

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "./app.module.css";
import { ago, type Task } from "./app.tsx";
import type { Checked, Evidence, ProofEntry } from "./contract.ts";
import { Said } from "./said.tsx";

/** Where the task stands, in one sentence that claims no more than was shown. */
function verdictOf(task: Task, review: ProofEntry | undefined): { tone: "ready" | "waiting" | "none"; text: string } {
	const objects = review !== undefined && !review.pass;
	switch (task.status) {
		case "merged":
			return objects
				? { tone: "waiting", text: "Merged with the reviewer's objections open." }
				: { tone: "ready", text: review === undefined ? "Merged." : "Reviewed, passed and merged." };
		case "ready":
			return objects
				? { tone: "waiting", text: "The reviewer still objects. You decide." }
				: {
						tone: "ready",
						text:
							review !== undefined && review.github.length === 0
								? "Built and reviewed, with no checks from GitHub. Yours to merge."
								: "Built, checked and reviewed. Yours to merge.",
					};
		case "reviewing":
			return { tone: "none", text: "Built. A reviewer is reading it now." };
		case "stopped":
			return { tone: "waiting", text: "Stopped before it was finished." };
		default:
			return objects
				? { tone: "waiting", text: "The reviewer sent it back. The builder is fixing it." }
				: { tone: "none", text: "Being built. Nothing is shown to work yet." };
	}
}

const PASSED = ["SUCCESS"];
const LEFT_OUT = ["NEUTRAL", "SKIPPED"];

function Checks({ rows }: { readonly rows: readonly Checked[] }) {
	return (
		<ul className={styles.proofList}>
			{rows.map((row, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: an entry never changes once written
				<li data-rocket-checked="" key={at}>
					<p>{row.what}</p>
					{row.how !== "" ? <code>{row.how}</code> : null}
					{row.saw !== "" ? <pre>{row.saw}</pre> : null}
				</li>
			))}
		</ul>
	);
}

/** A kept file's bytes as an address this page can show, read a piece at a time once `wanted`. */
function useFile(task: Task, file: Evidence, wanted: boolean): { url: string | undefined; failed: boolean } {
	const action = useAction();
	const { run } = action;
	const [url, setUrl] = useState<string>();
	const [failed, setFailed] = useState(false);
	const read = task.can.read?.evidence;
	useEffect(() => {
		if (!wanted || read === undefined) return;
		let made: string | undefined;
		let current = true;
		void run(async (ctx) => {
			const pieces: Uint8Array<ArrayBuffer>[] = [];
			for (let from = 0; current && from < file.size; ) {
				const { bytes } = (await read({ id: file.id, from }, ctx)) as { bytes: Uint8Array<ArrayBuffer> };
				if (bytes.length === 0) break;
				pieces.push(bytes);
				from += bytes.length;
			}
			return pieces;
		}).then((got) => {
			if (!current) return;
			if (got.kind !== "done") return setFailed(true);
			made = URL.createObjectURL(new Blob(got.value, { type: file.type }));
			setUrl(made);
		});
		return () => {
			current = false;
			if (made !== undefined) URL.revokeObjectURL(made);
		};
	}, [read, run, wanted, file.id, file.size, file.type]);
	return { url, failed };
}

/** One picture or recording. A picture shows at once and widens on a click; a recording is read when it is played. */
function Shown({ task, file }: { readonly task: Task; readonly file: Evidence }) {
	const video = file.type.startsWith("video/");
	const [open, setOpen] = useState(false);
	const { url, failed } = useFile(task, file, open || !video);
	const size = `${(file.size / 1024 / 1024).toFixed(1)} MB`;
	return (
		<figure
			className={open ? styles.shownWide : undefined}
			data-rocket-shown={failed ? "failed" : url === undefined ? "waiting" : file.type}
		>
			{failed ? (
				<span className={styles.shownWait}>This file could not be read.</span>
			) : video && url !== undefined ? (
				<video autoPlay controls muted playsInline src={url} />
			) : video ? (
				<button className={styles.shownWait} data-rocket-play="" onClick={() => setOpen(true)} type="button">
					{open ? "Loading…" : `Play the recording · ${size}`}
				</button>
			) : url === undefined ? (
				<span className={styles.shownWait}>Loading…</span>
			) : (
				<button
					aria-expanded={open}
					onClick={() => setOpen(!open)}
					title={open ? "Smaller" : "Larger"}
					type="button"
				>
					<img alt={file.caption} src={url} />
				</button>
			)}
			{file.caption !== "" ? <figcaption>{file.caption}</figcaption> : null}
		</figure>
	);
}

const Gallery = ({ task, files }: { readonly task: Task; readonly files: readonly Evidence[] }) =>
	files.length === 0 ? null : (
		<div className={styles.shown}>
			{files.map((file) => (
				<Shown file={file} key={file.id} task={task} />
			))}
		</div>
	);

const Commit = ({ entry }: { readonly entry: ProofEntry }) =>
	entry.commit === "" ? null : <code title={entry.commit}>{entry.commit.slice(0, 7)}</code>;

export function ProofPage({ task }: { readonly task: Task }) {
	const built = task.proof.findLast((one) => one.by === "builder");
	const reviews = task.proof.filter((one) => one.by === "reviewer").reverse();
	const last = task.proof.at(-1);
	const verdict = verdictOf(task, reviews[0]);
	return (
		<article className={styles.proof} data-rocket-proof={task.proof.length}>
			<p className={styles.proofVerdict}>
				<span className={`${styles.dot} ${verdict.tone === "none" ? "" : styles[verdict.tone]}`} />
				{verdict.text}
			</p>
			<h2 className={styles.heading}>Asked for</h2>
			<p className={styles.proofGoal}>{task.goal}</p>
			{built === undefined ? (
				task.pr !== "" ? (
					<p className={styles.proofNone}>This was handed over before Rocket kept proof.</p>
				) : null
			) : (
				<>
					<h2 className={styles.heading}>
						The builder says it checked <Commit entry={built} />
					</h2>
					<Gallery files={built.seen} task={task} />
					<Checks rows={built.checked} />
					{built.untested !== "" ? (
						<>
							<h2 className={styles.heading}>Not tested</h2>
							<p className={styles.proofGoal} data-rocket-untested="">
								{built.untested}
							</p>
						</>
					) : null}
				</>
			)}
			{last !== undefined ? (
				<>
					<h2 className={styles.heading}>
						GitHub's checks <Commit entry={last} />
					</h2>
					{last.github.length === 0 ? (
						<p className={styles.proofNone}>
							GitHub ran no checks on this pull request. Only the agents' own checks stand behind it.
						</p>
					) : (
						<ul className={styles.proofChecks}>
							{last.github.map((one, at) => {
								const state = one.state.toUpperCase();
								return (
									// biome-ignore lint/suspicious/noArrayIndexKey: an entry never changes once written
									<li data-rocket-check={state} key={at}>
										<span
											className={`${styles.dot} ${PASSED.includes(state) ? styles.ready : LEFT_OUT.includes(state) ? "" : styles.stopped}`}
										/>
										{one.url.startsWith("https://") ? (
											<a href={one.url} rel="noreferrer" target="_blank">
												{one.name}
											</a>
										) : (
											<span>{one.name}</span>
										)}
										<small>
											{PASSED.includes(state) ? "passed" : state.toLowerCase().replaceAll("_", " ")}
										</small>
									</li>
								);
							})}
						</ul>
					)}
				</>
			) : null}
			{reviews.map((review) => (
				<section data-rocket-review={review.pass ? "pass" : "fail"} key={review.at}>
					<h2 className={styles.heading}>
						Review round {review.round} · {review.pass ? "passed" : "sent back"} · {ago(review.at)}{" "}
						<Commit entry={review} />
					</h2>
					{review.findings !== "" ? (
						<div className={styles.proofFindings}>
							<Said text={review.findings} />
						</div>
					) : null}
					<Gallery files={review.seen} task={task} />
					<Checks rows={review.checked} />
				</section>
			))}
		</article>
	);
}
