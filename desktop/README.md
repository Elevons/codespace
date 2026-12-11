# Desktop deployment

This folder is a side feature of Codespace. It builds a downloadable desktop app together with an MCP
server, so a team can point Claude Code, Cursor, or any other MCP coding agent at a repository and drive
the same live map that Bartleby and other agents drive through the API.

It is deliberately its own package. It carries a separate `package.json`, so the root build, the root
lockfile, and `npm start` never see it, and nothing here changes what Bartleby can do.

## Layout

- `mcp/` — the stdio MCP server. `Main.ts` is the entry, `Host.ts` finds or starts the map server, and
  `Bridge.ts` reads `/api/tools` from it and forwards each agent call to that tool's own route, so it never
  keeps a second copy of the tool list. It refuses to start if a tool carries a key it does not know.
  `Install.ts` finds the coding agents on a machine and writes Codespace into each one's MCP config, and
  removes it again on uninstall.
- `src-tauri/` — the Tauri 2 shell. Its File menu opens a repository folder, points a running map at
  another repository, connects the agents found on the machine, and checks for app updates. It spawns a
  bundled Node binary that runs the existing server, then shows the map in the app window, and writes
  `~/.codespace/desktop.json` (`{port, pid, repo}`) while it runs.
- `scripts/` — `Stage.ts` gathers the server tree, the MCP, and the Node binary for a build; `Icon.ts` writes
  a plain source icon for `tauri icon`.
- `ui/` — the page the window shows until the server answers.
- `tests/` — the MCP tests; they start a real map server on a temporary repository.

The map server under `src/server/` is used as it is, unmodified.

## Running the MCP server from a checkout

```sh
cd desktop && npm install
node --experimental-transform-types desktop/mcp/Main.ts --repo /path/to/repo
```

If the desktop app is running, the MCP attaches to its map. With no `--repo`, it follows the repository
the app has open, so the agent reads the same files the window shows; pass `--repo <dir>` to point it at a
different one (named with `?repo=`). Otherwise it starts its own server on a free port and stops it when the
agent disconnects. The first reply of the `repo` tool starts with `Map: <url>`. Options: `--codespace <dir>`
(or `CODESPACE_HOME`) for the Codespace folder, and `--no-attach` to always start its own server.

Cursor, in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "codespace": {
      "command": "node",
      "args": ["--experimental-transform-types", "/path/to/Codespace/desktop/mcp/Main.ts", "--repo", "/path/to/repo"]
    }
  }
}
```

Claude Code:

```sh
claude mcp add codespace -- node --experimental-transform-types /path/to/Codespace/desktop/mcp/Main.ts --repo .
```

## Connecting an agent from the app

**File → Connect an agent…** looks for Claude Code, Cursor, Codex, OpenCode, and Antigravity on the machine, names the config it would
write, asks for a yes, then writes a `codespace` entry into each, in that agent's own format (JSON `mcpServers`
for Claude Code, Cursor, and Antigravity; TOML `mcp_servers` in `~/.codex/config.toml` for Codex; `mcp` in
`~/.config/opencode/opencode.json` for OpenCode; `~/.gemini/config/mcp_config.json` for Antigravity). A config that
cannot be parsed or safely edited is skipped and left untouched. The entry points at a copy the app leaves
in `~/.codespace/agent/`, so it keeps working after an AppImage is closed and reopened elsewhere, and it names
no repository, so the agent follows whatever the app has open. The menu item is disabled outside a packaged
build, where the installer and the bundled Node are not on disk.

**File → Disconnect agents…** lists the same agents, asks, then removes the `codespace` entry from each
config, keeping every other server, and clears the staged `~/.codespace/agent/` folder. A config it cannot
parse or safely edit is skipped and left untouched. On the command line the installer takes `--remove`
(beside the usual `--yes`) to do the same, and re-running it without `--remove` overwrites an entry that is
already there rather than duplicating it.

## Building the app

Run `npm run build` in the repository root and `npm ci` here. Then:

```sh
npm run icons                  # writes src-tauri/icons from a generated source image
npm run stage                  # stages src-tauri/resources and the Node binary in src-tauri/binaries
npm run tauri -- build
```

`stage` takes `--target <triple>`, `--node-version vX.Y.Z`, `--skip-node`, and `--skip-install`. It needs Rust
and Tauri's system libraries for the last step. `npm run typecheck` and `npm test` need only Node.

## Releases

`.github/workflows/desktop.yml` builds Linux, Windows, and macOS (Apple Silicon and Intel) installers on every pull request that touches this feature or the server. Pushing a tag that starts with `desktop-v`, for example `desktop-v0.1.0`, also uploads the installers to a draft GitHub release.

macOS builds are ad-hoc signed without Apple notarization. On first launch, use Right-Click → Open (or run `xattr -cr /Applications/Codespace.app`), and look under the **Codespace** application menu for **Check for updates…**.

## Updates

A packaged build checks the newest published release once at startup and, when one is newer, asks whether to
install it and restart. **File → Check for updates…** (**Codespace → Check for updates…** on macOS) runs the same check on demand. The check reads
`https://github.com/Elevons/codespace/releases/latest/download/latest.json`, so an update is only offered
after the release that carries it is published, not while it is still a draft.

Tauri verifies every download against a minisign key. The public key lives in `tauri.conf.json` under
`plugins.updater.pubkey`; the private key is the repository secret `TAURI_SIGNING_PRIVATE_KEY`, which
`tauri-action` uses to sign each installer and to write `latest.json` beside them. Losing the private key
means no future update can be signed, so keep a copy of `~/.codespace/updater.key`. Regenerating the pair
means replacing both the secret and the public key in `tauri.conf.json`.
