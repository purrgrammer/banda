# Connections

Stored drafts, permissions and attempt admission use transactions. Credentials belong to accounts, never to the box;
GitHub ships as a definition with its reads, scopes and objects, typed data read from the release. DESIGN.md "Connections" defines accounts, one
connect flow and daemon-read objects; DESIGN.md "Watches" follows an object through the same declaration, reading and
card. Agent-built connections and tools are gone.

Gmail is a built-in daemon REST adapter: its definition declares scoped reads and approval-required writes, while
the adapter calls Gmail's API directly. Its public desktop OAuth client id and client secret ship with Banda; both can be
overridden with `BANDA_GOOGLE_CLIENT_ID` and `BANDA_GOOGLE_CLIENT_SECRET` for development. Desktop clients cannot keep
their secret confidential, and the flow still uses PKCE. The first sign-in asks for read-only access; send and mailbox changes have separate scope
choices and always use account-bound approval drafts. Email cards render sanitized plain text and retrieve attachments
through the daemon into the chat's blob store.

Lightning is a built-in too, reached over Nostr Wallet Connect (NIP-47): each wallet is an account, kept by its
connection string and named by the owner. Balances and payments are cards drawn from the daemon's own tools' answers.
Paying is on the money floor, so every payment asks, and its card reads the amount and the note from the invoice
itself. A payment is sent once and ends as paid, not paid or unknown: when no answer comes, the wallet's own record is
read, and what it cannot say stays unknown, never retried.
The protocol and its sockets are applesauce's (`applesauce-wallet-connect` builds, encrypts, signs and reads; a
`RelayPool` of `applesauce-relay` holds the sockets, in `src/core/relays.ts`). Of a call banda keeps what money needs:
the request's `expiration` (never sent with under a second left), an answer counted only when the wallet signed it
for this request and the method asked, and the failure's
class (`Unreached` when nothing left, `Unanswered` when it may have, `WalletError` when the wallet said no; a relay's
`OK false` is not proof nobody passed it on).

Entry points: ../src/core/connections.ts, ../src/core/mcp.ts, ../src/core/mcp-remote.ts, ../src/core/mcp-local.ts,
../src/core/mcp-command.ts, ../src/core/oauth.ts,
../src/core/gmail-rest.ts, ../src/core/lightning.ts, ../src/core/nwc.ts, ../src/core/relays.ts, ../src/server/capabilities.ts, ../shipped/connections/ and
../scripts/shipped-github.ts. Harnesses:
../src/core/acp.ts, ../src/core/acp-v2.ts, ../src/core/harness.ts, ../src/core/harness-lifecycle.ts,
../src/core/harness-files.ts, ../src/server/routes/harnesses.ts,
../shipped/harnesses/, ../web/src/chat/Harness.tsx and ../web/src/app/HarnessSession.tsx.

## How it works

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
list) is in [Watches](watches.md); this section owns the object side.

Bind remote descriptions and schemas to the accepted definition so a relisting cannot change prompt authority. A
permission and its draft belong to that accepted tool; removal or definition replacement ends their authority.
Continuous relisting, tool switches and owner read overlays keep it. Verify effect authority at every call start and
retry, idempotent replay after revocation included; verify OAuth refresh,
interrupted sign-in, disconnect, tool switches and tools a server adds later.

**Harnesses.** Any ACP agent, shipped as a file or added by its command line, connected in a folder per agent; one
tool starts a session without a draft; the harness's asks, the owner's notes and Stop in the chat; the agent woken once
at the end. A fake ACP harness (test/fixtures/fake-acp-agent.ts) stands in for the real ones in tests, in v1 or, with
`FAKE_ACP_V2`, in v2 orders read from claude-agent-acp 0.100.0 and codex-acp 2.5.0's source; real sessions of the
installed harnesses are recorded (scripts/acp-record.ts), cut to what the lifecycle reads (scripts/acp-scrub.ts) and
replayed (test/fixtures/acp/); when a session may end is a pure function of what the harness said
(test/harness-lifecycle.test.ts, a property over a simulated v2 agent and the replays); the session runs under
test/harness.faults.test.ts (a kill at every commit and harness boundary, over v1 and v2, with Stop reaching
background work). Real runs use a scratch repository in a throwaway home, at desktop and phone width.
