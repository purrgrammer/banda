# Egress authority and durable intake

## Findings

The proxy retains held requests, read observations and direct-send receipts on persistent storage until the daemon
takes ownership. Ticket bytes and their approval or explicit not-sent resolution must be stored before acknowledgement;
recovery must not depend on another command. GET/HEAD/OPTIONS classification cannot establish absence of side effects
or private-data disclosure.

Entry points: ../proxy/state.py, ../proxy/addon.py, ../proxy/policy.py, ../proxy/ctl.py and ../src/core/egress.ts.
