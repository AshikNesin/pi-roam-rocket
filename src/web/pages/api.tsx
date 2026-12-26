// HTTP API & MCP settings page: curl/MCP quickstart, API key management, and endpoint reference.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Scope } from "../../contract.ts";
import { ago } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import { useAdmin } from "../hooks/use-admin.ts";
import { SettingsPage } from "./settings-page.tsx";

const ENDPOINTS = [
	["GET", "/tasks", "The tasks, newest first; ?repository=owner/name for one project's"],
	["POST", "/tasks", "Start a task: { goal, repository, quick }"],
	["GET", "/tasks/:id", "One task"],
	["POST", "/tasks/:id/reply", "Answer a task, request changes, or resume: { text }"],
	["POST", "/tasks/:id/merge", "Merge a ready task; close a quick one"],
	["POST", "/tasks/:id/stop", "Stop a task"],
	["GET", "/projects", "The projects and their instructions"],
	["POST", "/projects", "Set a project's instructions: { repository, instructions }"],
	["GET", "/stats", "What the factory did and spent"],
	["GET", "/automations", "The automations"],
	["POST", "/automations/:id/run", "Run an automation now"],
] as const;

export function ApiPage({ place }: { readonly place: WorkspaceId }) {
	const admin = useAdmin();
	const action = useAction(admin.held as never);
	const [name, setName] = useState("");
	const [scope, setScope] = useState<Scope>("read");
	const [token, setToken] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);

	if (admin.data === undefined || admin.plain === undefined) {
		return <SettingsPage lede={admin.wait ?? ""} title="API" />;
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
		<SettingsPage
			lede="Start, watch and merge tasks from a script or another tool. A key reaches the tasks of this place only."
			title="API"
		>
			<pre className={styles.code} data-rocket-api-url="">{`curl ${url}/tasks \\
  -H "Authorization: Bearer $ROCKET_KEY"`}</pre>
			<h2 className={styles.heading}>MCP</h2>
			<p className={styles.pageLede}>
				The same things as tools for an MCP client (Claude Code, Cursor and others): add this server with a key as
				its bearer token. A key that reads gets the tools that read.
			</p>
			<pre className={styles.code} data-rocket-mcp-url="">{`claude mcp add --transport http rocket ${url}/mcp \\
  --header "Authorization: Bearer $ROCKET_KEY"`}</pre>
			<h2 className={styles.heading}>Keys</h2>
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
				<div className={styles.row} data-rocket-key={key.scope} key={key.id}>
					<div className={styles.rowMain}>
						<span className={styles.rowTitle}>{key.name}</span>
						<code className={styles.rowMeta}>{key.hint}</code>
						<span className={styles.rowMeta}>{key.scope === "write" ? "reads and writes" : "reads"}</span>
						<span className={styles.rowMeta}>
							{key.uses === 0 ? "never used" : `used ${key.uses}×, ${ago(key.lastUsedAt)} ago`}
						</span>
					</div>
					<button
						className={`${styles.quiet} ${styles.danger}`}
						disabled={action.pending}
						onClick={() => void action.run((ctx) => plain.removeKey({ id: key.id }, ctx))}
						type="button"
					>
						Remove
					</button>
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
				<button
					className={styles.primary}
					data-rocket-key-add=""
					disabled={action.pending || name.trim() === ""}
					onClick={() => void create()}
					type="button"
				>
					Make key
				</button>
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
