# The chat

The app is three surfaces: the sidebar, the chat and its panel, with settings as sheets or plain
pages. Every screen and card also exists as static UI with fixture data in the specimen (`#/specimen`), in light and
dark, at desktop and phone width. Components the design does not name are deleted, not kept.

Entry points: ../web/src/App.tsx, ../web/src/components/AppShell.tsx, ../web/src/routes/Chat.tsx,
../web/src/routes/Specimen.tsx, ../web/src/specimen/, ../web/src/components/ and ../web/src/styles/theme.css.

## How it looks and speaks

- Sober and plain; the agent's face is the colour. Neutrals have no chroma, one accent marks changes, one red marks
  errors. Light and dark are both designed, and every token passes the contrast audit.
- A messaging app's density, not a dashboard's. Surfaces have one hairline border and no shadow; the composer alone
  casts one. One primary button per card, the rest quiet. A service's logo comes from shipped assets, never fetched.
- Geist for people, Geist Mono for machines; numbers are tabular.
- Motion says something changed or something is alive, and reduced motion is honoured. An agent's face says the same
  everywhere at once: one function decides it.
- Copy is short, plain, second person, with no exclamation marks; nothing counts, streaks or nags.
- An error names who, what and the fix ("The band's computer is off · Start Docker · Start it"), never the daemon's
  insides. A fix is named only where banda knows one; what a provider or a service said is the log's.
- A tap says in words what it will do. An answer the daemon refuses says so where it was given, in the words the
  daemon wrote for the owner, with its buttons ready again.

## First run and the greeting

First run is one screen, `web/src/chat/FirstRun.tsx`, until two things the daemon says hold:
the band thinks with a provider the owner picked (`GET /api/tiers`) and the lead has answered them once, or they went
in without a greeting (`GET /api/greeting`); `web/src/app/first-run.ts` holds the rule, pure. The screen asks for the
greeting (`POST /api/greeting`) when a provider is picked and none was asked for, and again by itself only when a
failed one was on another provider than the band thinks with now; the daemon's answer is one commit
(`src/core/greeting.ts`), so however many ask, one turn is queued, as a routine's wake is (`followUp`), under the
input kind `banda.greeting`, which the transcript draws as nothing, and so is its run's errored answer: the failure is
the screen's (a run is what follows an input of any named kind, `isInputKind`, drawn or not, so no other run's failure
is hidden; the Turn's end sends no "The run failed" for a greeting). The greeting's turn has the lead's chat's own
tools and prompt, so its request and the owner's next share their prefix. A home with any chat in `Routes` is past
first run, and a lead that cannot greet (archived) is skipped
in the same commit. The state is derived: the Turn's end, and whether the run spoke to the owner through a speaking
tool, read from the chat's start through that run alone, as the nudge rule reads a chat. The greeting never waits for
the agents' computer because memory lives in its workspace, and a box knows whether its workspace was ever made
(`BoxSetup.exists`: the host's folder, the computer's folder in the home, the container's volume): a workspace never
made holds nothing, so `boxMemory` answers at once; one that exists is read through the box, waiting for it, so a
restart loses no memory (`test/memory-bring-up.test.ts`). The fault suite (`test/greeting.faults.test.ts`) cuts every
commit, and the one that greets at its own point, and expects one greeting.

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
