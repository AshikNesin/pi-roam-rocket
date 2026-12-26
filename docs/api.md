# API and MCP

Start threads in projects from a script, or from another agent, and follow their work.

Make a key under **Settings → API**. A key reaches the projects of the place it was made in. A `read` key cannot change
anything; a `write` key can.

```sh
curl https://your-pi.example/x/rocket/v1/projects \
  -H "Authorization: Bearer $ROCKET_KEY"
```

| Endpoint | Key | Does |
| --- | --- | --- |
| `GET /projects` | read | Lists projects: id, name, icon, colour, repositories, workflow, connections, activity. |
| `POST /projects` | write | Makes a project: `{ name, repository?, repositories?, instructions? }`. |
| `POST /projects/:id/message` | write | Writes `{ text }` to a project's coordinator. |
| `GET /projects/:id/threads` | read | A project's threads, newest first: title, status, report, changes, pull request. |
| `POST /projects/:id/threads` | write | Starts a thread: `{ title, brief, type?, repository?, repositories? }`. Its title is the brief's first line when left out. |
| `GET /threads` | read | Every thread across projects, newest first, each with its `project` and `projectName`. |
| `POST /threads` | write | Starts a thread of its own: `{ brief, title?, repository?, project? }`. Without a `project` it goes to the quick project ("Quick tasks"), made the first time. |
| `GET /stats` | read | What Rocket did and spent, counted from every project's threads. |
| `POST /mcp` | read | The MCP server, below. |

Every answer is `{ "data": … }`, or `{ "error": { "code", "message" } }` with a 4xx status. A thread is ordinary: its
coordinator hears when its turn ends, exactly as for a thread it started itself.

## MCP

Rocket is also an MCP server at `/x/rocket/v1/mcp`, so another agent can make projects and start threads in them. It
uses the same API keys as a bearer token, over streamable HTTP:

```sh
claude mcp add --transport http rocket https://your-pi.example/x/rocket/v1/mcp \
  --header "Authorization: Bearer $ROCKET_KEY"
```

Tools: `list_projects`, `create_project`, `message_project`, `list_project_threads`, `start_project_thread`,
`start_thread` (no project needed: the quick project), `list_threads`, `get_stats`. A key that only reads gets the
tools that only read.
