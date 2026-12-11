---
title: "\"Update Bartleby's copy\" means the map's own Codespace clone, not this repo"
author: Jordan
date: 2026-12-11
branch: main
cost: { minutes: 18, tokens: 210000 }
id: l-7c21a9e4
scope: repo
status: active
src: agent
touches:
  - .trail/learnings/2026-12-11-update-bartlebys-copy-of-the-map.md
---

## Decided
When Jordan says "update Bartleby's copy", the target is not this working tree and not any running
Codespace I started. Bartleby draws the map from its own clone, kept beside its household data at
`~/Projects/bartleby/data/outside-database/codespace`, wired through `CodeMap` and the host's
`map_codebase` tool (action `update`). So a commit and push to `main` is only half the job, and
bumping the desktop app version does nothing for the map.

The update procedure:
- In the clone, ensure it tracks `main`: `git -C <clone> checkout main && git -C <clone> pull --ff-only origin main`.
- Push the Codespace change to the GitHub remote first (Bartleby pulls from the remote, not the local folder).
- Run the map's update (`map_codebase` action `update`; `CodeMap.UpdateAsync` pulls, installs, builds, and restarts the map server). It also runs on its own every 5 minutes and rebuilds only when the checked-out commit differs from the one the server runs.

## Watch out
`git pull --ff-only` follows the checked-out branch, so a clone parked on a side branch (it was on
`move-jobs-to-the-api`, stuck at `e1fa9a1`) never advances its `main` and the map freezes at old code
— which reads in the UI as missing features after they were pushed to `main`. Check the clone's branch
before blaming the build. `BARTLEBY_CODESPACE_UPDATE_MINUTES` changes the 5-minute interval; `0` turns
the checks off. Bartleby's data trees, including the clone, sit outside this repo and are not readable
with the read tool, but shell commands run there.
