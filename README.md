# Codespace

Codespace draws a repository as an interactive 3D map. When operations and data are declared, the default **Design** campus shows operations on subsystem trays beside a data honeycomb (with `Design`, `Folders`, and `Churn` lenses); opening an operation projects its files onto folder zones with numbered steps and data links. A coding agent, through the desktop MCP or plain HTTP, can describe the repository, report what it is reading and editing live, and trace answers on the map.

![The Design campus, drilling into an operation and switching lenses](docs/media/design.gif)

```sh
npm install
npm start -- --repo /path/to/repo    # then open http://localhost:5190
```

## Ingesting a repository

In **Folders** view, each file is a box, each folder is a district, and imports between files are drawn as wires across layers. An agent describes the repository in batches through the CLI (`src/cli/Cli.ts`) or the HTTP API (`POST /api/architecture`), lifting files onto their layers and building out subsystems and operations as it goes.

![Ingesting a repository layer by layer in Folders view](docs/media/ingest.gif)

## Live agent connection

A connected agent reports its reads, searches, edits, and commands through the `report_activity` MCP tool or `POST /api/activity`. The map lights the files and buildings it touches, draws up to three callout pointers, optionally follows it across operations, pulses files as edits hit disk, and tracks active work in **Insights → Agents** and **Changes**.

![An agent reading and modifying files live on the map](docs/media/agent.gif)

## Traced routes

An agent or script can put files on the map with one HTTP call. For example, this call traces how a request is served:

```sh
curl -s -X POST localhost:5190/api/view -H 'Content-Type: application/json' -d '{
  "action": "show", "trace": true, "title": "How a map request is served",
  "note": "A page asks the server for the import graph, and the server reads the repository to answer.",
  "files": [{"path": "src/server/Server.ts",    "note": "Starts the HTTP server and hands each request to the API."},
            {"path": "src/server/Api.ts",       "note": "Routes GET /api/graph and snapshots."},
            {"path": "src/server/Workspace.ts", "note": "Resolves the active repository workspace."},
            {"path": "src/repo/read/Repo.ts",   "note": "Lists and reads files inside the repository."},
            {"path": "src/repo/read/Graph.ts",  "note": "Reads import edges across files."}]}'
```

![A traced route through the server](docs/media/trace.gif)

## Blocks, neighbourhood, and Insights

When you choose a file, the map opens it into a stack of floors, with one floor for each function or class. The **Neighbourhood** button then hides every file except the file's imports and the files that import it. Node 22.19 or newer is required. See [`AGENTS.md`](AGENTS.md) for the CLI and full HTTP API.

![A file opened into its blocks, then its neighbourhood](docs/media/blocks.gif)

The **Insights** panel has five tabs. **Changes** lists the files changed since HEAD. **Flows** keeps saved views of the map and drafts a start-here tour from the entry points. **History** scrubs the repository's commits. **Health** reports the codebase's size, layer breaks, largest files, undescribed files, and values that look like keys. **Agents** lists who has been working on the map and lets you replay their trail.
