// HTTP API & MCP settings page: curl/MCP quickstart, API key management, and endpoint reference.

import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";

import { ConfirmPopover, ErrorLine, NotAvailable, useAction } from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import type { Scope } from "../../contract.ts";
import { ago } from "../../domain/readable.ts";
import styles from "../app.module.css";
import { useFocusAfterRemoval } from "../components/focus-after-removal.ts";
import { LoadingStatus } from "../components/loading-status.tsx";
import { useAdmin } from "../hooks/use-admin.ts";
import { SettingsPage } from "./settings-page.tsx";

const ENDPOINTS = [
	["GET", "/projects", "The projects, with their repositories, workflow and activity"],
	["POST", "/projects", "Make a project: { name, repository?, repositories?, instructions? }"],
	["POST", "/projects/:id/message", "Write to a project's coordinator: { text }"],
	["GET", "/projects/:id/threads", "A project's threads, newest first"],
	["POST", "/projects/:id/threads", "Start a thread in a project: { title, brief, type?, repository? }"],
	["GET", "/threads", "Every thread across projects, newest first, each with its project"],
	["POST", "/threads", "Start a thread of its own: { brief, title?, repository?, project? }"],
	["GET", "/stats", "What Rocket did and spent, counted from threads"],
	["POST", "/mcp", "The same, as MCP tools"],
] as const;

export function ApiPage({ place }: { readonly place: WorkspaceId }) {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	const [name, setName] = useState("");
	const [scope, setScope] = useState<Scope>("read");
	const [token, setToken] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const focusAfter = useFocusAfterRemoval(admin.data?.keys);
	const keysHeading = useRef<HTMLHeadingElement>(null);
	const lede =
		"Make projects, start threads in them and follow their work from a script or another tool. A key reaches the projects of this place only.";

	if (admin.data === undefined || admin.plain === undefined) {
		return (
			<SettingsPage lede={lede} title="API">
				{admin.loading ? (
					<LoadingStatus label={admin.wait ?? "Loading…"} />
				) : (
					<div className={styles.notAvailable} data-rocket-admin-refused="">
						<NotAvailable />
						{admin.wait !== undefined && admin.wait !== "" ? <p>{admin.wait}</p> : null}
					</div>
				)}
			</SettingsPage>
		);
	}
	const plain = admin.plain;
	const keys = admin.data.keys.filter((key) => key.workspace === place);
	const url = `${window.location.origin}${admin.data.base}`;

	const create = async () => {
		const made = await action.run((ctx) => plain.createKey({ name: name.trim(), scope, workspace: place }, ctx));
		if (made.kind !== "done") return;
		setToken(made.value.token);
		setCopied(false);
		setName("");
	};

	return (
		<SettingsPage lede={lede} title="API">
			<pre className={styles.code} data-rocket-api-url="" data-selectable="">{`curl ${url}/projects \\
  -H "Authorization: Bearer $ROCKET_KEY"`}</pre>
			<h2 className={styles.heading}>MCP</h2>
			<p className={styles.pageLede}>
				The same things as tools for an MCP client (Claude Code, Cursor and others): add this server with a key as
				its bearer token. A key that reads gets the tools that read.
			</p>
			<pre
				className={styles.code}
				data-rocket-mcp-url=""
				data-selectable=""
			>{`claude mcp add --transport http rocket ${url}/mcp \\
  --header "Authorization: Bearer $ROCKET_KEY"`}</pre>
			<h2 className={styles.heading} ref={keysHeading} tabIndex={-1}>
				Keys
			</h2>
			{token !== null ? (
				<div className={styles.reveal} data-rocket-token="">
					<span>Copy this key now. It is not shown again.</span>
					<code>{token}</code>
					<button
						className={styles.quiet}
						onClick={() => void navigator.clipboard.writeText(token).then(() => setCopied(true))}
						type="button"
					>
						{copied ? "Copied" : "Copy"}
					</button>
					<button className={styles.quiet} onClick={() => setToken(null)} type="button">
						Done
					</button>
				</div>
			) : null}
			{keys.map((key) => (
				<div className={styles.row} data-rocket-key={key.scope} data-rocket-key-id={key.id} key={key.id}>
					<div className={styles.rowMain}>
						<span className={styles.rowTitle}>{key.name}</span>
						<code className={styles.rowMeta}>{key.hint}</code>
						<span className={styles.rowMeta}>{key.scope === "write" ? "reads and writes" : "reads"}</span>
						<span className={styles.rowMeta}>
							{key.uses === 0 ? "never used" : `used ${key.uses}×, ${ago(key.lastUsedAt)} ago`}
						</span>
					</div>
					<ConfirmPopover
						act="Remove"
						data={{ "data-rocket-key-remove-ask": key.id }}
						onConfirm={async (ctx) => {
							const next = keys[keys.findIndex((one) => one.id === key.id) + 1];
							await plain.removeKey({ id: key.id }, ctx);
							if (ctx.abortSignal?.aborted) return;
							focusAfter(`[data-rocket-key-id="${key.id}"]`, () =>
								next === undefined
									? keysHeading.current
									: document.querySelector<HTMLElement>(`[data-rocket-key-id="${next.id}"] button`),
							);
						}}
						text="Anything using this key stops working right away."
						title="Remove API key?"
						trigger={
							<Button
								className={`${styles.quiet} ${styles.danger}`}
								data-rocket-key-remove={key.id}
								hierarchy="secondary"
								semantic="negative"
							>
								Remove
							</Button>
						}
					/>
				</div>
			))}
			<div className={styles.fields}>
				<input
					aria-label="Key name"
					className={styles.field}
					data-rocket-key-name=""
					onChange={(event) => setName(event.currentTarget.value)}
					placeholder="What is the key for?"
					value={name}
				/>
				<select
					aria-label="What it may do"
					className={styles.field}
					data-rocket-key-scope=""
					onChange={(event) => setScope(event.currentTarget.value as Scope)}
					value={scope}
				>
					<option value="read">reads only</option>
					<option value="write">reads and writes</option>
				</select>
				<Button
					className={styles.primary}
					data-rocket-key-add=""
					disabled={name.trim() === ""}
					hierarchy="primary"
					onClick={() => void create()}
					pending={action.pending}
				>
					Make key
				</Button>
			</div>
			<ErrorLine text={action.error} />
			<h2 className={styles.heading}>Endpoints</h2>
			<table className={styles.table}>
				<tbody>
					{ENDPOINTS.map(([method, path, what]) => (
						<tr key={`${method} ${path}`}>
							<td>
								<code>
									{method} {path}
								</code>
							</td>
							<td>{what}</td>
							<td>{method === "GET" ? "read" : "write"}</td>
						</tr>
					))}
				</tbody>
			</table>
		</SettingsPage>
	);
}
