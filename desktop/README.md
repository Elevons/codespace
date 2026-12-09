# Desktop deployment

This folder is a side feature of Codespace. It builds a downloadable desktop app together with an MCP
server, so a team can point Claude Code, Cursor, or any other MCP coding agent at a repository and drive
the same live map that the built-in chat drives.

It is deliberately its own package. It carries a separate `package.json`, so the root build, the root
lockfile, and `npm start` never see it, and nothing here changes what Bartleby can do.

## Planned layout

- `mcp/` — the stdio MCP server. It reads `/api/tools` from the running map server and forwards each agent
  call to that tool's own route, so it never keeps a second copy of the tool list.
- `src-tauri/` — the Tauri shell. It spawns a bundled Node binary that runs the existing server, then shows
  the map in the app window.
- `scripts/` — the staging step that gathers the Node binary and the source tree for a release.

The map server under `src/server/` is used as it is, unmodified.
