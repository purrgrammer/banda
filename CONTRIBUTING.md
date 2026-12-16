# Contributing

The path from a fork to a pull request, for anyone, with or without write access to this repository.
[AGENTS.md](AGENTS.md) says how to work on banda (from a task to a merge, principles, checks); read it first.

## Before you start
- A small fix or a change of words: open a pull request. Anything larger, and any change to core
  ([Checks by change](AGENTS.md#checks-by-change)): open an issue first and wait for an answer. Work is
  tracked in issues and pull requests.
- A security issue goes privately, as [SECURITY.md](SECURITY.md) says: never in an issue or a pull request.

## Set up safely
Working on banda needs no keys, accounts or real data.
- Node 26 (`mise install`), then `npm ci`.
- `npm run check`, `npm run typecheck`, `npm test`: temp homes and a fake model, no network or keys. While editing,
  `npm run test:fast -- <file>`. `test:faults`, `test:computer` and `test:docker` run in CI, not on your machine.
- To see the app: `npm run try -- chat --keep` serves it on a throwaway home with a scripted model, until Ctrl-C, and
  removes the home. `npm run try` lists the other scenes; without `--keep` it takes their images.
- To try it with a real model: `npm run build`, then `BANDA_HOME=$(mktemp -d) node dist/cli/index.js serve`, and open
  the link it prints. Use a model on your own computer ([README](README.md#get-started)) or your own provider account,
  and invent every piece of data you give it. A checkout refuses your `~/.banda` unless you name it: don't, and never
  use a fork of it (`npm run home:fork`) for a contribution.
- A daemon you served with a computer leaves that computer behind when it stops: a cache in the temporary folder, or
  with `--box container` a container with its networks and volumes. No command removes one home's alone, and
  `npm run boxes:sweep` is no step of this path: it removes the boxes of every home it cannot find, others' included.
  To leave nothing, serve with no computer (no bundle and no `--box container`), or in a virtual machine or an OS user
  with a Docker engine of its own. By hand, remove only what you know your own throwaway home made, never by a
  pattern or a prune.

## Open a pull request from your fork
1. Fork, branch from `main`, small commits prefixed `feat:`, `fix:`, `docs:`, `refactor:` or `test:`; each message
   says why.
2. Run the checks your change calls for: [Checks by change](AGENTS.md#checks-by-change) sets them by what the change
   can break, not by its size. A fix brings a test that fails without it: `npm run prove` shows it.
3. Open it as a draft. In the description: what and why, the issue, which kind of change it is, the commands you ran
   with their result, and what you did not or could not run. A suite that skipped is reported as skipped, never as
   passed.
4. Images at desktop and phone width only when something visible changes: `npm run try -- <scene> --base` takes them
   before and after, and `npm run proof -- <PR> <folder>` publishes them as an artifact of the pull request (a GIF,
   where motion is the change, by hand).
   Where no test can show a fix, say so on a line of the description: `Not proven: <why, and how you saw it>`.
5. Never attach or paste a token, a pairing link or code, anything from a real home, or a log or transcript of one.
6. Mark it ready when `gate` is green: the one check that says whether all that ran passed
   ([what CI runs](docs/verification.md#what-ci-runs)), about five minutes after a push. A first contribution's runs
   wait for the maintainer to allow them. The maintainer reviews, may ask for changes, and merges.
