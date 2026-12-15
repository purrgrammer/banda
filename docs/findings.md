# Findings

Known gaps and limits by area: mechanisms to reproduce against current code before changing them, not claims that every
attack has been reproduced. What the agents share inside their computer is in [Box isolation](isolation.md).

## Browser: secrecy and take-over

Sensitive fields and owner-typed values receive protection, but displayed-key detection depends on token shapes and DOM attributes. Unknown formats or alternative rendering defeat a universal secrecy claim. Chromium runs without its sandbox and with site isolation disabled. It identifies itself as banda in its user agent and does not evade bot checks. Browser reads, shared sessions and owner-control transitions require an explicit verified contract.

Entry points: ../src/box/browser.ts, ../src/box/browser-tools.ts, ../src/box/snapshot.ts, ../src/box/container.ts and ../proxy/addon.py.

## Egress: authority and durable intake

The proxy retains held requests, read observations and direct-send receipts on persistent storage until the daemon
takes ownership. Ticket bytes and their approval or explicit not-sent resolution must be stored before acknowledgement;
recovery must not depend on another command. GET/HEAD/OPTIONS classification cannot establish absence of side effects
or private-data disclosure.

Entry points: ../proxy/state.py, ../proxy/addon.py, ../proxy/policy.py, ../proxy/ctl.py and ../src/core/egress.ts.

## Workspace: concurrent changes

Artifact write-back checks a destination before renaming into it, leaving a concurrent-writer window. Rollback and routine writes have related races. A cooperative lock or daemon mutex cannot constrain arbitrary box code. Crash sweeps alone do not establish concurrent-write correctness.

Entry points: ../src/core/artifacts.ts, ../src/server/routines.ts and ../src/server/memory.ts.

## Recovery: persistence, backup and restore

Blob writes sync file contents before rename, but explicit destination-directory persistence is missing. SIGKILL is not evidence of power-loss ordering. Recoverable truth includes the durable store, blobs, authoritative workspace files, auth/configuration and browser sessions; restoring only durable.db cannot recreate the band.

Entry points: ../src/core/blobs.ts, ../src/core/store.ts, ../src/home.ts, ../src/box/container.ts and ../src/core/search.ts.

## Performance: resource bounds, search and projections

Shell subscribers independently build broad projections; search catch-up visits chats inside a store transaction and uses synchronous SQLite. FTS optimization/VACUUM can block the event loop. JSON request bodies lack bounds, and box/proxy memory limits and per-chat budgets remain gaps.

Entry points: ../src/server/transcript.ts, ../src/core/search.ts, ../src/server/http.ts, ../src/core/routines.ts and ../src/box/container.ts.
