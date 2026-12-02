# The chat

The app is three surfaces (DESIGN.md "The app"): the sidebar, the chat and its panel, with settings as sheets or plain
pages. Every screen and card also exists as static UI with fixture data in the specimen (`#/specimen`), in light and
dark, at desktop and phone width. Components the design does not name are deleted, not kept.

Entry points: ../web/src/App.tsx, ../web/src/components/AppShell.tsx, ../web/src/routes/Chat.tsx,
../web/src/routes/Specimen.tsx, ../web/src/specimen/, ../web/src/components/ and ../web/src/styles/theme.css.

## Search tools

Agents use the same retrieval path as Cmd+K for direct messages, shared group logs and artifact titles/latest text.
Source links show an icon for their kind; explicit labels are preserved, and empty labels resolve to the source
name or a bounded message excerpt. Unavailable sources retain a generic, usable link.
`search` returns bounded excerpts, source references, app links and a continuation cursor; `read_search_result` reads
bounded source context. Recall stays memory-only. Hidden execution chats are excluded before ranking and limiting.
The text coverage of an artifact is its first 200 KB; binary contents, workspace files and live services are outside
search. Source changes can change pagination; restart the query for a fresh traversal.

The tool-access specimen (`#/specimen/toolsets`) shows tool access: Connections, Permissions, then Tools, with
icons, per-tool descriptions and syntax-highlighted input schemas. Built-in schemas are generated from registrations
by `node scripts/specimen-tools.ts`; live connection schemas are not fabricated. Its switches do not change daemon
settings.
