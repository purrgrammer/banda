# Resource bounds search and projections

## Findings

Shell subscribers independently build broad projections; search catch-up visits chats inside a store transaction and uses synchronous SQLite. FTS optimization/VACUUM can block the event loop. JSON request bodies lack bounds, and box/proxy memory limits and per-chat budgets remain gaps.

Entry points: ../src/server/transcript.ts, ../src/core/search.ts, ../src/server/http.ts, ../src/core/routines.ts and ../src/box/container.ts.
