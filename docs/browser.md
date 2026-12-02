# Browser isolation secrecy and take over

Priority: **High**. Implementation status lives in [Status](status.md).

## Findings

Sensitive fields and owner-typed values receive protection, but displayed-key detection depends on token shapes and DOM attributes. Unknown formats or alternative rendering defeat a universal secrecy claim. Chromium runs without its sandbox and with site isolation disabled. It identifies itself as banda in its user agent and does not evade bot checks. Browser reads, shared sessions and owner-control transitions require an explicit verified contract.

Entry points: ../src/box/browser.ts, ../src/box/browser-tools.ts, ../src/box/snapshot.ts, ../src/box/container.ts and ../proxy/addon.py.

## Work and exit criteria

- Resolve the sandbox/site-isolation constraints before relying on a shared browser profile. Independently test
  renderer compromise assumptions, cross-chat reuse, stale refs, take-over and in-flight writes.
- Specify which secrets the boundary actually protects. Unknown token formats, canvas/text rendering and encoded
  copies defeat universal heuristic claims; use explicit owner secret handling and test that path.
- Bind approved sends to exact bytes and session authority; sensitive sends remain owner-only. Test redirects,
  subresources, clicked links, multipart refusals, cookie lifetime and unsupported upgrades.
- Provide signed-in site/key inventory, removal, owner-send activity and accurate approval scopes. Prove masking
  for snapshots and screenshots and use the app at both widths.
- Exit: browser acceptance passes under the supported contract. A failed isolation or secrecy spike blocks release
  until resolved; browser removal is not authorized by the current scope decision.

Follow [Delivery](delivery.md) and the relevant gates in [Verification](verification.md).

## Open work

Recheck these items against current code before implementation; an unchecked item is not a freshly verified
defect. Remove it only when its fix and acceptance evidence are recorded in a commit.

- [ ] An address opened or a link clicked reaches any public host, and what the agent types or a page writes there with no session of the owner's goes unasked: what a URL or a form carries out is bounded only by public-host reads
- [ ] Site isolation is off in the box's browser (one tree to read and mask), and Chromium runs without its sandbox: the container and its uid are the boundary
- [ ] Uploads (a file chooser) and downloads are refused; a multipart body Chromium does not report whole never matches its hash, and is held at the proxy as a ticket
- [ ] Keys a page shows are recognised by their shape (prefixes, JWTs, long mixed-case tokens): a key of another shape reaches the model, and an id of that shape is hidden from it
- [ ] Keys kept for a host land in `auth/egress.json`: the app cannot list or remove them yet
- [ ] The owner's own sends from the browser (while they hold it) are not in the activity
- [ ] Signed-in sites are known from a sign-in hand-over only: a sign-in the owner makes after taking over on their own is kept by the browser but not known as theirs, so what goes with it goes unasked (left so by the owner for now)
- [ ] A session set at a site other than the one handed over (a cookie a frame or a script's read set for another host) is not known as theirs: what goes with it goes unasked
- [ ] A page's own tools are called by name: no Chromium at hand (the box's Debian 156, Chrome 158) reports a `toolId`, so between banda's last check and the renderer's lookup a page can swap what runs under the name, or the frame navigate to another document; call by `toolId` once the box's Chromium has it
- [ ] A page tool's output is masked for keys and, where they appear as they are (raw or inside a JSON string), what the owner typed and the values of sensitive fields: a value of fewer than four characters (a CVV, a short PIN), one the page transforms (encoded, cased, split) and another secret the page holds (its storage, a token a tool returns, such as Bitrefill's `invoice_access_token`) reach the model
- [ ] A page tool whose schema asks for a token (`access_token`, by `sensitiveField`'s pattern) is not callable: Bitrefill's `get-invoice-by-id` and `update-order` are listed but not callable
- [ ] Cancelling a page tool's call asks the page to stop (its `signal`); its script may go on, and what it then writes acting as nobody goes with the agent's next action
- [ ] Cross-origin frames' tools (`allow="tools"`) and declarative form tools are listed and never called
- [ ] Bitrefill's edge answers the box's HeadlessChrome user agent with a challenge page: its tools never reach the agent there (a bot check, not handed over)
- [ ] A sign-out clears the storage of the site, the hosts its cookies were for and the frames the tab opened there; a subdomain's storage the tab never opened since the browser started stays
- [ ] A request's page is its frame's address as last navigated: from a frame the page wrote into without navigating (about:blank, srcdoc), a request to an allowed signed-in site is stopped
- [ ] Session cookies (not persisted by the site) go when the browser closes after five idle minutes
- [ ] The live view is JPEG frames over SSE, dropped for a slow screen; no clipboard out of the page, no audio
- [ ] The user agent names banda (`banda/<version>`, src/box/browser-start.ts) and drops "Headless"; the rest stays as headless Chromium has it: `navigator.webdriver` true, SwiftShader WebGL, an 800×600 screen behind a 1280×800 window, UTC and `en-US`. A true screen size and the owner's language and time zone are optional follow-ups, never a disguise
