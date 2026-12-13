banda 0.3.0-rc.2, a release candidate for 0.3.0, unsigned, for Apple silicon Macs on macOS 14 or newer, for Linux x64 on Debian 12 or newer and Ubuntu 22.04 or newer, and for Android phones (arm64). It is here to be tried before 0.3.0; 0.2.0 stays the latest release.

0.3.0-rc.1 was tagged but never published: its Android build failed on Maven Central's rate limit. This candidate is rc.1 with the fixes below, and the first one you can install.

**New.**

- Agents search the web. DuckDuckGo needs no key and is the default; Brave Search can be chosen in Settings, and shows Brave's mark (#205, #217, #256). `web_fetch` reads PDFs (#216).
- An agent's page can run its scripts (#253). The page is sealed from banda: it cannot reach the app, your token, banda's storage, the API or the window. It is not sealed from the internet. This holds in the desktop app and the web app (#257, #259) and on Android (#261). A page whose scripts banda can't seal here shows a notice instead of running them.
- banda notices when a provider's sign-in stops renewing, and checks it until it works again (#235). Routines and watches wait for it instead of failing, and run once when it is back, saying they ran late (#252). In a chat it is one line above the composer, with Sign in again. You get one notification per outage on each device, and none while banda is in front (#260).
- An agent's face shows what it does: at work, thinking, waiting on you, failed, or glad. It asks with a "?", nods at a yes, and dozes while its routines are paused. Settings, Appearance, Faces chooses flat, fluffy or glass (#229, #233, #237, #238).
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
- A model's failure reaches you in banda's words, with a fix where banda knows one (#242).
- A coding session that waits on you counts as waiting, in its chat, the header and the tray (#243).
- The computer's runtime files move out of `/tmp`, so macOS no longer deletes them and the computer keeps starting. The first start of this version stops the computer once to move them (#227).
- A provider's sign-in refreshes once across banda's processes, so a refresh is no longer spent twice (#223).
- A sign-in ends only when the service says its token is invalid (`invalid_token`). Any other refusal ends nothing (#247).
- A copy of a home (a fork, a restore, a copied folder) never starts or resumes the coding sessions of the computer it came from, and never stops its local servers (#239).
- Homes made by 0.1.0-alpha.8 or earlier open again, with their connections (#236). A server of yours under a name banda now ships shows as an earlier row, with Forget and Add again (#251).
- The Android app scans the pairing code itself and ships no Google code; it is a third smaller (#206).
- A question that waits on you survives any number of restarts (#208). A watch is refused when its connection can't read what it follows (#248). A link banda won't open shows its words, not "[blocked]" (#219). Credentials are hidden in more of the error text banda shows (#240).
- The Android app is built on every change to `main`, and the release reuses that build's downloads, so a release is no longer the Android app's first build. This is what stopped rc.1 (#266).
- Internal: tests, CI, licence notices and pi 1.8.0.

**Known limits.** The app has no Stop for a chat's run, other than the live browser's; a coding agent's session has its own Stop. All your agents share one computer. A page's scripts can reach the internet. The copy check of #239 reads a home's folder identity, which has edges:

- A copy made below the file system (a cloned volume or machine, a Docker layer) keeps the identity, and counts as the same home.
- A backup restored in place of a deleted home can get its inode back, and count as the same home.
- A remount that numbers the volume anew makes a home read as another: its sessions are not resumed.
- On a file system with 1-second timestamps (HFS+), a new home decides by device.
- `touch -t` on the home's folder changes its identity: its sessions read as another home's and are not resumed.
- Copied turns still resume in a copy, and can open new coding sessions there.
- Native resume of a coding session is lost once on upgrade.
- Without a network, a chat's failed reply can say the provider is busy instead of saying banda couldn't reach it. That is fixed before 0.3.0.
- A key's check is shown only where you saved it. After a reload it reads "Key saved, not yet used".
- Custom providers and the cloud providers' forms don't check a key yet.

**Upgrading from 0.2.0.** 0.2.0 wrote home format 8; this candidate reads format 11. The first time it opens a 0.2.0 home, it backs the home up to `~/.banda-backups/before-format-9` (without the computer's files, which the upgrade does not touch), then upgrades it in place. After that, 0.2.0 refuses to open the home. To go back to 0.2.0, quit banda, move `~/.banda` aside (for example to `~/.banda-0.3.0-rc.2`), and run 0.2.0's `banda restore ~/.banda-backups/before-format-9`: it restores only into an empty home. What happened since the upgrade is lost. A home from 0.1.0 (format 4) upgrades straight to this candidate, backed up first to `~/.banda-backups/before-format-5`; a home from any pre-release since 0.1.0-alpha.1 upgrades too, and only a home from before the first pre-release is refused.

<!-- until #129: banda is notarized, then macOS opens it as any app and this goes. -->
**Opening banda the first time**

banda isn't notarized by Apple yet, so macOS stops it once.

1. Open the .dmg and drag banda to Applications.
2. Open banda. When macOS says it can't check it, click Done.
3. Open System Settings → Privacy & Security, scroll down and click Open Anyway. Enter your password, then click Open.

After that, banda opens as usual. [Apple's guide](https://support.apple.com/en-us/102445)

**To check in this candidate.**

1. On Android, a page with a drawing script shows its drawing, with no notice.
2. On Android, inside such a page, `origin` is "null" and `localStorage` throws.
3. On Android, `fetch` from the page to banda's API and to the internet both fail.
4. On Android, a frame sent to `/` stays blank, and the app never loads inside it.
5. Pages with scripts in Safari and in the desktop app; the Mac's first start; an upgrade from a 0.2.0 home.
6. Save a wrong key for a provider: it is refused and not saved.

**Linux.** Install the package with `sudo apt install ./banda-*-linux-amd64.deb`. The computer needs hardware virtualization: your account must be able to read and write `/dev/kvm` (on most distributions, `sudo usermod -aG kvm $USER`, then sign in again). It runs under X11 and Wayland.

**Phone and web.** The Android app is `banda-*-android-arm64.apk` here. Zapstore keeps 0.2.0: a candidate is not published there. On an iPhone or in any browser, use the web app at [app.banda.rocks](https://app.banda.rocks/): it is built from the newest commit on `main`, not from this release, and may change each time it is opened. Both pair with banda on your computer from Settings, Devices.

**Updating.** banda does not update itself. To update, download the new release and install it over the old one. The Android app installs over the one before.

The command-line archive includes Node.js. Unpack it and put `banda/bin` on your PATH. The desktop app and `banda serve` use the same home.

`SHA256SUMS` covers every file here. The Mac and Linux downloads carry a virtual machine with a Linux kernel and Debian guest images. Their source code and license notices are the `banda-*-sources-*.tar` and `banda-*-notices.tar` files of this release, and `release-materials.json` binds them to each download by SHA-256. `RELEASE-SOURCES.md` says what they hold, what they leave out and how to check them. The release workflow assembled them; no person reviewed this set before publication.

Each download also carries the third-party license notices for what is inside it: `banda/app/licenses` in the command-line archive, and the same folder inside the desktop app, which its tray menu opens (Third-party licenses). `README.txt` there says which file covers what. The desktop app includes FFmpeg as a shared library built by Electron, licensed under the LGPL, version 2.1 or later; its source code is in the `banda-*-sources-*.tar` files.
