# Connections

Priority: **High**. Implementation status lives in [Status](status.md).

Stored drafts, permissions and attempt admission use transactions. Credentials belong to accounts, never to the box;
GitHub ships as a definition with its reads, scopes and objects, typed data read from the release. DESIGN.md "Connections" defines accounts, one
connect flow and daemon-read objects; DESIGN.md "Watches" follows an object through the same declaration, reading and
card. Agent-built connections and tools are gone; revisiting them is open work below.

Gmail is a built-in daemon REST adapter: its definition declares scoped reads and approval-required writes, while
the adapter calls Gmail's API directly. Its public desktop OAuth client id and client secret ship with Banda; both can be
overridden with `BANDA_GOOGLE_CLIENT_ID` and `BANDA_GOOGLE_CLIENT_SECRET` for development. Desktop clients cannot keep
their secret confidential, and the flow still uses PKCE. The first sign-in asks for read-only access; send and mailbox changes have separate scope
choices and always use account-bound approval drafts. Email cards render sanitized plain text and retrieve attachments
through the daemon into the chat's blob store.

X is a shipped definition over X's hosted MCP server (`https://api.x.com/mcp`), as GitHub is over its own. X bills an
app's owner for every read and post and offers no client registration, so banda ships no X app: each owner signs in
with their own Native App, by its client id, given in the connect dialog beside the steps to make one and the exact
callback this banda takes (`client: "x"`, a row in `oauth.ts`'s `CLIENTS` marked `ownApp`; `BANDA_X_CLIENT_ID` is a
developer's default). The id travels with the pending sign-in into that account's own credentials, so nothing is
stored beside them, and signing the account in again reuses it. PKCE, a loopback redirect X matches exactly.
Renewal is X's own `offline.access` scope, required with `tweet.read` and `users.read`; posting, bookmarks, follows
and lists, and likes are choices. X's server annotates no tool, so the file names its reads; the writes it names
(posting, media, bookmarks, lists, blocking) ask, posting on the private floor, and the rest wait for the owner. X's
chat (direct messages) is neither read nor sent: its tools need `dm.read` and `dm.write`, which no access choice asks
for, so they wait switched off. A post's images go in its one draft and are uploaded once it is approved, a GIF as
`tweet_gif` and the rest as `tweet_image` (`withType`). A tool refused for payment (a problem document with status
402, X's "credits depleted") says what the owner does, beside the service's own words, and a watch so refused pauses
itself and says so once. Objects: a post (`x.com/*/status/<id>`, `x/post/<id>`, drawn as the post card, followed by
its replies through a `conversation_id:` search and its quotes; a reply and a quote are writes on it, a reply named
by `reply.in_reply_to_tweet_id`), the owner's mentions (`x/mentions/<user id>`) and a search (`x/search/<query>`),
drawn as the posts card and followed by new items, and a person (`x/user/<username>` or a profile link
`x.com/<username>`, X's own pages such as `/home` and `/explore` excepted) on the contact card. A watch's replies,
mentions and search ask only `since_id` the newest kept, when X's tool takes it. `scripts/spike-x.ts` signs in to X's server outside
banda with `BANDA_X_CLIENT_ID` and lists or calls its tools.

Entry points: ../src/core/connections.ts, ../src/core/mcp.ts, ../src/core/mcp-remote.ts, ../src/core/mcp-local.ts,
../src/core/mcp-command.ts, ../src/core/oauth.ts,
../src/core/gmail-rest.ts, ../src/server/capabilities.ts, ../shipped/connections/ and
../scripts/shipped-github.ts. Harnesses:
../src/core/acp.ts, ../src/core/harness.ts, ../src/core/harness-files.ts, ../src/server/routes/harnesses.ts,
../shipped/harnesses/, ../web/src/chat/Harness.tsx and ../web/src/app/HarnessSession.tsx.

## Work and acceptance

**Servers run by their command.** The owner adds one by its command line and environment, or pastes one server's
`mcpServers` configuration; the app checks it by the daemon's rules (`localMcpConfig`) and shows all of what will run,
word by word, before anything does; only when the owner says run it does the daemon start it once to see it answer,
keep the secrets in `auth/servers/<connection>/env.json` and its record (with the values that are not secret) in the
store, and keep one process per connection (started at the first call, closed idle, started again after it stopped,
closed when its record changes or goes). A paired device is refused. Its marker is recorded under `run/mcp/` before it
is spawned and its process group once it runs; both are killed at the next start when a daemon died without closing
it. A fake stdio server (test/fixtures/stdio-mcp-server.ts) stands in for real ones;
test/local-servers.faults.test.ts kills the add at every boundary.

**Accounts.** Credentials per account under `auth/connections/<connection>/<account>/`, the id read once after sign-in
(the definition's `account: tool.field`). Settings lists every account (sign in another, sign out, which agents use
it); agent settings has one switch per account, in effect at once; the `account` parameter is added to a connection's
tools only when the agent has more than one; drafts and permissions bind one account; signing out ends everything
on it.

**One flow.** "Connect GitHub" as one card, from agent settings, Settings or the agent's chat: the code shown while the
site opens, done when the daemon sees the grant, the account on for that agent. OAuth with PKCE where a server
registers clients. Reads run free; a write is a draft; the floor asks every time.

**Objects.** `objects` in the connection's definition (and its generator for GitHub): for each kind the URL and id shapes, the
read that fetches it, the fields the card shows and the writes that act on it. A readings doc in the store, bounded,
by (connection, account, object), with its time. Links in agent messages unfurl to cards, few per message, never retried
in a loop; owner references stay compact inside their words (service icon, object-type icon, linked title), without
metadata or another card.
A draft on an object shows it. GitHub first: pull request, issue, Actions job and workflow run, discussion, repository, and notification as its
subject.
PR cards summarize checks; arbitrary standalone Checks API IDs are not Actions job IDs. Missing or partial facts stay
unknown. Fake OAuth and MCP services cover automated tests and write approvals; manual app acceptance uses an isolated
home at desktop and phone widths. Real-account reads require the owner's authorization; real writes use a disposable
account. The specimen includes long metadata, reading details and interrupted approvals.

**Followed objects.** A kind that can be followed says how in its own `objects:` entry, beside `reads`, `fields` and
`writes`: the further reads a following needs, how each list is keyed, what is noise, whose items are the account's
own, derived conditions, the rules that wake or only tell with the words each is said in, what ends it and when it is
busy; the generator writes GitHub's for pull requests and issues. One reading per (connection, account, object) serves
the card and every watch on it, kept fresh while one holds it. The card offers Follow among its quiet actions; a
followed card says who follows it and until what; the event line says the change in the kind's words over the reading,
never the model's, with the object's card beneath. The watch itself (its file, task, health and the panel's Watching
list) is the watches slice; this section owns the object side.

Bind remote descriptions and schemas to the accepted definition so a relisting cannot change prompt authority. A
permission and its draft belong to that accepted tool; removal or definition replacement ends their authority.
Continuous relisting, tool switches and owner read overlays keep it. Verify effect authority at every call start and
retry, idempotent replay after revocation included; verify OAuth refresh,
interrupted sign-in, disconnect, tool switches and tools a server adds later.

**Harnesses.** Any ACP agent, shipped as a file or added by its command line, connected in a folder per agent; one
tool starts a session without a draft; the harness's asks, the owner's notes and Stop in the chat; the agent woken once
at the end. A fake ACP harness (test/fixtures/fake-acp-agent.ts) stands in for the real ones in tests; the session
runs under test/harness.faults.test.ts (a kill at every commit and harness boundary). Real runs use a scratch repository
in a throwaway home, at desktop and phone width.

## Open work

- [ ] Revisit connections and tools an owner or an agent defines themselves (DESIGN.md "Open"): a file an agent
  writes and the owner accepts, beside the shipped definitions and passing the same schema, is the shape to start from
- [ ] Replacement sign-in: CI fault qualification and owner acceptance for waiting drafts, reusable permissions and token refresh
- [ ] The `account` parameter is offered to every agent once one has two accounts of a connection: the registry has
  one schema per tool name; an agent with one account may leave it out
- [ ] A connection whose definition names no `account` numbers its sign-ins and cannot tell one already known
- [ ] Real notification-card acceptance with the hosted MCP server's required `notifications` scope
- [ ] Logos as shipped assets on every card, event and draft of a connection; initials as the fallback
- [ ] Drafts show hashes of referenced files: the first effect tool that refers to a box file stores it as a blob in its draft
- [ ] Approvals on the floor confirmed with a passkey (DESIGN.md "Open"); today a tap approves them
- [ ] Approved recipients: the "private" floor class is declared per tool; no list of recipients the owner approved yet
- [ ] Permissions for a task that ended are hidden, not pruned
- [ ] "Don't ask again today" ends at the browser's midnight; the daemon checks only that the end is within a week
- [ ] A remote server's call is a session of its own (a server run by its command keeps one process); no server
  notifications, resources or prompts
- [ ] A server run by its command: no edit of its command or environment (remove it and add it again); no Windows
  process supervision; no backoff when it keeps failing to start, and no bound on its calls in flight; a secret is
  hidden by exact match, so one the server prints encoded, cut or in part is not; the proxy and the certificates a
  download trusts are neither given nor inherited (`HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`…), so
  behind a corporate proxy or TLS inspection `npx` and `uvx` cannot fetch their package (a way out: inherit those
  from the daemon's own environment, never from a paste); owner acceptance with
  `npx -y @getalby/mcp` and a real wallet's connection string at desktop and phone width
- [ ] A server's notes reach the model as first listed; a disconnect forgets the listing
- [ ] Reads by argument are exact values only; a prefix waits for a spike of how a real server routes it
- [ ] A feed with a cursor and a service's own subscription with its renewal, declared as data; GitHub has neither,
  and Slack's channel history is the first that needs it, as a paged list ([Slack](slack.md))
- [ ] Gmail onboarding: Google OAuth verification and production publication for restricted/sensitive scopes remain external; the public client id ships with the adapter, least-privilege scope bundles and re-consent are wired
- [ ] Gmail hardening: pagination limits, revoked/expired grants, and approved attachment content-hash verification are covered; bounded retry behavior, additional write/attachment fault coverage and review remain
- [ ] Gmail: adversarial review and owner walkthrough of every shipped slice, including a throwaway account for send and mailbox changes
- [ ] Google Calendar: reads (profile, calendars, events, one event, free/busy), `calendar/<id>` event cards, and approved writes (create with guests and a Meet link, change, answer, delete; `calendar.events` added by choice; made once across a crash by an event id from the effect's key) are in; a watch feed for changed events, recurring-event changes (this one or all), a real sign-in with the Calendar API enabled on the shipped client, and the owner walkthrough at desktop and phone widths remain
- [ ] Google Contacts: reads (profile, search contacts and other contacts, one person) and `contacts/<id>` contact cards are in, and approved writes (add, change, delete a saved contact, with nothing for the owner to edit; `contacts` added by choice; a change sends nothing when the person already holds it and carries the person's etag; adding is not idempotent, so a crash asks the owner again); a real sign-in with the People API enabled on the shipped client and the write scope (confirming people/me shares the address under userinfo.email, the etag refusal's exact status and that createContact answers the new person), an agent resolving "email Ana" end to end, and the owner walkthrough at desktop and phone widths remain
- [ ] Google Drive: reads (profile, search, one file, a file's text: Docs as Markdown, every tab of a Sheet as CSV through the Sheets API, which takes the Drive scope but must be enabled on the shipped client's project (the first tab alone, said so, until it is), Slides and text files as text, bounded) and `drive/<id>` file cards are in; so are the changes an agent drafts and the owner approves exactly as drafted, with nothing to edit (create a Doc from Markdown or a Sheet from CSV, replace a Doc's text, rename, trash, and a Sheet's cells: add rows to a tab, write a range, add a tab, under the `spreadsheets` scope, the choice "Change your spreadsheets", sensitive rather than restricted, or either Drive write scope; a Doc's end: append paragraphs with headings and bullets through the Docs API, idempotent by the text already there, under `documents`, "Change your documents", or either Drive write scope; a file's comments are read with their anchors and replies, and a reply, resolving or not, is posted in the owner's name under a Drive write scope; no sharing, no permanent delete). The Sheets and Docs APIs must be enabled on the shipped client's project; the reads fall back to the first tab and say so until they are. A create carries a hash of its effect's key as an app property and looks for it first, so a run again after a crash makes no second file. `drive.readonly` stays the required scope; `drive.file` (files banda makes or the owner opens with it: non-sensitive) is the choice "Create files", and `drive` (every file: restricted) the choice "Change any of your files", for changing files banda did not make. Drive offers no precondition on an update, so a Doc's replace checks its modified time just before it writes. A real sign-in with the write scopes, the owner walkthrough at desktop and phone widths, and Google's security assessment before publishing beyond test users (`drive.readonly` and `drive` are restricted scopes) remain
- [ ] X: a real reading of a post, mentions and a search needs the owner's app to hold prepaid credits (banda's own
  test app has none; its own `get_users_me` reads free), and with it a spike of what is unverified: that X's MCP tools
  take `since_id` (a look sends it only when the tool's schema lists it), that a GIF uploads whole as `tweet_gif`, and
  what a look that finds nothing new costs; a followed post's replies are a full-archive search each look, every 30
  minutes, and no X watch ends on its own (an interval and an end by the post's age are the owner's call); X's chat
  (DMs) needs an access choice with `dm.read` and `dm.write` and a spike of its end-to-end keys before any of it is
  read, and `send_chat_message` goes back on the private floor with it
- [ ] Harnesses: Windows process supervision before offering execution on Windows
- [ ] Harnesses: Gemini CLI, OpenCode, Cursor and Goose are not shipped: each failed or was missing here; they need a spike and a sign-in each
- [ ] Harnesses: their asks reach the owner only in the web app, not on other gateways; the agent still hears the end
- [ ] Harnesses: a step may flicker between flushes (a note the harness has not taken yet); sessions are keyed by the model's call id, as artifacts and groups are
- [ ] Harnesses: the adapters are not in a release (Claude Code's SDK is Anthropic's, all rights reserved); Connections says how to install them
