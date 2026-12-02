# Persistence backup and restoration

## Findings

Blob writes sync file contents before rename, but explicit destination-directory persistence is missing. SIGKILL is not evidence of power-loss ordering. Recoverable truth includes the durable store, blobs, authoritative workspace files, auth/configuration and browser sessions; restoring only durable.db cannot recreate the band.

Entry points: ../src/core/blobs.ts, ../src/core/store.ts, ../src/home.ts, ../src/box/container.ts and ../src/core/search.ts.
