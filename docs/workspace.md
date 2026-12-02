# Workspace mutation and concurrency

## Findings

Artifact write-back checks a destination before renaming into it, leaving a concurrent-writer window. Rollback and routine writes have related races. A cooperative lock or daemon mutex cannot constrain arbitrary box code. Crash sweeps alone do not establish concurrent-write correctness.

Entry points: ../src/core/artifacts.ts, ../src/server/routines.ts and ../src/server/memory.ts.
