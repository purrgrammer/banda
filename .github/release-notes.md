banda 0.3.0, unsigned, for Apple silicon Macs on macOS 14 or newer, for Linux x64 on Debian 12 or newer and Ubuntu 22.04 or newer, and for Android phones (arm64).

**New.**

- Agents search the web. DuckDuckGo needs no key and is the default; Brave Search can be chosen in Settings, and shows Brave's mark (#205, #217, #256). `web_fetch` reads PDFs (#216).
- An agent's page can run its scripts (#253). The page is sealed from banda: it cannot reach the app, your token, banda's storage, the API or the window. It is not sealed from the internet. This holds in the desktop app and the web app (#257, #259) and on Android (#261). A page whose scripts banda can't seal here shows a notice instead of running them.
- banda notices when a provider's sign-in stops renewing, and checks it until it works again (#235). Routines and watches wait for it instead of failing, and run once when it is back, saying they ran late (#252). In a chat it is one line above the composer, with Sign in again. You get one notification per outage on each device, and none while banda is in front (#260).
- An agent's face shows what it does: at work, thinking, waiting on you, failed, or glad. It asks with a "?", nods twice at a yes, and dozes while its routines are paused. Failed, waiting and paused read at a glance on a small row. A face shows the same look in its row, the header and the panel, and in a group; a still face eases into motion and back to still. Settings, Appearance, Faces chooses flat, fluffy or glass (#229, #233, #237, #238, #295).
- The chat list says apart what waits on you, what reacted and what is unread. A reaction is no longer a message, and an open question no longer counts as unread (#231).
- The chat says when the band's computer is off and why, with Start it where that helps. Settings can start it too (#230, #245).
- A routine that follows something can end itself once that thing is over, and says so in one line (#226).
- First run ends when your lead agent has answered you once: its first real answer is the check that the model works (#228).
- The same failure, one after another, folds into one line with "N earlier failures" (#249).
- An agent can read its usage by chat, routine, day or outcome, over a window of dates (#194, #201).
- GitHub's connection asks for every toolset, so workflow runs, notifications and discussions can be read. Each GitHub account signs in again once (#247).
- A provider's key is checked as it is saved (#262). A key the provider refuses (401) is never stored, and the previous key stays. A key it takes while refusing the request (403) is saved, and banda says so. When banda can't reach the provider to check (a proxy's 407, a 429, a 5xx, no network, or no answer in 30 seconds), the key is saved, and it says so.

**Fixed.**

- When banda refuses something you pressed, it says so where you pressed, in its own words. The service's raw text goes only to the log (#234, #250). Settings, a group and the browser do too, as does giving the page back (#246).
- A model's failure reaches you in banda's words, with a fix where banda knows one (#242). When banda can't reach the model provider (no network, a closed port, no answer), a chat, group, routine or greeting says "banda couldn't reach the model provider." instead of saying it is busy (#273).
- A coding session that waits on you counts as waiting, in its chat, the header and the tray (#243).
- The computer's runtime files move out of `/tmp`, so macOS no longer deletes them and the computer keeps starting. The first start of this version stops the computer once to move them (#227).
- A provider's sign-in refreshes once across banda's processes, so a refresh is no longer spent twice (#223).
- A sign-in ends only when the service says its token is invalid (`invalid_token`). Any other refusal ends nothing (#247).
- A copy of a home (a fork, a restore, a copied folder) never starts or resumes the coding sessions of the computer it came from, and never stops its local servers (#239).
- Homes made by 0.1.0-alpha.8 or earlier open again, with their connections (#236). A server of yours under a name banda now ships shows as an earlier row, with Forget and Add again (#251).
- The Android app scans the pairing code itself and ships no Google code; it is a third smaller (#206).
- A question that waits on you survives any number of restarts (#208). A watch is refused when its connection can't read what it follows (#248). A link banda won't open shows its words, not "[blocked]" (#219). Credentials are hidden in more of the error text banda shows (#240).
- A Slack message named in a sentence keeps a readable width: its words show beside their author, cut short with "…" where they don't fit, and the sentence goes on beside it, with no blank gap (#269).
- Removing an agent, a routine or a watch asks you like any other change to them, with a card in the chat and a notification, and the agent shows as waiting on you. A watch changed outside the `watch` tool asks too (#270).
- In the desktop app, notifications can be turned on. Settings no longer says "Your browser blocks them", and they never worked there before, in 0.2.0 too. A page's scripts still get no notifications, microphone, clipboard or fullscreen (#282).
- On the first screen, a provider banda has no ready-made setup for, such as one whose key is in your environment, leads to choosing its model instead of a dead end. A provider with a single model has it picked (#283).
- An agent's Library (its panel, Work) lists what the agent published from a routine's run or a group's room (#296). What a routine or a room published before 0.3.0 still doesn't show there: nothing recorded who published it.
- Settings, Model no longer moves "Add a provider" down as the providers are read, so a tap on it can't land on a provider. It says "Reading the providers…" until they are read (#300).
- Internal: tests, CI (the Android app is built on every change to `main`, #266; a lint warning fails the check, #298; browser tests name their daemon, #299; tests and dev servers name their daemon, a failed wait says what it waited on, Vite bundles once per run, the typecheck runs in parallel, CI splits its longest jobs, no longer cancels pushes to `main` and reuses the built computer runtime, and a test race is fixed, #301 to #307), licence notices and pi 1.8.0.

**Known limits.** The app has no Stop for a chat's run, other than the live browser's; a coding agent's session has its own Stop. All your agents share one computer. A page's scripts can reach the internet. The copy check of #239 reads a home's folder identity, which has edges:

- A copy made below the file system (a cloned volume or machine, a Docker layer) keeps the identity, and counts as the same home.
- A backup restored in place of a deleted home can get its inode back, and count as the same home.
- A remount that numbers the volume anew makes a home read as another: its sessions are not resumed.
- On a file system with 1-second timestamps (HFS+), a new home decides by device.
- `touch -t` on the home's folder changes its identity: its sessions read as another home's and are not resumed.
- Copied turns still resume in a copy, and can open new coding sessions there.
- Native resume of a coding session is lost once on upgrade.
- With no connection, banda still retries the model provider for about 14 seconds (after 2, 4 and 8 seconds) before it says it couldn't reach it.
- Through Amazon Bedrock, a provider banda couldn't reach can still read as busy.
- A key's check is shown only where you saved it. After a reload it reads "Key saved, not yet used".
- Custom providers and the cloud providers' forms don't check a key yet.

**Upgrading from 0.2.0.** 0.2.0 wrote home format 8; 0.3.0 reads format 12. The first time it opens a 0.2.0 home, it backs the home up to `~/.banda-backups/before-format-9` (without the computer's files, which the upgrade does not touch), then upgrades it in place. After that, 0.2.0 refuses to open the home. To go back to 0.2.0, quit banda, move `~/.banda` aside (for example to `~/.banda-0.3.0`), and run 0.2.0's `banda restore ~/.banda-backups/before-format-9`: it restores only into an empty home. What happened since the upgrade is lost. A home from 0.1.0 (format 4) upgrades straight to 0.3.0, backed up first to `~/.banda-backups/before-format-5`; a home from any pre-release since 0.1.0-alpha.1 upgrades too, and only a home from before the first pre-release is refused.

<!-- until #129: banda is notarized, then macOS opens it as any app and this goes. -->
**Opening banda the first time**

banda isn't notarized by Apple yet, so macOS stops it once.

1. Open the .dmg and drag banda to Applications.
2. Open banda. When macOS says it can't check it, click Done.
3. Open System Settings → Privacy & Security, scroll down and click Open Anyway. Enter your password, then click Open.

After that, banda opens as usual. [Apple's guide](https://support.apple.com/en-us/102445)

**What was tried.** On 0.3.0-rc.2, the page checks were run on an Android phone. On `main`, with stand-in model providers: pages with scripts are sealed in Chrome, Firefox 144 and Safari 26.5; the desktop app (a development build) handles notifications, the microphone, copying and fullscreen, and a page gets none of them; a new user's first minute was walked on a fresh home. Not yet tried: a real Linux computer, and installing the published 0.3.0 desktop and phone packages themselves.

**Linux.** Install the package with `sudo apt install ./banda-*-linux-amd64.deb`. The computer needs hardware virtualization: your account must be able to read and write `/dev/kvm` (on most distributions, `sudo usermod -aG kvm $USER`, then sign in again). It runs under X11 and Wayland.

**Phone and web.** The Android app is `banda-*-android-arm64.apk` here, and on [Zapstore](https://zapstore.dev/apps/app.banda). On an iPhone or in any browser, use the web app at [app.banda.rocks](https://app.banda.rocks/): it is built from the newest commit on `main`, not from this release, and may change each time it is opened. Both pair with banda on your computer from Settings, Devices.

**Updating.** banda does not update itself. To update, download the new release and install it over the old one. The Android app installs over the one before.

The command-line archive includes Node.js. Unpack it and put `banda/bin` on your PATH. The desktop app and `banda serve` use the same home.

`SHA256SUMS` covers every file here. The Mac and Linux downloads carry a virtual machine with a Linux kernel and Debian guest images. Their source code and license notices are the `banda-*-sources-*.tar` and `banda-*-notices.tar` files of this release, and `release-materials.json` binds them to each download by SHA-256. `RELEASE-SOURCES.md` says what they hold, what they leave out and how to check them. The release workflow assembled them; no person reviewed this set before publication.

Each download also carries the third-party license notices for what is inside it: `banda/app/licenses` in the command-line archive, and the same folder inside the desktop app, which its tray menu opens (Third-party licenses). `README.txt` there says which file covers what. The desktop app includes FFmpeg as a shared library built by Electron, licensed under the LGPL, version 2.1 or later; its source code is in the `banda-*-sources-*.tar` files.
