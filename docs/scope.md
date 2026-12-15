# Product scope

banda is one daemon with the words [Docs](README.md#words) defines: the browser, groups, memory, artifacts, routines,
connections and the provider choices are its scope. A feature that falls short is fixed, never hidden.

The desktop and CLI release targets are macOS 14 or newer on Apple silicon, and Linux x64 on Debian 12 or newer
and Ubuntu 22.04 or newer (the desktop as a .deb). The phone release targets Android ARM64. Windows x64 and Linux
ARM64 are built in CI and are not release targets. Intel Macs are unsupported.

Two limits are stated rather than fixed. The agents share one computer, so the box does not separate one
agent or chat from another ([Box isolation](isolation.md)); the README and SECURITY.md say so to the owner. The Mac
app is signed ad hoc, not with a Developer ID, and nothing updates itself: releases are installed by hand
([Operations](operations.md)).

## Launch workflows

1. Install, configure a provider in the app, choose a name and face, and obtain a useful first answer.
2. Delegate research, inspect sources and progress, steer, stop, and deliberately recover interrupted work.
3. Receive an artifact, edit while work continues, inspect versions, restore one, and retain concurrent changes.
4. Review an exact send, edit/approve/decline, revoke permission, and resolve an uncertain external outcome.
5. Create a routine, leave the app, return to its event and reply in the chat, inspect its next run, and pause background work.
6. Use the browser live, take over for sign-in, hand it back, approve supported sends, and sign out.

Entry points: ../biome.json, ../mise.toml, ../package.json, ../src/server/routes/providers.ts,
../src/core/provider-credentials.ts and ../web/src/components/TierPick.tsx.
