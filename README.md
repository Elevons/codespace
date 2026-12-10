# Codespace

Codespace draws a repository as an interactive 3D map. When operations and data are declared, the default **Design** campus shows operations on subsystem trays beside a data honeycomb (with `Design`, `Folders`, and `Churn` lenses); in **Folders** view, each file is a box, each folder is a district, and imports between files are drawn as wires across layers. A coding agent, through the desktop MCP or plain HTTP, can answer questions about the code and draw its answer on the map as a numbered route.

![The map of this repository, turning slowly](docs/media/city.gif)

```sh
npm install
npm start -- --repo /path/to/repo    # then open http://localhost:5190
```

An agent can describe the repository for the map with the CLI. After that, the agent can put files on the map with one HTTP call. For example, this call traces how a request is served:

```sh
curl -s -X POST localhost:5190/api/view -H 'Content-Type: application/json' -d '{
  "action": "show", "trace": true, "title": "How a map request is served",
  "files": [{"path": "src/server/Server.ts", "note": "Starts the HTTP server."},
            {"path": "src/server/Api.ts",    "note": "Routes GET /api/graph."},
            {"path": "src/repo/read/Graph.ts",    "note": "Reads the import edges."}]}'
```

![A traced route through the server](docs/media/trace.gif)

When you choose a file, the map opens it into a stack of floors, with one floor for each function or class. The Neighbourhood button then hides every file except the file's imports and the files that import it. Node 22.19 or newer is required. See [`AGENTS.md`](AGENTS.md) for the CLI, and the full HTTP API.

![A file opened into its blocks, then its neighbourhood](docs/media/blocks.gif)

The Insights panel has five tabs. **Changes** lists the files changed since HEAD. **Flows** keeps saved views of the map and drafts a start-here tour from the entry points. **History** scrubs the repository's commits. **Health** reports the codebase's size, layer breaks, largest files, undescribed files, and values that look like keys. **Agents** lists who has been working on the map.
