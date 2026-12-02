# Memory

Memory has two audiences (DESIGN.md "Memory"): global facts shared with the band, and one agent's facts across its
direct and group chats. Both are compact, bounded plain-text files. Definitions stay in `agents/<name>.md`;
project instructions, conversation history, artifacts and routines are not additional memory layers.

Entry points: ../src/core/memory.ts, ../src/core/search.ts, ../src/server/memory.ts,
../web/src/chat/MemorySettings.tsx and ../web/src/app/Shell.tsx.

## Rules

Every model operation is bound to its stored calling agent, including group executions. Recall searches saved facts
only; search covers conversations and artifacts. Recall's audience applies before ranking and limiting. A fact's path
and exact words bind its id; corrections and deletions never use an id to reach another agent's facts. The owner can
inspect and change every audience. Shared memory in Settings and in an agent's controls is one set of facts, not
copies. A changed global fact reaches an existing chat at its next model boundary. Scope is not filesystem isolation
in a shared box. Search stays derived and rebuildable; a deleted fact leaves search pages, while source chat history
remains.
