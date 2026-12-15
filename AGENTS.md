# Working on banda (humans and agents)

Start with docs/README.md (what banda is for, its words, and an index: open only the area you are changing) and
SECURITY.md (the trust laws). Work is tracked in GitHub issues and pull requests, never in the docs.

## Principles
1. **One store.** pi-durable holds all truth; bytes too big for it live beside it as blobs, by hash, and the store holds
   every fact about them. Anything else is derived and rebuildable; a mechanism that only syncs
   two stores means one of them should not exist.
2. **Definitions are files.** Agents, routines, watches and memory are plain text files in the workspace, inspectable and
   editable by the owner or an agent; the store holds what runs and what was accepted, never a copy to sync. A connection
   is the exception: a definition banda ships and a choice the store holds, never a file in the workspace.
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
   browser; the owner reviews each slice before the next starts. Nothing is done until it was used through the app
   against a running daemon (a throwaway home), as a person would, at desktop and phone width: the specimen and the
   tests do not count.
10. **Faults are injected, not imagined.** Every durable flow runs under `test/fault/`: thrown faults and SIGKILLs at
   its effect boundaries (commits, sends, model requests, and each new effect a slice adds as a fault point), as
   properties over generated scenarios plus a sweep of one kill at every boundary, checked by shared invariants.
11. **Review with severity.** A slice that touches trust or durability gets an adversarial review; findings are
   triaged (fix now / implementation note / dismiss), and only real ones change the design.
12. **Fix the cause, not the symptom.** When something breaks, find what in the design let it break and fix that,
   so the whole class of failure goes; never a patch that only makes the case at hand pass. A fix rests on a mechanism
   that holds whatever the provider, the platform or the timing does, and a test reproduces the cause before it
   changes.
13. **Pin exact versions; prefer no new dependency.** pi-durable, pi-ai, pi-env and chord move in lockstep.
14. **Measure performance on the code that ships.** A claim that something is faster or cheaper carries a number taken
   on the commit being shipped, with its baseline and sample size, in the commit message; an assumed cost is a hypothesis
   to run, not a fact to record. A change to what a provider is sent (prompt, tools, message order, request options)
   compares `npm run cache:audit` on a fork before and after, or `npm run cache:probe` where history cannot answer.

## Words
agent, band, group, chat, turn, queue, message, part, tool, wait, draft, permission, routine, watch, event, connection,
account, object, citation, harness, session, artifact, work, memory, box, workspace, gateway, inference, device,
as docs/README.md defines them. One word per thing, in code, docs and the UI (a harness is "coding agent" in what the
owner reads).

## Setup and checks
- Node 26, as `mise.toml` says (`mise install` gets it). `npm ci`, then `npm run check` (Biome: format and lint;
  `npm run fix` applies it), `npm run typecheck` and `npm test` (the fast ordinary suites). Before every commit, the
  checks its kind of change calls for (Checks by change, below) are green.
- Fast tests only locally: `npm test` and `npm run test:fast` run the ordinary suites in Node alone (the `web` and
  `unit` projects), without Chrome, Vite, Docker tests or process-kill sweeps; `npm run test:web` runs the web app's
  logic alone. During edits use `npm run test:fast -- <test-file>`. Do not run full/deep fault sweeps or Docker suites
  on development machines.
- Tests are few and of high value. A test earns its place by the bug it catches that no other test catches; none,
  and it goes. Prefer a fast-check property over a list of examples. Test banda's logic only, never a dependency's
  (React, Radix and shadcn, Vite, the browser, pi-ai and pi-durable, TypeBox): what a library does is its own tests'.
  A test that guards trust or durability is moved, never dropped.
- The UI's behaviour is functions, types and properties: a decision, a derivation, a state's transition or what a
  card sends lives in a plain module of `web/src` (no DOM) with a Node test, and a component is a dumb render of its
  output, with no test of its own. No test renders a component to read its markup, and no browser test checks a
  component, its layout or a regression in it. The `browser` project (`npm run test:browser`, never in `npm test`)
  holds only what the browser itself is the subject of: the hosted app's policy (CSP, worker) and its pairing
  through the browser's own Iroh endpoint, the artifact sandbox, the box's browser, the Linux preflight against a
  real Chrome, and the page helpers they use. The one exception: `web/src/specimen/registry.test.ts` renders the
  specimen to hold it to its index, since its sections exist only as markup.
- Many runs share one machine, so a test owns what it uses: its temp home (each run has a temp folder of its own,
  removed after it), ports the system assigns at bind, Vite through `webServer` (test/helpers.ts), Chrome through
  `withPage` or `openChrome` (test/smoke/chrome.ts). What the machine has only so much of, or one of, is held through
  test/slots.ts: every file of `test/` waits for a slot before its clock starts (`BANDA_TEST_FILES`, `BANDA_TEST_BROWSERS`),
  and a fixed port a dependency binds gets a slot of its own; a `web/src` test holds none, since it starts nothing. Wait on state with `until`, never read async UI once.
- Fault suites run nightly in CI; the box suites (the `box` project: a real box, its proxy, git and the browser) run in
  CI on pushes to main, all of them on the computer banda ships (`npm run test:computer`, a runner's KVM) and again on
  Docker (`npm run test:docker`, for `serve --box container`). `BANDA_TEST_BOX` names the box; a box named and missing
  fails the suite. For an additional fault or box check, someone with write access dispatches the `ci` workflow on
  the candidate ref; without it, ask for the run in the pull request.
  `npm run test:faults`, `npm run test:computer` and `npm run test:docker` are CI commands, not local pre-commit gates. Fault suites run one file at a time with at most two child jobs per runner.
- The web UI is in `web/`: `npm run build:web` builds what the daemon serves, `npm run web:dev` serves it with hot
  reload against a daemon on `BANDA_PORT`, `npm run web:contrast` audits the palette, and `#/specimen` shows every
  component, indexed by `web/src/specimen/registry.ts` (how to add or retire a section: `web/src/specimen/README.md`).
  A new component or variant joins the specimen.
- CI runs the ordinary suites and, beside them, the browser project on every push to main and pull request, fault
  sweeps nightly at 02:17 UTC, and the box suites on pushes to main. Manual CI runs select the fault and box suites. `node scripts/prebuild-images.ts`
  builds the box's images under the tags banda looks for (in CI through GitHub's layer cache).
- Releases: `npm run desktop:dev` opens the desktop app on a throwaway home; `npm run cli:pack` and
  `npm run desktop:pack` build this computer's release files into `release/`; a `v*` tag makes the release workflow
  build every target and publish the pre-release. `npm run desktop:linux` builds the Linux package in Docker, for the
  engine's CPU, and uses it on each supported distribution under X11 and Wayland (the computer's VM is not started:
  no KVM there); `npm run desktop:try` uses the Mac app `desktop:pack` left the same way, on a throwaway home.
- The phone app is `mobile/`, Android only: the built web app in a Capacitor shell whose `Banda` plugin speaks the
  API over Iroh as a paired device. `npm run mobile:apk` builds a debug APK (the Android SDK at `ANDROID_HOME` or
  `~/Library/Android/sdk`; Gradle fetches the Java 21 it compiles with), `npm run mobile:install` installs and starts
  it on the running emulator or phone, `npm run mobile:test` runs the shell's own tests. Start an emulator with `-no-snapshot-save`; a `banda://pair` link given to
  `adb shell am start -a android.intent.action.VIEW -d '<link>' app.banda` stands in for the camera.
- Reach for a shadcn component (https://ui.shadcn.com/docs/components, added with `npx shadcn@latest add <name>` into
  `web/src/components/ui/`, on the Radix build `components.json` names, with any new dependency pinned exactly)
  before writing a primitive by hand: drawer and sheet for the phone, sonner for quiet confirmations, command for
  search, carousel for onboarding's options, and so on. They take banda's tokens, and each joins the specimen.
- Reach for an ai-elements component (https://elements.ai-sdk.dev, added into `web/src/components/ai-elements/` like
  the ones there) before writing one: `prompt-input` for the composer (voice included), `attachments` for files in
  the composer and in messages, `web-preview` for an artifact rendered as a page, and shadcn's
  `avatar` (already in `web/src/components/ui/`, its group and badge included) for every other face: an agent's
  emoji, a group's members, the people a draft involves. Two
  limits: `agent` (model, instructions, tool schemas) is a developer's view and appears only in Developer mode or
  a "details" disclosure, never on a consumer screen; `web-preview` renders untrusted content, so its iframe is
  sandboxed without `allow-same-origin` and never on the daemon's origin (it must not reach the token or the API),
  and its URL bar and console stay behind Developer mode.
- Properties take their run counts from `test/pbt.ts`: `BANDA_PBT_RUNS=20 npm test` multiplies the ordinary suites, and
  `BANDA_PBT_FAULT_RUNS` the fault-injection suites alone.
- Tests use temp homes and pi-ai's faux provider; they never need network, keys or a live service. Tests that need
  Docker skip when it is not available.

## Never touch a live banda
A banda daemon may be running from another checkout, possibly the one you are running inside of.
- The home is `~/.banda`. Never run `banda serve`, `say`, `approve`, `deny` or any write command against it.
- For a manual run use a throwaway home and port: `BANDA_HOME=$(mktemp -d) node dist/cli/index.js serve --port 7788`,
  then open the link it prints. Its computer is the bundled one, from the `computer/` that
  `node scripts/microvm-bundle.ts --prepare` makes in the checkout once; without it the computer stays offline, and
  `--box container` (Docker) or `--box host` (no box) are asked for by name.
- A box outlives its daemon, and a daemon touches no box but its own home's: a throwaway home's box stays after its
  daemon stops and the home goes. A test run removes, after it ends, only the boxes of homes under its own run folder.
  `npm run boxes:sweep` removes the boxes of every home it cannot find on this disk, on the Docker engine the shell
  reaches, whoever's they are, and those of throwaway homes whose daemon does not run (a test's box has none): it is
  no step of a manual run, only a deliberate cleanup, never while tests run.
- To try the app with the owner's setup and conversations, fork the home instead of onboarding again:
  `npm run home:fork` copies the store (a consistent backup while its daemon runs), blobs, config, the owner's token,
  proxy credentials and the box's volumes into a temporary home, links the provider sign-in, and pauses routines there;
  then serve it as it prints, on a port of its own. Forking only reads the source home, but the fork shares one file
  with it: `auth/providers.json` is a link, so the fork's daemon and `cache:probe` refresh the owner's real provider
  sign-ins and write them back into the source home (the lock beside that file keeps them from refreshing at once with
  the live daemon, and each refresh lands in the source home's `auth/refreshes.jsonl`). A source daemon built before
  that lock takes none: restart it first. Signing a provider out in a fork signs it out of the source home too
  (the last one only drops the fork's link). `--browser` also copies signed-in sites.
- What a fork does on its own: routines and watches are paused. The source's coding-agent sessions and local servers
  are not taken up, as in any copy of a home: a home is known by its folder's identity (device, inode, birth time),
  which a copy never shares. Everything else the store held goes on in the fork: turns under way or queued resume,
  call models through the shared sign-in, and run tools, which may start new coding-agent sessions in the owner's real
  folders. Serve a fork with no message to its agents that you would not send to the live ones.
- `npm run cache:audit -- --home <fork>` reports how a fork's real history used the prompt cache; `npm run cache:probe`
  sends invented text through a fork's sign-ins and spends real tokens, so it runs only when needed. Both refuse the live
  home. `test/cache-prefix.test.ts` guards the request's cached prefix offline.
- `npm run turn:audit -- --home <fork>` reports what a fork's runs took, per launch workflow and for banda's own time
  around the model, against the launch budgets in docs/verification.md; it refuses the live home too.
  `test/turn-budget.test.ts` caps the median of banda's own time on the faux provider. A change that moves a cap says
  the measured medians (`BANDA_TURN_BUDGET=print` with `--disable-console-intercept`) and why in the commit message.
- `test/prompt-budget.test.ts` holds a fresh chat's system prompt and first-step tools to the UTF-8 byte counts in
  `test/prompt-budget.json`, by equality. A change that moves them reruns `npm run prompt:budget` (it rewrites the file
  and fails; never under CI) and commits the new file with the change, saying why in the commit message.
- `test/stream-budget.test.ts` caps the UTF-8 bytes of the shell stream's first push, event by event, and of a
  transcript page. A change that grows one past its cap raises the cap there (`BANDA_STREAM_BUDGET=print` prints what
  it measured), saying the measured size and why in the commit message.

## Checks by change
What a change can break sets its checks, not its size: a one-line change in core is a core change. The pull request
says which kind it is, what ran and what did not; a suite that skipped or could not run is reported as such, never as
green. A change that fits several kinds takes the strictest. Whatever its kind, a change to code adds `npm run build`,
and one to the palette (`web/src/styles/tokens.css`) adds `npm run web:contrast`: CI runs both on every pull request.
- **Words** (docs, comments, a string or copy in the UI): `npm run check` when it touches a file Biome covers, and the
  test that holds the words, if one does. A screenshot before and after only when the words show in the app. No
  model, demo or full suite.
- **A bounded fix** (one behaviour, outside core): a regression test that fails before the fix and passes after,
  `npm run check`, `npm run typecheck` and `npm run test:fast -- <files>` for the files that cover the code it touches.
  A visible change adds screenshots at desktop and phone width, a GIF for an interaction.
- **A slice** (a feature): principle 9: `npm run check`, `npm run typecheck`, `npm test`, and its use through the app
  against a running daemon on a throwaway home, at desktop and phone width.
- **Core**: trust and its boundaries (the box, the egress proxy, permissions, drafts, credentials, pairing and
  devices, the browser), durability (the store, blobs, durable flows), stored shapes and the home format with its
  migrations, and what removes or reaches resources outside the change's own (sweeps, cleanup, processes, Docker).
  Everything a slice needs, plus tests at its boundaries (what is accepted and what is refused), fault points for each
  new effect under `test/fault/` (principle 10), the fault or box suites in CI when it touches what they cover, and an
  adversarial review (principle 11).

## Changes
- Small commits with conventional prefixes (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`), on a branch of the
  change's own; they reach `main` through a reviewed pull request.
- The commit message carries the why: what changed, the decisions taken and the caveats left (principle 8).
- A pull request's proof is what its kind of change asks (Checks by change), attached to its description or a comment:
  before (`main`) and after (the branch). Record on a throwaway home with invented data, never a `home:fork`: the repo
  is public. Media are never committed: `gh` 2.99.0 or later (`gh pr comment --help` lists `--attach`) uploads them
  once the pull request exists. Proof never goes in the tree or in a branch (`test/proof-out-of-tree.test.ts` holds
  images and video to the folders that ship or document the product). Put the images and the comment's text,
  `proof.md`, in one temporary folder, `cd` into it, and pass an `--attach` for every file the text names, written as
  it names it: for `![before, desktop](./before-1440.png)` and `![after, desktop](./after-1440.png)`, run `gh pr
  comment <N> --body-file proof.md --attach ./before-1440.png --attach ./after-1440.png`. Each named file becomes its
  uploaded URL; a reference without an `--attach` stays a broken local path and the command still succeeds. Quote a
  name with a space. Images and GIFs up to 10 MB, 50 files a command. For the description, `gh pr edit <N>` takes the
  same `--attach`: without a body flag it appends the media to the description as it is, and `--body-file` replaces the
  whole description.
- Uploads stop at the first that fails, and `gh` exits non-zero: with none uploaded no comment is posted, with some the
  comment holds only those. Open the pull request before trying again, never post again blindly. If no comment was
  posted, there is nothing to edit: fix the cause and run the command again. If one was, `--edit-last` (the same
  command plus `--edit-last`) replaces it, but it edits your newest comment on that pull request: use it only after
  you saw that this comment is the proof. With an older `gh` or without push access to the repo, post the words, say
  the media are still to be attached, and commit them nowhere.
- What a home holds stays on the machine: the repo is public, and so is everything written into it. A commit
  message, a pull request, an issue, a comment and a test never carry what was read from the owner's home or a
  `home:fork` of it: no routine's, chat's or agent's name, no id of a conversation, task or session, no time
  something ran, no usage or cost figure, no line of a log or a transcript. Say what was found in general words ("a
  routine's run started a session", "the report fell short by its runs"), give numbers only from a throwaway home or
  a test, and read the message again for these before every commit and before every post.
- An upgrade keeps the owner's home: a home any release made opens in every later one. Format 3, the floor, holds every
  release from 0.1.0-alpha.1 to 0.1.0-alpha.14, so test/fixtures/homes/ keeps a home for each distinct shape a release
  stored, not one per format. A doc's shape (a field `initial` has, a field's type, a field of its records) changes only
  with its `version` and a `migrate` from every earlier version. A stored shape (a doc, a task's input or checkpoint, a
  file in the home, what a pinned dependency keeps there) changes only together with three things: a step appended to
  `MIGRATIONS` in src/core/format.ts, which moves the home's format (a doc may convert through its definition's
  `version` and `migrate`, and the step then does nothing more: the format still moves, so an earlier build refuses the
  home plainly instead of failing on a doc it cannot read); the step's kills and thrown faults under `test/fault/`
  (principle 10: it can stop anywhere and run again); and a home of the new format kept under test/fixtures/homes/
  (test/home-upgrade.test.ts says how). A released step and a kept home never change, and a kept home that stops opening
  means a missing step, never a fixture to redo. A shape nothing released has stored yet changes in place.
  test/stored-shapes.test.ts covers the shapes doc by doc.
  test/doc-shapes.test.ts holds each doc's version, fields and type in test/doc-shapes.json; after a deliberate change,
  rewrite it with `BANDA_DOC_SHAPES=write npm run test:fast -- test/doc-shapes.test.ts`.
