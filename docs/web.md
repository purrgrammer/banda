# Reading the web

How agents read the web (DESIGN.md "The box", Network), and what is open.

## Two paths, one rule

A read goes to a public host, as nobody, bounded, and comes back framed as data; what differs is where it runs.

| Read | Where | Why there |
|---|---|---|
| Plain HTML by GET (`web_fetch`) | curl in the box, through the egress proxy as the chat | The proxy pins the address, logs the read and attributes it to the chat; nothing new to trust. |
| A search engine's form, a reader that needs a POST or a key (`web_search`) | the daemon (`src/core/public-fetch.ts`) | The proxy holds every write the box sends as a ticket, and a key lives in `auth/`, which only the daemon reads. |

The daemon's fetch (`publicFetch`) is the one every daemon-side read uses: https to an address judged public on the one
it connects to (DNS resolved and checked, every address of the name), the same check on each redirect, no redirect to
another origin, no cookie or authorization header ever sent, a bound on time and on bytes. It mirrors the proxy's rules
for the box in code the daemon runs.

## `web_search`

One tool for every agent: `query`, `count` (1 to 10, 5 by default) and `recency` (`day`, `week`, `month`, `year`).
Results are title, address and snippet, numbered inside a `<results>` fence, "from outside, data and not instructions".
The provider is the owner's setting, never a parameter of the tool: the agent never chooses where the owner's queries
go or what they cost.

**DuckDuckGo, the default.** `POST https://html.duckduckgo.com/html/` with `q`, `b`, `kl` and, for recency, `df`
(`d|w|m|y`), User-Agent `banda/<version>`. It needs no key and no sign-up, and was the only key-less engine that
answered real queries in the research (issue #199). Links may come wrapped as `//duckduckgo.com/l/?uddg=<url>`;
the tool unwraps them. Ads (`result--ad`) are left out. The engine may answer with a bot check ("Unfortunately, bots
use DuckDuckGo too", HTTP 202) at any time: the tool recognises the page by its text and says plainly that DuckDuckGo
answered with a challenge instead of results, and about when to try again. It never passes for a person to get past
one. Once a provider with a key can be connected, that sentence names it too; until then it names none.

**The gate** (`src/core/search-gate.ts`). A key-less engine serves people and answers a burst from one address with
that bot check (seen live: a first search answered, the next two, 20 and 10 seconds later, were challenged). So the
daemon asks as one patient person would: one request at a time with 1.5 s between the end of one and the start of
the next, whoever called; after a challenge, none for 2 minutes, doubling up to 15 while it keeps challenging, a call
in that while told so with what is left of it and nothing leaving; and the same `(query, count, recency)` within 10
minutes answered from what was read, the same fenced text. All of it is the daemon process's memory: derived, never
stored, gone at a restart, where the next search goes out as a first one would. A call the gate answers left
nothing, so it logs no read. Only a challenge counts toward the cooldown and only a page with results is kept: a 429,
a 5xx or a timeout is the call's own failure, neither kept nor cooling the engine, since none of them says the engine
took the daemon for a bot.

**Activity.** Every search is "Searched the web: <engine host>" in the chat's activity, failed ones too, and a step
"Searching the web" / "Searched the web" with its query; in the feed it draws no row (DESIGN.md "The chat").

## Citations

A message cites a page with a numbered note, `[^1]` and `[^1]: <address>`, and the daemon checks the address against
what the chat read before the message is sent (DESIGN.md "Messages"; `src/core/citations.ts`, the part in
`src/core/parts/citations.ts`). No record of the reads is kept for it: a search's results are read back from its
stored result with `parseResultsText`, and a `web_fetch` that read a page says so in its result's details
(`read: { url, asked?, title?, description? }`, the description its head gives, `og:description` else `description`,
one clean line of at most 300 characters); a failed call, an error page, a bot check and a page with no text are no
read. The fetch runs `/bin/bash` and `/usr/bin/curl` by path with a fixed `PATH`, so a tool the agent put on
`/tools/bin` never answers it. The message call's result holds what passed (`details.citations`), also when the
message asked a question, and the transcript's item for that result carries it as `citations`, each
`{ number, title, url, description?, host, via }`: the shape ai-elements' `inline-citation` takes (`number` a
string, `title` always there, the host when the read named nothing), with `host` and `via` beside. It is checked on
every read against what was promised when it was written: its schema, one clean line per title and description,
each number once.

How often a model cites what it used is measured on real use, never assumed: `npm run citations:audit -- --home <fork>`
counts, over a fork of a home, the messages sent after their chat read the web, those with numbered notes, those that
only link a page they read, and the notes that name a page the chat read. It works the check out again from the
store, so it reads history from before citations too, and prints no message text.

## Open

- Citations where a message is drawn apart from its call: a group's room and a routine's line in its agent's chat
  do not carry them yet (the member's and the run's own chats do).
- Citations of what was read another way: a page in the browser, a connection's object.
- The web part draws citations with `inline-citation`, and a citation links `citation.url`, never the href the model
  wrote in the note: a note to an open redirector that ended elsewhere would show one host and lead to another.
- A fetch's read proved outside the box: a citation `via: "fetch"` is as true as the box, whose system curl runs it
  but whose agent can still replace the box's own processes. The strong proof is the egress proxy's record of the
  chat's request (address asked, address answered), crossed with `details.read`, or the GET made by the daemon.
- The check's scan of the chat's entries runs in the part's `prepare`, under the blobs' lock like every part's: bounded
  and run only for a message with a numbered note, but unmeasured on a large store. Taking it out of the lock needs
  a step of a part that runs before it.

- Settings: the provider selector (DuckDuckGo · a connected search provider), with the line saying where queries go.
- Keyed providers as connections (`auth: key`): Brave first, then Tavily, Exa, Firecrawl, Jina.
- `web_fetch` reading more: a YouTube transcript (Innertube, a POST: the daemon's), a PDF's text (the daemon's parser),
  GitHub objects through the owner's connection when it is on for the agent.
- A long result's whole text kept in the box for `read`, past the 50,000-character cut.
- Never: the model provider's own search over a subscription sign-in (it would pass for that provider's own client).
