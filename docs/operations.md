# Installation updates and support

## Findings

Process restart is well considered, but packaged runtime delivery, least-authority supervision, clean-machine installation, complete restore and update recovery are not established. Local dependency pins do not alone make every image/toolchain build reproducible or an update safe.

Entry points: ../src/cli/index.ts, ../src/daemon.ts, ../src/box/container.ts, ../box/Dockerfile, ../proxy/Dockerfile, ../src/home.ts and ../package.json.

## Native packaging

Native packaging compiles the pinned Microsandbox source with banda's existing-only execution patch. The packaging
helper verifies source, compiler and guest-agent inputs, uses a private Rust 1.99.1 toolchain and Cargo cache under
`release/cache/computer/runtime`, and records the build inputs and actual executable hash in the installed manifest.
The original vendor archive remains a verified firmware input. A source build failure has no fallback to ordinary exec.

Mac packaging needs the platform's C toolchain and targets macOS 14. Linux packaging runs the source build inside the
upstream digest-pinned manylinux 2.28 Docker image and checks that baseline before installation. Those are packaging
requirements. The installed native Mac and Linux applications use their bundled executables and need neither Rust
nor Docker. Windows keeps its existing backend until native qualification.

## Sources and notices

The Mac and Linux downloads carry GPL and LGPL code: the kernel inside the firmware, and the Debian packages of the
guest images. A release offers their source from the same place as the downloads. The release workflow assembles it
from its own builds, never by hand: it reads what each built computer contains (the installed manifest, each image's
package database and Python distributions) and fetches the source of exactly that. Every fetched file is checked
against a hash: one pinned in the repository (Microsandbox, the firmware, the kernel), one the pinned Cargo.lock
gives (crates), or one the distribution's own index gives (Debian's snapshot, PyPI). `release-materials.json` binds
the set to each download by SHA-256, and a tag publishes nothing when a source is missing, fails its hash, or the
index does not name the exact files being published.

Review is a person's act, so nothing a workflow writes says `reviewed`. The installed manifest's `redistribution`
is decided when the bundle is staged, before its bytes exist to be read: it is `reviewed` only for inputs the owner
recorded in `scripts/computer-distribution.json` (the alpha.12 Mac bundle), and `review-required` for every build
since. The release's index can only say `unreviewed`. What the set leaves out is written in the index and in
`RELEASE-SOURCES.md`, never implied.

A notice travels with the copy it covers, so every download carries its own in `app/licenses`, written when the tree
is staged from what was just staged: the npm packages' license texts from `node_modules`, the texts of every crate of
the pinned Cargo.lock, and each guest package's copyright path inside its image, which is where the image carries it.
`README.txt` there is the index and also names what lives elsewhere (Node.js, the computer's notices, Electron's
files). A package with no license to show stops the staging; an npm package without a license file is listed by its
declared license only once it is named in `scripts/notices.ts`. The desktop app's tray menu shows the folder.

The desktop packages carry FFmpeg as Electron's own shared library, under the LGPL-2.1-or-later. Its source is in
the release's set: Chromium's fork at the commit the DEPS file of Electron's Chromium names, and Electron's source,
which holds the patches it applies. `ELECTRON_SOURCE` pins them to the Electron in `desktop/package.json`, and
staging and the tests stop when the two differ, so a new Electron cannot ship with the old library's source.

## Working from a checkout

A source checkout is known by what its package root holds, `.git` and `src/cli/index.ts`; no release carries either.
From one, every command but help refuses the owner's home unless it is named (`--home`, or a `BANDA_HOME` that is not
empty), and `serve` takes a free port for any home but `~/.banda`. Installed releases do neither.

A box outlives its daemon, and a daemon touches no box but its own home's: a throwaway home's box stays after its
daemon stops and the home goes. A test run removes, after it ends, only the boxes of homes under its own run folder.
`npm run boxes:sweep` removes the boxes of every home it cannot find on this disk, on the Docker engine the shell
reaches, whoever's they are, and those of throwaway homes whose daemon does not run (a test's box has none): a
deliberate cleanup by the owner, never while tests run.

## A fork of the home

For the owner alone, to try the app with their own setup and conversations: agents never make, serve or probe a fork.
`npm run home:fork` copies the store (a consistent backup while its daemon runs), blobs, config, the owner's token,
proxy credentials and the box's volumes into a temporary home, links the provider sign-in, and pauses routines there;
then serve it as it prints. `--browser` also copies signed-in sites.

- **What it shares.** Forking only reads the source home, but `auth/providers.json` is a link, so the fork's daemon and
  `cache:probe` refresh the owner's real provider sign-ins and write them back into the source home (the lock beside
  that file keeps them from refreshing at once with the live daemon, and each refresh lands in the source home's
  `auth/refreshes.jsonl`). A source daemon built before that lock takes none: restart it first. Signing a provider out
  in a fork signs it out of the source home too (the last one only drops the fork's link).
- **What it does on its own.** Routines and watches are paused. The source's coding-agent sessions and local servers are
  not taken up, as in any copy of a home: a home is known by its folder's identity (device, inode, birth time), which a
  copy never shares. Everything else the store held goes on: turns under way or queued resume, call models through the
  shared sign-in, and run tools, which may start new coding-agent sessions in the owner's real folders. Send its
  agents no message you would not send to the live ones.
- **What reads it.** `cache:audit`, `turn:audit` and `citations:audit` (`-- --home <fork>`) are offline: how its history
  used the prompt cache, what its runs took, how its messages cited. The owner may hand a fork to an agent for these.
  `npm run cache:probe` sends invented text through the fork's sign-ins and spends real tokens, for what history cannot
  answer. All refuse the live home.

## Building the apps

- **Desktop and command line.** `npm run desktop:dev` opens the desktop app on a throwaway home; `npm run cli:pack` and
  `npm run desktop:pack` build this computer's release files into `release/`. `npm run desktop:linux` builds the Linux
  package in Docker, for the engine's CPU, and uses it on each supported distribution under X11 and Wayland (the
  computer's VM is not started: no KVM there); `npm run desktop:try` uses the Mac app `desktop:pack` left the same way,
  on a throwaway home. `node scripts/prebuild-images.ts` builds the box's images under the tags banda looks for.
- **The phone.** `mobile/`, Android only: the built web app in a Capacitor shell whose `Banda` plugin speaks the API
  over Iroh as a paired device. `npm run mobile:apk` builds a debug APK (the Android SDK at `ANDROID_HOME` or
  `~/Library/Android/sdk`; Gradle fetches the Java 21 it compiles with), `npm run mobile:install` installs and starts it
  on the running emulator or phone, `npm run mobile:test` runs the shell's own tests. Start an emulator with
  `-no-snapshot-save`; a `banda://pair` link given to `adb shell am start -a android.intent.action.VIEW -d '<link>'
  app.banda` stands in for the camera.
- **A release.** The owner pushes a `v*` tag, and the release workflow builds every target and publishes the
  pre-release.

## Signing the Mac release

A tag's Mac app is signed with banda's Developer ID, notarized and stapled by the `mac-sign` job of release.yml; a
manual run and a local `desktop:pack` sign ad hoc. The owner makes each credential and stores it in the repository's
Actions settings; no one else handles them.

| Name | Kind | What it holds, and how the owner makes it |
|---|---|---|
| `BANDA_MAC_CERTIFICATE_BASE64` | secret | The Developer ID Application certificate with its private key, exported from Keychain Access as `.p12`, then `base64 -i cert.p12`. Made at developer.apple.com → Certificates (Account Holder only). |
| `BANDA_MAC_CERTIFICATE_PASSWORD` | secret | The password chosen for that `.p12` export. |
| `BANDA_APPLE_API_KEY` | secret | The text of `AuthKey_<id>.p8`: App Store Connect → Users and Access → Integrations → Team Keys, Developer access. Apple offers the download once. |
| `BANDA_APPLE_API_KEY_ID` | secret | That key's Key ID. |
| `BANDA_APPLE_API_ISSUER` | secret | The Issuer ID shown above the team keys. |
| `BANDA_APPLE_TEAM_ID` | variable | The team's ten-character Team ID (Membership details). Public in every signature, so a variable and printed in the log. |

Renewal: the certificate's expiry date shows under developer.apple.com → Certificates. Apps signed while it was valid
keep opening after it expires, but nothing new can be signed: before that date, make a new one and replace the first
two secrets. Revoke the old one only if its key leaked (revoking stops apps signed with it). An API key does not expire; rotate it by
making a new one, replacing the three `BANDA_APPLE_API_*` secrets and revoking the old key. The Developer Program
membership is yearly: when it lapses, notarization stops.

Failure looks like this, and nothing is published: a missing secret fails `mac-sign` naming it; a certificate for
another team, expired or with a wrong password fails electron-builder; a rejected notarization prints Apple's log;
the verification step fails if any Mach-O in the app lacks the Team ID or the hardened runtime, or Gatekeeper refuses
it. `publish` refuses to run unless `mac-sign` succeeded. Fix the cause and push a new tag; the job's
`mac-signing-evidence` artifact keeps the notarization result, Team ID and SHA-256 sums.

## Pushes to main

`main` changes through pull requests the owner merges. One workflow pushes to it directly: site-downloads.yml, when a
release's links change. Where a ruleset protects `main`, it pushes with the deploy key in the secret `SITE_PUSH_KEY`,
which the ruleset lets through; with no such secret it uses the workflow's own token. A push with the key also starts a
CI run on `main`.
