# API and MCP

Start and follow tasks from a script, or from another agent.

## HTTP API

The API is at `/x/rocket/v1` on your Pi. The Pi's owner makes keys under **Settings → API**. A key is shown once and
only reaches the tasks of the place it was made in. A `read` key cannot change anything; a `write` key can.

```bash
curl https://your-pi.example/x/rocket/v1/tasks \
  -H "Authorization: Bearer $ROCKET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"goal": "Add a health check endpoint.", "repository": "acme/shop"}'
```

| Endpoint | Key | What it does |
| --- | --- | --- |
| `GET /tasks` | read | Lists tasks, newest first. `?repository=owner/name` limits it to one project. |
| `POST /tasks` | write | Starts a task: `{ goal, repository }`. With `quick: true` the repository is optional. |
| `GET /tasks/:id` | read | Reads one task, with its proof. |
| `POST /tasks/:id/reply` | write | Sends `{ text }` to the task's agent. |
| `POST /tasks/:id/merge` | write | Merges a ready task's pull request. Closes a quick task. |
| `POST /tasks/:id/stop` | write | Stops a task's sessions. |
| `GET /projects` | read | Lists projects with their instructions and task counts. |
| `POST /projects` | write | Sets a project's instructions: `{ repository, instructions }`. Empty text removes them. |
| `GET /stats` | read | The numbers on the Stats page. |
| `GET /automations` | read | Lists automations. |
| `POST /automations/:id/run` | write | Runs an automation now. |

A success answers `{ "data": … }`. A failure answers `{ "error": { "code", "message" } }` with a 4xx status.

## MCP

Rocket is also an MCP server at `/x/rocket/v1/mcp`, so another agent can start and follow tasks. It uses the same API
keys, sent as a bearer token:

```bash
claude mcp add --transport http rocket https://your-pi.example/x/rocket/v1/mcp \
  --header "Authorization: Bearer $ROCKET_KEY"
```

Tools: `list_tasks`, `get_task`, `start_task`, `reply_to_task`, `merge_task`, `stop_task`, `get_stats`,
`list_projects`, `set_project_instructions`, `list_automations`, `run_automation`. A `read` key is refused the tools
that change something.

Limits:

- It speaks MCP's streamable HTTP transport and answers each request as JSON. There are no sessions and no event
  stream, so clients that only support the older SSE transport cannot connect.
- There is no OAuth sign-in. The client must be able to send a header.
