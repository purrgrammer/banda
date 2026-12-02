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
