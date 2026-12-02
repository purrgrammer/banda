# Substrate conformance

Check pi-env, pi-durable and chord before adding local mechanisms. Preserve exact lockstep versions. Reproduce
upstream failures with a small conformance case, retain necessary local safeguards and remove them only once a
verified upstream version makes them redundant.

## Rules

Watch-event loss must not silently strand accepted-definition changes. A cancelled command kills its process group
and cannot leave authoritative workflow work running outside its task. Verify sanitizer behavior and skip/window
semantics with recorded conformance cases before changing wrappers or claiming support. A skipped case is not proof.
