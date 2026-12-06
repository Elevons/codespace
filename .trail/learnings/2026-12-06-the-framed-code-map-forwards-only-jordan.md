---
title: "The framed code map forwards only the routes Codespace lists, so push Codespace before promoting Bartleby"
author: Jordan
date: 2026-12-06
branch: main
cost: { minutes: 12, tokens: 198985 }
id: l-360f8094
scope: repo
status: active
src: agent
touches:
  - src/server/Endpoints.ts
  - src/server/Api.ts
  - tests/server/Endpoints.test.ts
  - AGENTS.md
  - src/server/Server.ts
  - tests/server/Server.test.ts
  - src/server/Tools.ts
  - tests/support.ts
---

## Decided
Bartleby's framed code map no longer keeps its own list of Codespace routes. Codespace lists every route with a label (read, file, agent, write, local) and Bartleby forwards only read and file routes, checking each file a file route names against the project policy. Bartleby keeps a short list it always refuses (picker, chat, activity, describing passes, model calls) so a wrong label cannot open those. Jordan approved trusting Codespace's labels on 2026-12-05, after the diff button broke because Bartleby's hand-kept list missed /api/diff.

## Watch out
Bartleby's Codespace clone pulls from the GitHub remote. If Bartleby is promoted before the Codespace change is pushed, the clone has no /api/endpoints and every map read answers 503. A Codespace route that returns file text through a parameter not in fileParams would skip the policy check; Codespace's Endpoints test catches a read route or undeclared parameter that leaks a file's text.

In the code: Codespace src/server/Endpoints.ts and tests/server/Endpoints.test.ts; Bartleby CodeMap.EndpointsAsync / ParseEndpoints and CodeMapHandlers.NeverForwarded / AllowsFilesAsync.
