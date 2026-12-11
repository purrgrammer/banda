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

**A search provider with a key** is a connection with `auth: key` and no tools (`shipped/connections/brave.json`,
Brave Search first). The owner pastes the key in the connect dialog; the daemon keeps it once one search for one
result proves it, and no agent ever sees it or is switched on for it. Connecting one chooses nothing: Settings'
Connections tab says which engine the band searches with (`web.search.provider` in `config.json`, DuckDuckGo
unless the owner chose another) and who sees the searches, offers a provider still to connect, and only lists one
that has a key. A chosen provider that loses its key is never shown as chosen: searches go to DuckDuckGo, and the
line under the choice says why. A chosen provider that rejects its key at a search (an HTTP 401, or its own error
answer naming the key or its plan, as its API documents: Brave's `SUBSCRIPTION_TOKEN_*` and `SUBSCRIPTION_NOT_FOUND`)
stays chosen: the owner chose where their searches go, and banda never sends them elsewhere unasked. The daemon
remembers the rejection in its own memory (never the store or `config.json`) until a new key, a search that finds
results, or a restart; Settings says "rejected the key" with a new key and DuckDuckGo to turn to, and the model is
told to tell the owner. Any other refusal (a 403 from a CDN or a proxy) fails that search by its status alone and
blames no key. Only a `config.json` that is not there, or says nothing of web search, chooses DuckDuckGo; one there
that cannot be read (a permission, too many open files, not JSON, a `web` that does not fit), or a chosen provider's
key file there that cannot be read or is not in the shape banda writes, is not "nothing chosen" or "no key": searches fail with "banda could not read its
settings", the log says why, and Settings says it could not read them. Banda never mends either file on its own.
Only the owner's own choice in Settings writes `config.json`: a file that is JSON (an object) has its `web.search`
replaced, a `web.search` that did not fit included, and every other key kept as it was; a `config.json` that is not
JSON is never written over, and the choice is refused until the owner mends it. `duckduckgo` is the default engine's name and no connection's. The engine that answered is
named in the search's line in Activity.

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
- More keyed search providers, as Brave Search is: Tavily, Exa, Firecrawl, Jina.
- `web_fetch` reading more: a YouTube transcript (Innertube, a POST: the daemon's), a PDF's text (the daemon's parser),
  GitHub objects through the owner's connection when it is on for the agent.
- A long result's whole text kept in the box for `read`, past the 50,000-character cut.
- Never: the model provider's own search over a subscription sign-in (it would pass for that provider's own client).
