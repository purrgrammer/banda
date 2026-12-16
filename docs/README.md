# Docs

banda is a band of agents that work with the owner, on the owner's own machine, through one app. These files hold what
the code can't say: what banda is for, what its words mean, and each area's rules and findings. What the app does is in
the code and its tests; why it changed is in commit messages; what comes next is in GitHub issues.

## Pillars
1. **Sovereign.** The owner's machine holds the only copy that matters: the store, the blobs, the workspace. Nothing
   needs a vendor to keep working, and nothing is lost when one goes away. The model provider is a named, swappable
   choice, local models included.
2. **Private by structure.** Credentials never enter the computer where the agent's code runs. Boundaries are what is
   mounted, what is reachable and which process runs what, never an instruction in a prompt.
3. **Safe by consequence.** The owner is asked only about what cannot be undone or what sends data out, shown as the
   exact thing that will happen, once. Everything else runs freely inside the box.
4. **Durable.** Every promise the agent makes is a stored wait, routine or watch, never something the model has to
   remember. A crash, a restart or a week offline loses nothing and does nothing twice.
5. **Just a chat.** The owner sees agents and their conversations, never Docker, YAML, diffs, tool traces or ids. As
   agents take on more, the app asks less of the owner: no screen to supervise, no list to manage. The raw transcript
   exists behind activity disclosure, for whoever wants it.

## Words
One word per thing, in code, docs and the UI ([AGENTS.md](../AGENTS.md#words) lists them all).
- **band**: the owner's agents, as the sidebar lists them.
- **origin**: where a message came from (gateway, peer, thread); **replyTo**: the origin a Turn's messages and asks go
  to.
- **ask**: what a Wait shows the owner (a choice, a form, text); an **approval** is an ask whether an effect may run; a
  **draft** is the effect it shows, stored whole.
- **permission**: a stored, scoped approval the owner gave (once, for a task, for a time, always), within the floor.
- **group**: a chat with several agents as equal participants; its shared message history is the context they receive.
- **routine**: a file in its agent's `agents/<agent>/routines/`, or the shared `routines/`, that wakes its agent on a
  timer.
- **watch**: a file in its agent's `agents/<agent>/watches/`, or the shared `watches/`, that wakes its agent when an
  object in a connection changes, until what ends it.
- **event**: a routine's or a watch's wake as the chat shows it: what fired or what changed, and when, before the
  agent's reply.
- **connection**: a service the band can work with (GitHub, mail, a calendar); an **account** is one sign-in to it
  ("GitHub · @bandarra"), and a connection may have several.
- **harness**: a coding agent on the owner's computer that the band hands work to over ACP (Claude Code, Codex, pi); a
  connection whose account is the owner's code folder. A **session** is one piece of work a harness does, from the
  agent's ask to its end. The owner never reads "harness": the app says the harness's own name (Claude Code), and
  "coding agent" for the kind ("Add a coding agent").
- **box**: the one computer the agents work in. The owner never reads "box": the app says "the band's
  computer", and under a heading that already names it, its state alone ("Off", "Starting…").
- **object**: a thing in a connection the owner recognises (a pull request, an issue, a check run), drawn as a card.
- **citation**: a numbered note in a message whose address the chat read; what it shows (its title, address and
  description) is the read's, never the message's.
- **artifact**: a work product the agent made (a document, a table, a page), shown beside the chat and versioned in
  the store.
- **work**: an agent's panel's first tab, what it made and what it does on its own: its **Library** (the artifacts its
  chats published) and its **activity** (its routines and watches, whose runs open the activity view of a run).
- **notice**: an entry telling the owner something went wrong, such as a message that was not delivered.
- **attachment**: a file a message carries, in either direction; **blob**: its bytes, stored once by their sha256.
- **inference**: one bounded model request outside any chat, on a tier's model, whose answer the app reads on the spot
  (a face from a description); nothing is stored but what it cost, and no tool runs. Work that uses tools, answers to a chat or must
  survive a restart is a turn.
- **device**: a phone (or another computer) the owner paired, known by its Iroh endpoint id; it reaches the daemon
  from anywhere and acts as the owner.

## Areas

| Area | What it holds |
|---|---|
| [Security](../SECURITY.md) | The trust laws, and what banda does not protect |
| [Scope](scope.md) | Release targets, stated limits and the launch workflows |
| [Chat](chat.md) | How the app looks and speaks, first run, search tools |
| [Routines](routines.md) | Routines in their agent's chat, as events |
| [Watches](watches.md) | A watch on an object: its file, task, health and the panel's Watching list |
| [Connections](connections.md) | Accounts, one connect flow, objects, servers run by their command, harnesses |
| [Slack](slack.md) | The Slack connection |
| [Web](web.md) | Reading the web: `web_fetch` in the box, `web_search` and other daemon-side reads |
| [Memory](memory.md) | Memory's audiences and rules |
| [Isolation](isolation.md) | What the box shares between chats |
| [Findings](findings.md) | Known gaps: browser, egress, workspace, recovery, performance |
| [Operations](operations.md) | Installation, native packaging, sources and notices; for the owner, a fork of the home; building the apps |
| [Verification](verification.md) | Fault, adversarial, browser and release gates; launch budgets |
| [Substrate](substrate.md) | Rules for pi-durable, pi-env and chord and their upstream gaps |
| [Wallets](wallets.md) | An RFC: EVM wallets agents can spend from, with its analysis under [wallets/](wallets/README.md) |
