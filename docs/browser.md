# Browser isolation secrecy and take over

## Findings

Sensitive fields and owner-typed values receive protection, but displayed-key detection depends on token shapes and DOM attributes. Unknown formats or alternative rendering defeat a universal secrecy claim. Chromium runs without its sandbox and with site isolation disabled. It identifies itself as banda in its user agent and does not evade bot checks. Browser reads, shared sessions and owner-control transitions require an explicit verified contract.

Entry points: ../src/box/browser.ts, ../src/box/browser-tools.ts, ../src/box/snapshot.ts, ../src/box/container.ts and ../proxy/addon.py.
