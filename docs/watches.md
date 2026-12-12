# Watches

A watch follows one object through a connection and wakes its agent when it changes, until what ends it (DESIGN.md
"Watches"). The object side (how a kind is followed, the shared reading, Follow on the card, the event line's words)
is in [Connections](connections.md); this section owns the watch itself: its file, task, health, tool and the panel's
Watching list.

Entry points: ../src/core/watches.ts (the file, the task, the looks), ../src/server/watches.ts,
../web/src/app/watches.tsx and ../web/src/chat/Watch.tsx.

While the provider its agent's chat thinks with fails to renew its sign-in, a look that would wake holds instead
(`decide`'s `signIn`), as it holds for a run still going: the cursor stays, what each look saw is kept, and it looks
again at its cadence, so the first look once it works wakes once with all of it; an object that ended meanwhile is held
too, and that wake carries the ending. A hold keeps the provider's check alive (`held` in
../src/core/sign-in-trouble.ts), since only the check can say it works again. Check now wakes anyway.

## How it works

**The watch.** `agents/<agent>/watches/<name>.md` (or a shared `watches/<name>.md`) is a "before" file: the object (a link), the account, `until`,
`wakes_a_day` and a body the agent gets at every wake. The `watch` tool writes one as a card ("Follow banda#142 until merged?"); Follow on an object's
card and the panel's Add write the owner's own, accepted in the commit that stores them. The store holds the watch's
task, its id and where its file is: its reading, its health, its wakes. Its identity is its agent, connection,
canonical object and resolved account (DESIGN.md "Watches"); the file's name is its connection, kind and that
identity's hash. Its id is minted in the store and says nothing of its file; its record holds the file's path, and
nothing else joins the two. The id names it in the store, the API, its wakes and its card.

**The task.** The first look happens before the watch is live and is its baseline; a failed first look makes no
watch. Each look reads with the account's credentials in the daemon, diffs against the reading before and sorts the
changes by the kind's rules: wake, tell or nothing. A wake is one input in the agent's chat, keyed by the change
itself, so a look repeated after a crash yields the same wake once. Changes during a run or within the settling time
coalesce; busy cadence and wakes a day as the kind and the file say. `until` ends it with a last wake. Pause stops
looking; resume looks and reconciles into one wake marked as such. Switching the account off, signing out or removing
the connection ends its watches in that commit. Pause routines and Pause all routines hold watches too.

**Health.** What the owner wants (on, paused, done) and what the daemon sees (looking; can't reach, since when;
behind) are separate facts. The row says the observed one in words; an hour unable to look draws an error line and
marks the chat unread; a gap that cannot be replayed is closed by a fresh reading, and the next wake says so. Never
"caught up" when it is not.

**In the chat and the panel.** The event line (the kind's words, the service's icon), the object's card beneath, the
agent's reply when it had one; a tell draws the line and the card without a run and does not count as unread. The
panel's Watching list under Routines: rows (icon and title, until, last looked, last saw, paused or done), Check now,
Pause and Remove; tapping opens the card and the editor; Add takes a link. Every state in the specimen, light and dark,
both widths.

**Verification.** A fault worker on a watched pull request under `test/fault/`: thrown faults and SIGKILLs at every
look, the diff's commit, the wake's submit, the end, pause and resume, and the account's switch; properties over
generated scenarios of readings (duplicates, out of order, bursts, a change before the first look completes, a revoked
account, a cancel while a wake is pending, a thousand changes in one look, days of readings skipped). Invariants: every
change the store recorded ends in a wake, a tell or nothing, recorded; a change wakes at most once; no wake after
done, paused or ended by authority; the card's reading is the newest look's; a scenario replayed after any kill yields
the same wakes. Manual: a real pull request in a forked home, followed by asking in the chat and from the card, left,
returned to and merged, at desktop and phone width.
