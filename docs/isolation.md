# Box isolation

## Findings

Chats share a Unix identity, writable workspace, toolchains and process namespace. Per-chat proxy logins in command environments do not establish process isolation. Shared-file reads can transfer foreign instructions between chats; the routine-check identity adds timing and authority gaps.

Entry points: ../src/box/container.ts, ../src/box/box.ts, ../src/core/permissions.ts and ../proxy/addon.py.
