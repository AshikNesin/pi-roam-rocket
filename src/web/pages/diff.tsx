// A diff drawn via `@pierre/diffs` inside per-file shadow roots (keeping constructed stylesheets bounded and
// CSP-compliant without inline `<style>` tags).

import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { FileDiff } from "../../contract.ts";
import styles from "../app.module.css";
import { LoadingStatus } from "../components/loading-status.tsx";

/** Bounded cache of constructed `CSSStyleSheet`s shared across rendered file diffs. */
const MAX_SHEETS = 32;
const sheetCache = new Map<string, CSSStyleSheet>();

function stylesheetFor(text: string): CSSStyleSheet {
	const existing = sheetCache.get(text);
	if (existing !== undefined) return existing;
	if (sheetCache.size >= MAX_SHEETS) {
		const oldest = sheetCache.keys().next().value;
		if (oldest !== undefined) sheetCache.delete(oldest);
	}
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(text);
	sheetCache.set(text, sheet);
	return sheet;
}

function FileView({ html }: { readonly html: string }) {
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = host.current;
		if (element === null) return;
		const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
		const parsed = new DOMParser().parseFromString(html, "text/html");
		root.adoptedStyleSheets = [...parsed.querySelectorAll("style")].map((style) => {
			const text = style.textContent ?? "";
			style.remove();
			return stylesheetFor(text);
		});
		root.replaceChildren(...parsed.head.childNodes, ...parsed.body.childNodes);
		for (const styled of root.querySelectorAll<HTMLElement>("[style]"))
			styled.style.cssText = styled.getAttribute("style") ?? "";
	}, [html]);
	return <div className={styles.file} ref={host} />;
}

/**
 * A thread's changes, a file at a time, read again whenever `asked` changes (a new pull request, a push, a review).
 * `diff` is the thread's own read; undefined for one who may only see that there are changes.
 */
export function DiffView({
	held,
	diff,
	asked,
}: {
	readonly held: unknown;
	readonly diff: ((args: Record<string, never>, ctx: Context) => Promise<readonly FileDiff[]>) | undefined;
	readonly asked: string;
}) {
	const action = useAction(held as never);
	const [files, setFiles] = useState<readonly FileDiff[] | null>(null);
	const { run } = action;

	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` carries what signals new pushes
	useEffect(() => {
		if (diff === undefined) return;
		let current = true;
		void run((ctx) => diff({}, ctx)).then((got) => {
			if (current && got.kind === "done") setFiles(got.value);
		});
		return () => {
			current = false;
		};
	}, [diff, run, asked]);

	if (action.error !== undefined && action.error !== "") return <ErrorLine text={action.error} />;
	if (files === null) return <LoadingStatus className={styles.empty} label="Reading the diff…" />;
	if (files.length === 0) return <p className={styles.empty}>The pull request changes nothing yet.</p>;
	return (
		<div className={styles.diff} data-rocket-diff={files.length}>
			{files.map((file) => (
				<FileView html={file.html} key={file.name} />
			))}
		</div>
	);
}
