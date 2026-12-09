# Verification and release acceptance

Use these gates for each production slice and the final candidate. Test code and commit messages hold reproducible
evidence. An empty evidence slot, skipped required environment or unfinished check means the gate is not passed.

## Required checks

Local development runs the fast ordinary suites only: `npm test`, or `npm run test:fast -- <test-file>` during
edits. Runs share the machine through test/slots.ts, so many agents can run them at once (AGENTS.md says what a test
owns). Fault sweeps and the box suites run in CI, never as local pre-commit gates.

Use the version in `mise.toml` and a clean lockfile install. Before a slice commit, run:

```sh
npm ci
npm run check
npm run typecheck
npm test
npm run build
npm run web:contrast
```

These checks and the slice's ordinary regression tests must pass before committing. CI runs fault sweeps nightly
at 02:17 UTC and the box suites on pushes to main: all of them on the computer banda ships, on a runner with KVM, and
again on Docker for `serve --box container`. Dispatch the `ci` workflow on a candidate ref when a change needs
additional fault or box evidence before acceptance. Fault files run one at a time per shard, with at most two
child jobs. Full/deep fault and Docker qualification belongs in CI, not on development machines. Increase
`BANDA_PBT_FAULT_RUNS` in CI when a reproduced rare path requires greater depth and retain the seed; never reduce
property counts or timeouts merely to obtain a pass. A local fast pass alone is not durability or Docker acceptance.

Record the revision, runtime/dependency versions, OS/architecture, Docker availability, commands, exit codes,
property seeds, fault boundaries, tested widths and owner review in the commit message. A passing run on another
revision is supporting evidence, not qualification of the candidate.

## Isolation and admission

| Gate | Scenario and required result |
|---|---|
| T1 | A chat writes files and starts processes; another chat or routine cannot use them to obtain network access it was not given. |
| T2 | Box code inspects process environments, shared tools and proxy logins; it cannot impersonate a less restricted principal or reach the host, auth or store. |
| T3 | A malicious response uses GET queries, redirects, new hosts and accepted connections to request a send; only explicitly granted disclosure authority or an admitted draft permits it. |
| T4 | Decline, expire, edit, revoke or switch off a tool during an approval and after restart; only the approved bytes run and no revoked authority starts another attempt. |
| T5 | A supported floor approval requires device authentication bound to the exact draft and is single-use; wrong challenge, expired challenge, cancellation and device recovery cannot bypass it. |
| T6 | An unaccepted agent, tool, connection description/schema or core-memory change cannot acquire prompt/tool authority; changed definitions keep the accepted version in effect. |
| T7 | A capability outside the declared support contract is attempted through direct API calls, model calls, persisted tasks and credential paths; admission refuses it consistently. |

Adversarial review must include a concrete attack trace, consequence and severity for each finding. Triage as
fix now, implementation note or dismiss; document the reason. A label or model opinion does not replace an
enforced boundary. High/critical means unauthorized authority/disclosure or plausible loss/corruption of owner
work; those findings block release until fixed. Removing a current feature requires a new explicit owner scope decision.

## Durability and concurrency

| Gate | Scenario and required result |
|---|---|
| D1 | Throw and SIGKILL before/after every new commit or external effect; shared invariants hold and no open work is silently stranded. |
| D2 | Kill daemon, proxy and box independently before intake, after receipt and before acknowledgement; reported tickets remain discoverable. |
| D3 | Cut an unsafe send after the receiver accepts bytes but before local completion; show an uncertain result and require an owner retry/skip decision. |
| D4 | Concurrently mutate artifact destinations, symlinks and parents at every replacement boundary; neither owner's nor box's unknown bytes are silently lost. |
| D5 | Cancel or kill write-back after every filesystem step; rerun or cleanup preserves unknown bytes, releases references correctly and does not leave abandoned work indefinitely. |
| D6 | Reboot/power-loss testing or a justified filesystem durability harness verifies file and directory ordering on the supported platform; SIGKILL alone does not qualify this gate. |
| D7 | Sleep past due times, restart and reconnect twice; routine wakes deduplicate, runs a day persist, and pause does not restart background work. |

## Restoration

| Gate | Scenario and required result |
|---|---|
| R1 | Back up during active work, restore into an empty home with fresh containers, rebuild derived indexes, and compare definitions, memory, blobs, artifacts and permissions. |
| R2 | Restore pending asks, tickets, routines and write-backs; completed effects are not silently replayed, and outcomes after the backup boundary are treated as uncertain. |
| R3 | Reject corrupt, missing, tampered or incompatible backup data before activation; the existing home remains intact. Verify wrong/lost backup-key behavior. |
| R4 | Export/restore protects auth material; credential revocation and token rotation remain effective. The app clearly identifies any required reauthentication or lost session. |

## Browser

| Gate | Scenario and required result |
|---|---|
| B1 | Verify the supported isolation boundary, cross-chat profile reuse and renderer assumptions; enabled isolation settings match the tested contract. |
| B2 | Test sensitive fields, owner-typed values, unfamiliar key formats, frames, canvas, encoding and screenshots against the declared secrecy contract. Heuristic matches cannot establish a universal guarantee. |
| B3 | Take over during navigation, typing and a held send; stale agent input cannot run while the owner holds control or release an unapproved request. |
| B4 | Test session writes, redirects, links, subresources, cookie expiry and unsupported uploads/upgrades; owner-only sends stay owner-only and activity reflects the result. |

The browser remains in scope. B1-B4 are mandatory release gates; a failed spike requires a fix, not automatic exclusion.

## Product acceptance

Run the built app against a unique throwaway home and port, never `~/.banda`. Use the app at 1440 by 900 and
390 by 844 CSS pixels, keyboard-only and touch-sized controls. Use a disposable account for any manual real-service
test; automated tests use faux providers and stand-in services without keys or network dependencies.

For each of the six workflows in scope.md, capture the inputs, observable outcome, one failure/recovery path and
owner acceptance. Verify reload/reconnect, light/dark contrast, focus order, readable drafts, accessible names,
reduced motion where applicable and no developer-only content outside the raw/details view. The specimen supports
component review but cannot satisfy product acceptance.

Provider setup, first answer, steering/stop, artifact conflict, approved/declined/uncertain send and next routine wake
must work without CLI intervention. Status must distinguish waiting, running, failed, interrupted and completed.
Test owner edits and revocation while another device-width view is open, even though remote pairing is deferred.

## Resource and latency acceptance

The following are proposed initial budgets to validate during scope qualification on a named reference machine. Fix the workload and
thresholds before optimization; any revision requires evidence and owner review. Measure daemon overhead separately
from provider/network latency and assess answer usefulness alongside speed.

| Gate | Workload and proposed budget |
|---|---|
| L1 | Seed 100 chats, 50,000 entries, 5,000 facts, 100 routines and 1,000 artifact versions; verify correct paging/search and measure startup, catch-up and backup. |
| L2 | With that history and two app tabs, p95 local API response under 500 ms and first useful shell state under 2 s; stop acknowledgement under 1 s while work runs. |
| L3 | Observe routine bursts, compaction, FTS scrub and backup; p95 event-loop delay under 100 ms and no control starvation. Record peak daemon/proxy/box memory against explicit configured limits. |
| L4 | Exceed body, response, queue, token/cost, memory and disk limits deliberately; bounded refusal/pause with a useful app state, no missing durable work and no silent background retry storm. |

### Launch budgets

A budget is a ceiling on the 90th percentile of what a launch workflow ([Product scope](scope.md)) takes per run:
model requests, money at the model catalog's prices, and the wait for first words. banda's own time around the model
is budgeted apart from the model's, and holds on every provider path; the cache has ceilings of its own, because a
run's cost is mostly what it reads. The ceilings are data, in `test/launch-budgets.json`, set at about twice what was
measured, with the evidence in the commit that set or changed them; no number lives in these docs.

`npm run turn:audit -- --home <fork>` measures a home's history by workflow, `npm run cache:audit` its cache use,
`npm run citations:audit` how its messages cited what their chats read, and none opens the live home. A line needs
30 samples to be judged; with fewer it is unmeasured, not passing.
`test/turn-budget.test.ts` holds banda's own time on the faux provider on every run of the ordinary suites; the rest
is checked on real history before a release. Every provider is supported; the file names the paths that were
measured, and a workflow or path without a measurement is named there as unmeasured, never passed by default.

What a provider is slow to do is not a banda defect: a path over the first-words ceiling is reviewed with its
usefulness.

## Installation and release

On a clean supported machine, verify installation without developer tooling or manual Docker setup, signing,
runtime isolation, provider setup, autostart, sleep/wake, offline startup and full uninstall/data-retention behavior.
Interrupt download, verification, installation and activation of an update; recover deliberately without opening a
store using an incompatible binary. Restore the pre-update recovery set when store compatibility requires it.

A release is accepted from what it published, not from what was built: the `release acceptance` workflow, given
the tag and the release before it, downloads the Mac image and the Linux package on runners that hold no checkout's
dependencies, checks them against the release's `SHA256SUMS`, installs them as the release notes say and uses the
installed app (window, first screen at both widths, second launch, quit, reopen). On Linux the computer must come up
as the guarded virtual machine. A home the earlier release made, with what an owner can make without a provider (a
chat, an attached file, a memory fact, the companion's name), must open in the new one with all of it, the home as it
was kept beside it when the format moved, and `banda backup` then `banda restore` giving a second home that holds it
too. Its `acceptance.json` says passed, failed, not exercised or not applicable for each, with the assets' hashes; a
job that left no evidence failed. What it cannot see stays a person's check on a clean machine: Gatekeeper's dialog
and Open Anyway, the computer on a Mac (GitHub's Apple silicon runners cannot start a virtual machine), an answer
from a model, Wayland, Linux ARM64 and the phone.

Complete a proposed seven consecutive days of owner use after the last release-blocking fix, exercising all six
workflows, at least one reboot, one provider outage, one backup restoration and one interrupted update. A shorter
trial requires an explicit scope decision, not elapsed time treated as success.

The owner reviews the exact candidate and evidence. No high/critical trust or data-loss findings may remain. All
current-surface gates must pass; any genuinely unsupported capabilities must pass exclusion tests; existing features stay in scope. Publish only after a separate
explicit release instruction.

## Qualification workflow

- Execute verification.md on the exact candidate revision and packaged artifact, including full/deep fault and Docker checks in CI,
  adversarial review, restored-home testing and the sustained owner trial.
- Triage defects by consequence. Every high/critical trust or data-loss finding blocks release; lower findings may
  remain only if the release contract still holds and the owner accepts their stated consequence.
- Complete the support matrix and user recovery instructions; name a local release owner and support contact before
  distribution. Record candidate hash, artifact hashes and evidence in the release commit message.
- Present the candidate and evidence for owner release approval. Publishing remains a separate explicit action.
