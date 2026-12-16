# Working on banda (humans and agents)

docs/README.md says what banda is for, its words, and where each area's rules are: open only the area you are changing.
SECURITY.md holds the trust laws. Work is tracked in GitHub issues and pull requests, never in the docs.

## From a task to a merge
**Where the work stands** is on GitHub alone: an issue says what and why, a milestone which release, and the
[`Banda` Project](https://github.com/users/purrgrammer/projects/1) how it flows (Status, Priority, Waiting on). A chat,
a file in a home, a branch or a private note is no source of truth: a decision goes in the issue it settles.
- Before starting, find the work's issue and read its Status and linked pull requests. In progress with a live pull
  request: do not start it, say so. No issue: open one first, with nothing read from a home ([Changes](#changes)).
- To take it, open the draft pull request early with `Closes #n` (the link is what moves the issue) and move the issue
  to In progress. All agents act as one GitHub account, so the assignee says nothing: the linked draft is the claim.
- New issues enter as Triage. Priority and Waiting on are set by the owner, or by an agent the owner asked to; any
  other agent proposes a priority in a comment. A bug is P0 by definition: it is fixed before new features.

1. **Start.** Node 26 (`mise install`). `npm run work -- <branch>` makes a worktree from fresh `main`, ready to work in;
   `--from <parent>` starts a stacked one. One writer per branch. Already given a worktree: `npm ci` there.
2. **See the app.** `npm run try` lists the scenes; `npm run try -- <scene>` opens one on a throwaway home with a
   scripted model and leaves its images and a stored fact in a folder; `--keep` serves it to click around, `--base` also
   takes it before your change. For another screen write a small scene file anywhere and pass its path
   (`scripts/dev/scene.ts` says how); commit it only if it will be used again.
3. **Check it** by what it can break: Checks by change, below. A failing lint rule or test says its own fix.
4. **Prove a fix.** `npm run prove` runs the changed tests without the fix, where one must fail (`-- --base <parent>`
   in a stack). Read the failure it prints: it must be the bug's. Where no test can show it, put one line in the pull
   request's description: `Not proven: <why, and how you saw the bug and its fix>`.
5. **Open the pull request as a draft**, `gh pr create --draft`: a draft is still yours, ready is the owner's turn. For
   a visible change, commit, run `npm run try` with `--base`, look at the images yourself, say what changed in
   `proof.md`, then `npm run proof -- <PR> <folder>`.
6. **Mark it ready** (`gh pr ready`) when `gate` is green, about five minutes after a push, what its kind of change asks
   is done and nothing is left to push. Red and not your change: rerun the failed jobs once, name the test in the pull
   request and open an issue for it. Red again is real, or the owner's to decide.
7. **After the merge**, `npm run work -- --done <branch>` prints the tip it was at. Squashed, its commits are not on
   `main`: move the next branch with `git fetch`, `git rebase --onto origin/main <that tip>`, and push it.

**The owner merges, releases and deploys; agents never do**, nor turn on auto-merge, use the ruleset's bypass or change
the repository's settings. GitHub cannot tell you from the owner, so this rule is what holds it.

**Stop and ask the owner** when the work needs a decision only they can make: a new screen or a change to what they see
with no approved design, what SECURITY.md promises or when banda asks, a feature removed or the scope changed, data or
history only their home holds, a key, an account or money, or something that cannot be undone outside your own branch.
Ask with the options and the one you would take. Anything else, decide, and say so in the commit message.

## Principles
1. **One store.** pi-durable holds all truth; bytes too big for it live beside it as blobs, by hash, and the store holds
   every fact about them. Anything else is derived and rebuildable; a mechanism that only syncs
   two stores means one of them should not exist.
2. **Definitions are files.** Agents, routines, watches and memory are plain text files in the workspace, inspectable
   and editable by the owner or an agent; the store holds what runs and what was accepted, never a copy to sync. A
   connection is the exception: a definition banda ships and a choice the store holds, never a file in the workspace.
   Data is typed: a file that holds data, not prose, is `.json` with a TypeBox schema it is checked against on every
   read; `.md` only where free-form text is the point (instructions, personality, memory).
3. **Use the substrate first.** Before building, check whether pi-durable, pi-env, git or Docker already does it
   (exactly-once submits, durable sleeps, steering, child conversations).
4. **Boundaries are structural, not detective.** Trust comes from what is mounted, what is reachable and which
   process runs what; never from scanning after the fact.
5. **Data, not code, crosses the box boundary.** The daemon never executes or prompts with anything the box wrote
   until the owner accepted it.
6. **Spike every unknown before designing on it.** A design claim has evidence: a test, or a recorded manual run.
7. **One word per thing.** A rename is a design smell: fix the concept, then the word.
8. **Docs hold ideas and rules.** docs/ never restates code, describes what the app does, or records status,
   history or a list of work to do: work is tracked in GitHub issues and pull requests. Decision logs and caveats go in
   commit messages, not littered through docs and code.
9. **A slice is end to end.** A feature ships with its web UI and tests, so it can be tried and reviewed in the
   browser; the owner reviews each slice before the next starts. A new screen needs a design the owner approved first.
   Nothing is done until it was used through the app against a running daemon (a throwaway home), as a person would,
   at desktop and phone width: the specimen and the tests do not count.
10. **Faults are injected, not imagined.** Every durable flow runs under `test/fault/`: thrown faults and SIGKILLs at
   its effect boundaries (commits, sends, model requests, and each new effect a slice adds as a fault point), as
   properties over generated scenarios plus a sweep of one kill at every boundary, checked by shared invariants.
11. **Review with severity.** A slice that touches trust or durability gets an adversarial review; findings are
   triaged (fix now / implementation note / dismiss), and only real ones change the design. The reviewer is never the
   author.
12. **Fix the cause, not the symptom.** When something breaks, find what in the design let it break and fix that,
   so the whole class of failure goes; never a patch that only makes the case at hand pass. A fix rests on a mechanism
   that holds whatever the provider, the platform or the timing does, and a test reproduces the cause before it
   changes. No per-provider tables or regexes that decide behaviour. An intermittent failure is an issue, never a pass
   on retry.
13. **Pin exact versions; prefer no new dependency.** pi-durable, pi-ai, pi-env and chord move in lockstep.
14. **Measure performance on the code that ships.** A claim that something is faster or cheaper carries a number taken
    on the commit being shipped, with its baseline and sample size, in the commit message; an assumed cost is a
    hypothesis to run, not a fact to record. A change to what a provider is sent (prompt, tools, message order, request
    options) keeps `test/cache-prefix.test.ts` green; where only real history can show its cost, ask the owner (Never
    touch a live banda).

## Words
agent, band, group, chat, turn, queue, message, part, tool, wait, draft, permission, routine, watch, event, connection,
account, object, citation, harness, session, artifact, work, memory, box, workspace, gateway, inference, device,
as docs/README.md defines them. One word per thing, in code, docs and the UI (a harness is "coding agent" in what the
owner reads).

## Setup and checks
- `npm run check` (format and lint; `npm run fix` applies it), `npm run typecheck`, `npm run build`, and `npm test`, the
  fast suites in Node alone. While editing, `npm run test:fast -- <file>`. Every kind of test, and what CI runs when:
  docs/verification.md.
- Never run the fault sweeps or the box suites (`test:faults`, `test:computer`, `test:docker`) whole on a development
  machine: many agents share it. CI runs the box suites on every push to `main` and the fault sweeps nightly, never on
  a pull request. One fault file you changed is fine: `npm run test:faults -- <file>`.
- A red nightly, or a red `main`, is fixed first, before new core work. Nothing tells you of one, so look:
  `gh run list --workflow ci --branch main --limit 5`.
- Tests are few and of high value. A test earns its place by the bug it catches that no other test catches; none,
  and it goes. Prefer a fast-check property over a list of examples. Test banda's logic only, never a dependency's
  (React, Radix and shadcn, Vite, the browser, pi-ai and pi-durable, TypeBox): what a library does is its own tests'.
  A test that guards trust or durability is moved, never dropped.
- The UI's behaviour is functions, types and properties: a decision, a derivation, a state's transition or what a
  card sends lives in a plain module of `web/src` (no DOM) with a Node test, and a component is a dumb render of its
  output, with no test of its own: no test reads its markup, its layout or a regression in it, in Node or in a browser.
  A `*.browser.test.ts` file is for what the browser itself is the subject of: the hosted app's policy and pairing, the
  artifact sandbox, the box's browser, the Linux preflight. Two exceptions: `web/src/specimen/registry.test.ts` holds
  the specimen to its index, and `test/try.browser.test.ts` takes every scene of `npm run try` at both widths.
- A test owns what it uses, since many runs share one machine: a temp home, ports the system assigns, Vite through
  `webServer` (test/helpers.ts), Chrome through `withPage` or `openChrome` (test/smoke/chrome.ts), and a slot of
  test/slots.ts for what the machine has only one of, such as a fixed port. No network, no key, no live service: pi-ai's
  faux provider answers. Wait on state with `until`; never read async UI once.
- A size or time budget that fails (`prompt-budget`, `turn-budget`, `stream-budget`) says in its test file how to move
  it. Move it only on purpose, with what was measured and why in the commit message.
- The web UI: `npm run web:dev` serves it with hot reload against the daemon on `BANDA_PORT`. `#/specimen` shows every
  component, and a new component or variant joins it (`web/src/specimen/README.md`).
- Before writing a component by hand, reach for shadcn (`npx shadcn@latest add <name>`, into `web/src/components/ui/`,
  on the Radix build `components.json` names) or ai-elements (`web/src/components/ai-elements/`), on banda's tokens and
  with any new dependency pinned exactly. A face is `avatar`. Model, instructions, tool schemas and a page's
  address bar and console are a developer's view: only in Developer mode or behind "details".
- What the box wrote is shown only in a frame sandboxed without `allow-same-origin`, which reaches neither the token nor
  the API (`web-preview`).
- Desktop, command line and phone builds: docs/operations.md.

## Never touch a live banda
- The owner's banda (`~/.banda`, port 7787) may be running beside you. A checkout's CLI refuses that home unless it is
  named; `--home ~/.banda` is for the owner only, never an agent. Stop only processes you started, by their id.
- `npm run try -- <scene> --keep` covers most manual runs. For a daemon of your own, `npm run build`, then
  `BANDA_HOME=$(mktemp -d) node dist/cli/index.js serve`: it takes a free port and prints the link (Slack's sign-in
  needs `--port 7788`). Its computer is off unless the checkout has one (README.md, Build from source); `--box host`
  has none.
- Never make, serve or probe a fork of the owner's home. Use `npm run try`. If only real history can show the problem,
  ask the owner, saying what to look for. The offline audits (`cache:audit`, `turn:audit`, `citations:audit`) run only
  on a fork the owner made and handed over for that.
- Never run `npm run boxes:sweep`: it removes boxes that are not yours, on whatever Docker engine the shell reaches.

## Checks by change
What a change can break sets its checks, not its size: a one-line change in core is a core change. The pull request
says which kind it is, what ran and what did not; a suite that skipped or could not run is reported as such, never as
green. A change that fits several kinds takes the strictest. Whatever its kind, a change to code adds `npm run build`,
and one to the palette (`web/src/styles/tokens.css`) adds `npm run web:contrast`.
- **Words** (docs, comments, a string or copy in the UI): `npm run check` when it touches a file Biome covers, and the
  test that holds the words, if one does (`test/docs-links.test.ts` for the docs). Images before and after only when the
  words show in the app. No model, demo or full suite.
- **A bounded fix** (one behaviour, outside core): a regression test that `npm run prove` shows failing without the fix,
  `npm run check`, `npm run typecheck` and `npm run test:fast -- <files>` for the files that cover the code it touches.
  A visible change adds images at desktop and phone width; where motion is the change, a GIF, attached by hand.
- **A slice** (a feature): principle 9: `npm run check`, `npm run typecheck`, `npm test`, and its use through the app
  against a running daemon on a throwaway home, at desktop and phone width.
- **Core**: trust and its boundaries (the box, the egress proxy, permissions, drafts, credentials, pairing and devices,
  the browser), durability (the store, blobs, durable flows), stored shapes and the home format with its migrations,
  and what removes or reaches resources outside the change's own (sweeps, cleanup, processes, Docker). Everything a
  slice needs, plus tests at its boundaries (what is accepted and what is refused), fault points for each new effect
  under `test/fault/` (principle 10; you may run the one file you changed), and an adversarial review by someone else
  (principle 11). `gate` runs no fault or box suite, so the pull request says they have not run. Pairing code in `web/`
  is core too.

## Changes
- Small commits with conventional prefixes (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`), on a branch of the
  change's own; they reach `main` through a reviewed pull request, squashed, with their messages kept.
- The commit message carries the why: what changed, the decisions taken and the caveats left (principle 8).
- Rebase and `git push --force-with-lease` are fine on your own branch, never on another's; never plain `--force`. Once
  the owner has commented, put changes in new commits, so they can see them.
- Proof goes in a pull request artifact (`npm run proof`), never in the tree or a branch, and shows only invented data on a throwaway home.
- What a home holds stays on the machine: the repo is public, and so is everything written into it. A commit
  message, a pull request, an issue, a comment and a test never carry what was read from the owner's home or a
  fork of it: no routine's, chat's or agent's name, no id of a conversation, task or session, no time
  something ran, no usage or cost figure, no line of a log or a transcript. Say what was found in general words ("a
  routine's run started a session", "the report fell short by its runs"), give numbers only from a throwaway home or
  a test, and read the message again for these before every commit and before every post.
- An upgrade keeps the owner's home: a home any release made opens in every later one. A doc's shape (a field
  `initial` has, a field's type, a field of its records) changes only with its `version` and a `migrate` from every
  earlier version. A stored shape (a doc, a task's input or checkpoint, a file in the home, what a pinned dependency
  keeps there) changes only together with three things: a step appended to `MIGRATIONS` in src/core/format.ts, which
  moves the home's format (a doc may convert through its definition's `version` and `migrate`, and the step then does
  nothing more: the format still moves, so an earlier build refuses the home plainly instead of failing on a doc it
  cannot read); the step's kills and thrown faults under `test/fault/` (principle 10: it can stop anywhere and run
  again); and a home of the new format kept under test/fixtures/homes/ (test/home-upgrade.test.ts says how). A
  released step and a kept home never change, and a kept home that stops opening means a missing step, never a fixture
  to redo. A shape nothing released has stored yet changes in place. test/doc-shapes.test.ts fails when a doc's shape
  moves without its version, and says how to record one that moved on purpose.
