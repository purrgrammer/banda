banda 0.2.0, unsigned, for Apple silicon Macs on macOS 14 or newer, for Linux x64 on Debian 12 or newer and Ubuntu 22.04 or newer, and for Android phones (arm64).

**New.**

- Agents shape the band themselves. An agent can make an agent or a group, change an agent's name, face, description, instructions, model or tier, and write skills. These take effect at once, without asking you first; the chat shows a line that says what was done, and opens to what changed. A new agent gets no connection or permission, and a change keeps the ones the agent had: those stay yours to give.
- Add an MCP server by its command, or paste its configuration as Claude Desktop or Cursor write it. It runs on your computer, outside the agents' computer, with your access. Nothing runs until you have read all of it and said run it, and only from the computer banda runs on, never from a paired phone. Its variables' values are kept apart and never shown again.
- An agent's panel opens on its Work: its Library, what it published, one row per artifact at its current version, then its Activity, its routines and watches.
- A routine's line in the chat opens that run's own conversation beneath it, live while the run goes on.
- When one agent messages another, both chats show a line that opens what the two sent each other, read only.
- Settings, Usage counts every call banda makes to a connection's server, by connection, account and tool, and what asked for it: an agent, a write you approved, a card, a watch or a sign-in. It now counts routines' runs too.
- Settings, General, About says which build the app is and which build banda on your computer runs.
- Newer models: Claude Fable 5.2, GPT-6.1 and 6.2, Gemini 4, Kimi K3.1, GLM-5.4 and others, for the providers banda already had.
- A coding agent's session that ends its turn with work still running in the background now says "Finishing" and waits for what the coding agent says next, then wakes your agent once. Stop ends a session in the middle of its turn, and the commands it started.

**Changed.**

- banda ships no skills of its own. A new home starts with none; first run in the desktop app offers to bring the skills and agents you have in other coding agents. A home that took banda's skills before keeps them.
- A skill file in the workspace is in effect as soon as banda sees it, whoever wrote it. The Skills page shows each one, and says what is wrong with any that cannot be. Removing a skill still waits for you.
- An agent's routines and watches live in its own folder in the workspace. A routine renamed or moved by hand can be allowed as a move, and keeps its runs and history.
- Long previews of others' words (an email, a Slack message, a coding agent's words) fold behind Read more. The agents' browser tells sites it is banda, not a headless Chrome.
- An artifact an agent names in a message is shown by its title and opens it.
- The app and banda say which version of their API they speak. An app newer than banda on your computer says banda needs updating; the 0.1.0 phone app still pairs and chats with 0.2.0, but shows no runs for a routine: update it to 0.2.0.
- Signing in to an MCP server asks for a refresh token where the server allows one, and says when a sign-in has run out.

**What it does not do yet.** The app has no Stop for a chat's run, other than the live browser's: a run stops when its work ends, or when the agent is archived. A coding agent's session has its own Stop. A run cut short by a crash goes on when banda opens again, and its chat may say "Stopped" where it was interrupted. All your agents share one computer, and nothing inside it keeps one agent's files or sign-ins from another's.

<!-- until #129: banda is notarized, then macOS opens it as any app and this goes. -->
**Opening banda the first time**

banda isn't notarized by Apple yet, so macOS stops it once.

1. Open the .dmg and drag banda to Applications.
2. Open banda. When macOS says it can't check it, click Done.
3. Open System Settings → Privacy & Security, scroll down and click Open Anyway. Enter your password, then click Open.

After that, banda opens as usual. [Apple's guide](https://support.apple.com/en-us/102445)

**Linux.** Install the package with `sudo apt install ./banda-*-linux-amd64.deb`. The computer needs hardware virtualization: your account must be able to read and write `/dev/kvm` (on most distributions, `sudo usermod -aG kvm $USER`, then sign in again). It runs under X11 and Wayland.

**Phone and web.** The Android app is `banda-*-android-arm64.apk` here, and on [Zapstore](https://zapstore.dev/apps/app.banda). On an iPhone or in any browser, use the web app at [app.banda.rocks](https://app.banda.rocks/): it is built from the newest commit on `main`, not from this release, and may change each time it is opened. Both pair with banda on your computer from Settings, Devices.

**Updating.** banda does not update itself. To update, download the new release and install it over the old one. The Android app installs over the one before.

**Coming from 0.1.0.** The first time 0.2.0 opens a home from 0.1.0, it backs the home up to `~/.banda-backups/before-format-5` (without the computer's files, which the upgrade does not touch), then upgrades it in place: your agents, chats, routines, connections and computer stay. After that, 0.1.0 refuses to open the home. To go back to 0.1.0, quit banda, move `~/.banda` aside (for example to `~/.banda-0.2.0`), and run 0.1.0's `banda restore ~/.banda-backups/before-format-5`: it restores only into an empty home. What happened since the upgrade is lost, and the computer's files stay in the home you moved aside. A home from a pre-release before 0.1.0-alpha.14 is refused and needs a fresh start.

The command-line archive includes Node.js. Unpack it and put `banda/bin` on your PATH. The desktop app and `banda serve` use the same home.

`SHA256SUMS` covers every file here. The Mac and Linux downloads carry a virtual machine with a Linux kernel and Debian guest images. Their source code and license notices are the `banda-*-sources-*.tar` and `banda-*-notices.tar` files of this release, and `release-materials.json` binds them to each download by SHA-256. `RELEASE-SOURCES.md` says what they hold, what they leave out and how to check them. The release workflow assembled them; no person reviewed this set before publication.

Each download also carries the third-party license notices for what is inside it: `banda/app/licenses` in the command-line archive, and the same folder inside the desktop app, which its tray menu opens (Third-party licenses). `README.txt` there says which file covers what. The desktop app includes FFmpeg as a shared library built by Electron, licensed under the LGPL, version 2.1 or later; its source code is in the `banda-*-sources-*.tar` files.
