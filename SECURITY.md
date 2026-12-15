# Security

banda runs agents that act on your behalf, so its boundaries matter: the box (the agent's computer), the egress proxy
(the only way out, which adds credentials and holds writes for you), drafts and permissions (what may run without
asking), and the browser. The laws below are the rules; [docs/findings.md](docs/findings.md) and
[docs/isolation.md](docs/isolation.md) hold the known gaps. It is early software: do not rely on it to contain untrusted code or content yet.

## Trust
Laws (property-tested):
1. **Owner authority.** Only the owner, through a client holding the owner's token, starts owner work or fills an
   owner Wait or permission.
2. **Admission.** An effect that leaves the box runs only as an approved draft or within a permission, bound to content:
   exact arguments, hashes of referenced files, one account. No permission ever covers the floor.
3. **Least tools.** An agent runs only the tools its accepted file and the owner's switches give it; a group grants no
   member another's tools.
4. **Foreign content is data.** Another agent's answer and results from outside (pages, search results, mail, a
   connection's reads) are framed as data and change nothing about admission.
5. **Integrity.** Nothing the box wrote is executed by the daemon, or changes who an agent is or what it may do,
   until the owner accepted it.
6. **Confidentiality.** Owner data leaves only through an admitted effect, or through what the policy lets go unasked:
   a read to a public host, and what the browser types and sends acting as nobody. Opening a signed-in site is an
   admitted effect, and anything sent with the owner's session or a credential is an effect on the floor.
7. **Structure over judgment.** A reviewer model may triage what to show the owner; it never permits anything.

What a chat read does not change what it may do: a standing permission covers an injected call as it covers any
other, within its exact arguments, and the floor still asks. So the permissions the daemon offers are worded as their
consequence, and the owner grants them knowing what they cover. A page that steers the agent can make it browse, type
and send anonymously, as any visitor could; it can never make it act as the owner unasked.

An approval is always given by a control on screen: speech and typed text never approve anything on the floor, and an
ask is answered by its control, never by typing its id.

**The model provider** sees every prompt, owner data included. The app names it once, in Settings beside the tiers,
and the owner can choose a local model.

**Interrupted effects.** A tool declares its effect `idempotent` (retried with its stored key) or `unsafe`. An unsafe
effect interrupted by a crash opens an owner Wait (retry or skip); the model never re-issues it.

## What 0.2.0 does not protect

All your agents share one computer. It is a virtual machine apart from your own files, and its only way out is the
proxy, but inside it nothing separates one agent or chat from another:

- Code an agent runs can read and change the other agents' files there, their memory included.
- An agent that joins a group sees the group's whole history; leaving stops its future work there but cannot erase
  what it saw.
- A command goes out through the proxy under its chat's login, and a process in the computer can read another chat's
  login. So a site you allowed for one agent can be sent to by code any of your agents runs: the permission is tied
  to the login, not to a boundary the agent cannot cross.

What is kept outside the computer is not exposed by this: your model sign-ins, your connections' credentials, the
chats themselves and the rest of your machine. A computer for each agent would close it and is future work
([docs/isolation.md](docs/isolation.md)). Until then, allow a site for one agent only if you would allow it for all
of them. `serve --box host` has no computer at all: commands run on your own machine.

An MCP server you add by its command runs on your own machine, outside the agents' computer, with your access, and
reaches the network without the proxy: banda shows you all of what will run before it does, but what the server does
once it runs is its own. Agents make and change agents, groups and skills without asking you first, a peer's
instructions included; they cannot give one another a connection or a permission.

The Mac app is not signed with an Apple Developer ID and not notarized, and banda does not update itself: check a
download against the release's `SHA256SUMS`, and install updates by hand.

A browser you pair at app.banda.rocks runs the files that address serves, each time it opens; it serves the newest
commit on `main`, not a release. Whoever controls that
address, its host or its domain's records, can serve other files, and a paired browser acts as you. The phone's app
is installed once and does not change under you; pair a browser only if you accept that difference. The key that
makes the browser your device sits in that browser's storage unsealed: a script that address serves has it, and so
does a copy of the browser's profile, where the phone's app keeps its key in the phone's keystore. The link you pair
with may stay in the browser's history; its code works once, for ten minutes. Everything a paired browser sends
passes n0's relay, encrypted end to end, where the phone's app also reaches your computer directly.

## Reporting

Please report a vulnerability privately through GitHub's
[private vulnerability reporting](https://github.com/purrgrammer/banda/security/advisories/new) rather than a public
issue. Include what you did, what you expected and what happened; a reproduction against a throwaway home
(`BANDA_HOME=$(mktemp -d)`) helps most. You will get an answer as soon as we can, and credit if you want it.

Findings already described in `docs/` or in an open GitHub issue are known; a new way to exploit one is still welcome.
