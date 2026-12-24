// The rocket plugin on the page: the console app, its kinds' pages, the merge request's form and the CI card.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	BoltIcon,
	ErrorLine,
	type RequestFormProps,
	requestForm,
	thingPage,
	useMessages,
	useThing,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import {
	CiEntry,
	Launchpad,
	type MergeAnswer,
	MergeRequest,
	type MergeRequestInput,
	MissKind,
	ProjectKind,
	RocketApp,
	RunKind,
	TaskKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./rocket-app.module.css";
import { RocketAppView, rocketRoute } from "./rocket-app.tsx";

function MergeForm(form: RequestFormProps<MergeRequestInput, MergeAnswer>) {
	const { t } = useMessages(messages);
	const { input } = form;
	const [comment, setComment] = useState("");
	const hold = useThing(RunKind, form.workspace, input.run as never, ["changesOpened", "tier"] as never);
	const opened =
		hold.kind === "ready" ? (hold.held.data as { changesOpened?: boolean }).changesOpened === true : false;
	const high = input.tier === "high";
	const locked = high && !opened;
	const settled = form.status !== "open";
	const send = (allow: boolean) => {
		if (form.pending || settled || !form.canAnswer) return;
		void form.answer({ allow, comment: comment.trim() });
	};
	return (
		<div className={styles.mergeForm} data-rocket-merge-form="">
			<div className={styles.mergeHead}>
				<span>{input.task}</span>
				<span
					className={`${styles.tag} ${input.tier === "high" ? styles.tierHigh : input.tier === "low" ? styles.tierLow : styles.tierMedium}`}
				>
					{input.tier} tier
				</span>
				{input.pr !== "" ? (
					<a className={styles.link} href={input.pr} rel="noreferrer" target="_blank">
						PR #{input.prNumber}
					</a>
				) : null}
			</div>
			{input.checks.length > 0 ? (
				<ul className={styles.mergeList}>
					{input.checks.map((check, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: ordered checks
						<li key={at}>{check}</li>
					))}
				</ul>
			) : null}
			{settled ? (
				<p className={styles.small}>{form.status === "resolved" ? "Decided." : "Closed."}</p>
			) : (
				<>
					{locked ? (
						<p className={styles.mergeLocked} data-rocket-merge-locked="">
							{t("highLocked")}
						</p>
					) : (
						<p className={styles.small}>{high ? t("highAsk") : t("mediumAsk")}</p>
					)}
					<textarea
						aria-label={t("commentPlaceholder")}
						className={styles.mergeTextarea}
						data-rocket-merge-comment=""
						onChange={(event) => setComment(event.currentTarget.value)}
						placeholder={t("commentPlaceholder")}
						rows={2}
						value={comment}
					/>
					<div className={styles.mergeActions}>
						<button
							className={`${styles.mergeButton} ${styles.mergePrimary}`}
							data-rocket-merge-approve=""
							disabled={locked || form.pending || !form.canAnswer}
							onClick={() => send(true)}
							type="button"
						>
							{t("approve")}
						</button>
						<button
							className={styles.mergeButton}
							data-rocket-merge-sendback=""
							disabled={form.pending || !form.canAnswer}
							onClick={() => send(false)}
							type="button"
						>
							{t("sendBack")}
						</button>
					</div>
				</>
			)}
			{form.failed ? <ErrorLine text="The answer could not be sent." /> : null}
		</div>
	);
}

export default defineFacet((_host, self) => {
	workspacePage(self, Launchpad, { title: messages.message("rocketKind"), icon: BoltIcon });
	thingPage(self, ProjectKind, { title: messages.message("projectKind"), icon: BoltIcon, views: [] });
	thingPage(self, TaskKind, { title: messages.message("taskKind"), icon: BoltIcon, views: [] });
	thingPage(self, RunKind, { title: messages.message("runKind"), icon: BoltIcon, views: [] });
	thingPage(self, MissKind, { title: messages.message("missKind"), icon: BoltIcon, views: [] });
	appView(self, {
		id: RocketApp,
		title: messages.message("app"),
		icon: BoltIcon,
		component: RocketAppView,
		route: rocketRoute,
	});
	requestForm(self, MergeRequest, MergeForm, {
		title: messages.message("mergeRequestTitle"),
		keepDraft: true,
	});
	entryRenderer(self, CiEntry, ({ entry }) => (
		<div data-rocket-ci-card="">
			CI {entry.data.status}
			{entry.data.url !== "" ? (
				<>
					{" "}
					(<a href={entry.data.url}>{entry.data.url}</a>)
				</>
			) : null}
		</div>
	));
	self.contribute(Translations, messages.translations);
});
