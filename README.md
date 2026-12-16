<p align="center"><img src="docs/band.svg" width="464" alt="Mara, Octo, Sancho, Atlas and Otto: the band"></p>

<h1 align="center">banda</h1>

<p align="center">A band of agents that work with you.<br><a href="https://banda.rocks">banda.rocks</a></p>

Sancho is your first agent, and you can add more. They have a computer of their own, apart from yours, to browse,
write and run routines in. Connect GitHub or any MCP server and choose which agents may use it. Reading is free; anything that
sends, posts or can't be undone waits for your OK.

![A group chat: Mara finds the trains, Sancho plans the food, and Otto turns both into a printable itinerary](docs/screenshots/group.png)

| | |
|---|---|
| ![Adding an MCP server: its tools listed, and access given to Mara only](docs/screenshots/connect.png) | ![Sancho reads the last five commits on GitHub and says what changed](docs/screenshots/github.png) |
| Connect any MCP server by its address, and pick who gets it. | With GitHub connected, agents read repositories, issues and pull requests. |
| ![Sancho asks before opening a GitHub issue, showing exactly what will be sent](docs/screenshots/approval.png) | ![Sancho asks to set up a routine that summarises new GitHub issues every Monday at 9:00, Lisbon time](docs/screenshots/routine.png) |
| Before it writes, it shows you the exact repository, title and text. | A routine wakes an agent on a schedule, in your time zone. |
| ![Mara's browser, live, reading Wikipedia's article on the Dom Luís I Bridge](docs/screenshots/browser.png) | ![A printable comparison page Otto made from Mara's research](docs/screenshots/page.png) |
| You can watch its browser, take over, or stop it. | It makes pages and documents you can print and keep. |

## What it does

- **Agents, each a chat.** Give each one a face, a name and a personality. Put several in a group and they work together.
- **A computer of their own.** Agents browse, write and run code in a virtual machine banda runs, apart from your own
  files. Watch an agent's browser live, take over, or stop it.
- **It asks before it acts.** Before anything that sends, posts or can't be undone, it shows you exactly what will
  happen, and you say yes or no.
- **Routines and watches.** Agents wake on a schedule, in your time zone, or when something they follow changes (a
  pull request, an inbox, a calendar), and stay quiet when nothing matters.
- **Connections.** GitHub, Slack, Gmail, Google Calendar, Google Drive, Google Contacts or any MCP server, for the
  agents you pick.
- **Coding agents.** banda speaks the [Agent Client Protocol](https://github.com/agentclientprotocol/registry), so your
  agents can hand code work to any coding agent that speaks it too, in your project folder, with its permission asks
  coming to you.
- **Memory, skills, pages.** Agents keep facts you can read, edit and delete, use the skills you add, and make pages
  and documents you can print and keep.
- **Any model, or your own.** Sign in with your provider account or paste an API key (every provider
  [pi-ai](https://github.com/earendil-works/pi/tree/main/packages/ai) supports), or run a model on your own machine
  with Ollama, LM Studio, llama.cpp, vLLM or any OpenAI-, Anthropic- or Mistral-compatible server.

> **Early software.** All your agents share one computer, and nothing inside it keeps one from another: code one
> agent runs can read the others' files and reach a site you allowed only for another. Run banda on a machine you
> trust, and do not rely on it to contain hostile code or content yet. See [SECURITY.md](SECURITY.md).

## Install

Download from [banda.rocks](https://banda.rocks/#downloads) or the
[releases page](https://github.com/purrgrammer/banda/releases):

| Platform | Download |
|---|---|
| macOS 14+, Apple silicon | desktop app (`.dmg`) or command line (`.tar.gz`) |
| Linux x64 (Debian 12, Ubuntu 22.04 or newer) | desktop app (`.deb`) or command line (`.tar.gz`); your account needs `/dev/kvm` |
| Android (arm64) | `.apk` from the releases page, or [Zapstore](https://zapstore.dev/apps/app.banda) |
| iPhone, or any browser | the web app at [app.banda.rocks](https://app.banda.rocks/) |

The phone and the web app pair with banda on your computer (Settings → Devices) and reach it from anywhere. The
agents' computer ships inside banda: there is nothing else to install. Intel Macs, Windows and Linux on ARM64 are not
supported.

banda does not update itself: install a new release over the old one. Your data in `~/.banda` stays; back it up
first.

### Opening banda on a Mac

<!-- until #129: banda is notarized, then macOS opens it as any app and this goes. -->

**Opening banda the first time**

banda isn't notarized by Apple yet, so macOS stops it once.

1. Open the .dmg and drag banda to Applications.
2. Open banda. When macOS says it can't check it, click Done.
3. Open System Settings → Privacy & Security, scroll down and click Open Anyway. Enter your password, then click Open.

After that, banda opens as usual. [Apple's guide](https://support.apple.com/en-us/102445)

**Command line.** If you use the terminal, this does steps 2 and 3 at once:

```sh
xattr -dr com.apple.quarantine /Applications/banda.app
```

## Get started

Open banda, pick a model provider and sign in or paste a key, and say hello to Sancho.

To use a model on your own computer, start its server first with at least 16,384 tokens of context, then pick it in
banda's provider list:

```sh
OLLAMA_CONTEXT_LENGTH=32768 ollama serve   # then: ollama pull qwen3:8b
```

In LM Studio, load a model with a context length of 32,768 or more and start its local server. A model that can't
call tools isn't offered.

## Build from source

You need [Node 26](https://nodejs.org) (`mise install` sets it up). Run a build from source on a throwaway home,
never on the `~/.banda` an installed banda uses: a development build may change a home so that a release no longer
opens it, and a checkout refuses that home unless you name it.

```sh
npm ci
npm run build
node scripts/microvm-bundle.ts --prepare   # once: the agents' computer (needs Docker and a C toolchain)
BANDA_HOME=$(mktemp -d) node dist/cli/index.js serve
```

It takes a free port: open the link it prints (signing in to Slack needs `--port 7788`). Without the bundle the
computer stays offline; `serve --box container` uses Docker instead, and `serve --box host` runs commands on your own
computer with no box.

To look at the app with no model and no computer, `npm ci` and `npm run try -- chat --keep` are enough: it opens on a
throwaway home with a scripted model, until Ctrl-C.

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) is the path from a fork to a pull request, [AGENTS.md](AGENTS.md) says how to work
on banda (from a task to a merge, principles, checks), and [docs/README.md](docs/README.md) says what it is for and
where each area's rules are. Report security issues privately as [SECURITY.md](SECURITY.md) says.

## License

[AGPL-3.0](LICENSE). Bundled third-party assets keep their own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
