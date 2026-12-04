# Docs

DESIGN.md is the source of product rules. The files here hold the ideas, rules, mechanisms and findings of one area
each, in more detail than DESIGN.md gives them. They are not a plan: work is tracked in GitHub issues and pull
requests, and its history in commit messages. Findings name mechanisms to reproduce against current code before
changing them; they are not claims that every attack has been reproduced. Proposed mechanisms need spikes before
becoming design rules.

| Area | What it holds |
|---|---|
| [Chat](chat.md) | The app's surfaces, the specimen, search tools |
| [Routines](routines.md) | Routines in their agent's chat, as events |
| [Connections](connections.md) | Accounts, one connect flow, objects, servers run by their command, harnesses |
| [Slack](slack.md) | The Slack connection |
| [Watches](watches.md) | A watch on an object: its file, task, health and the panel's Watching list |
| [Memory](memory.md) | Memory's audiences and rules |
| [Isolation](isolation.md) | Findings on what the box shares between chats |
| [Egress](egress.md) | Findings on the proxy's held requests and their intake |
| [Web](web.md) | Reading the web: `web_fetch` in the box, `web_search` and other daemon-side reads |
| [Workspace](workspace.md) | Findings on concurrent owner and box changes |
| [Recovery](recovery.md) | Findings on persistent bytes and restoration |
| [Browser](browser.md) | Findings on the box's browser: isolation, secrecy, take-over |
| [Performance](performance.md) | Findings on resource bounds, search and projections |
| [Operations](operations.md) | Installation, native packaging, sources and notices |
| [Scope](scope.md) | Release targets, stated limits and the launch workflows |
| [Verification](verification.md) | Fault, adversarial, browser and release gates; launch budgets |
| [Substrate](substrate.md) | Rules for pi-durable, pi-env and chord and their upstream gaps |
| [Multimodality](multimodality.md) | A proposal: model capabilities, attachments, voice and retrieval |
| [Behavioral evals](evals.md) | A proposal: longitudinal agent quality experiments beside the verification gates |
| [Wallets](wallets.md) | An RFC: EVM wallets agents can spend from, with its analysis under [wallets/](wallets/README.md) |
