# Watches

Priority: **High**. Implementation status lives in [Status](status.md).

A watch follows one object through a connection and wakes its agent when it changes, until what ends it (DESIGN.md
"Watches"). The object side (how a kind is followed, the shared reading, Follow on the card, the event line's words)
is in [Connections](connections.md); this section owns the watch itself: its file, task, health, tool and the panel's
Watching list. Monitors (a command's output in the box) wait for their own design (DESIGN.md "Open").

Entry points: ../src/core/watches.ts (the file, the task, the looks), ../src/server/watches.ts,
../web/src/app/watches.tsx and ../web/src/chat/Watch.tsx.

## Work and acceptance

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

## Open work

- [ ] Watches by identity through the app against a daemon at desktop and phone width: three Slack channels of one
  agent, each card allowed alone; one channel for two agents and two accounts; a change written into an agent's folder
  by another (said to be nobody's ask); a shared watch and an agent's own on one object (each says it is followed
  twice)
- [ ] Watch files stay an input anything in the box may write, and a file renamed or moved by hand is a new watch:
  a move that keeps the id is later work
- [ ] Watches lost before identities (one file written over another) are not restored: nothing records what they
  followed, and none is guessed from a label; the agent asks again, or the owner follows them again
- [ ] A change written into another agent's folder is shown as nobody's ask and the owner's to allow, not refused:
  who wrote it is known only for the `watch` tool's own bytes. Who ran the command that wrote it is the box's
  ingestion to record, shared with routines' cards

- [ ] Slice 3 through the app against a daemon: a burst, a limit and an issue against real GitHub (the pass followed
  a pull request alone) (#35)
- [ ] Those kinds through the app against a daemon and real GitHub, at desktop and phone width (#35)
- [ ] GitHub's hosted server names no discussion comment's author (its answer is an id, a body and `isAnswer`), so
  there the account's own comments still wake, as by an author not known, until github-mcp-server's
  `get_discussion_comments` selects `author { login }` and GitHub deploys it. banda's side is done: the discussion
  kind reads whose a comment and a reply are by `author.login` where the answer names it (the account's own wake
  nothing, another's wake by name, a deleted account's say the author is not known, never inferred), checked over two
  recorded answers in test/watch-github-discussion-author.test.ts; nothing more can be fixed here (#38)
- [ ] GitHub's hosted server at the shipped URL (`/mcp/`) lists its default toolsets alone, 49 tools without
  `get_discussion`, `get_discussion_comments`, `actions_get`, `actions_list` or `get_notification_details`: a
  discussion, a workflow run, a check run's job and a notification cannot be followed through the shipped connection.
  The watch now says which tool the connection has none of (test/watch-unlisted-reads.test.ts), not "not connected";
  following them takes `/mcp/x/all`, which lists all 118 (a Connections change) (#38)
- [ ] A read's answer is cut at 50,000 characters (`MAX_RESULT_CHARS`), so a discussion's page of a hundred comments
  with their bodies (150 KB on a busy one) does not parse and the optional read is left unanswered without a word: the
  watch never sees a comment there. Fields, a smaller page or a larger bound for reads, and a health line for a read
  that keeps failing (#38)
- [ ] The Google kinds' changes against real accounts: whether a rename or a share moves Drive's `modifiedTime`,
  whether a deleted (not cancelled) event ends its watch, label names for user labels, a calendar's upcoming events
  (needs a sync token, not a moving window); a contact followed (the pass's account had no saved contacts); a
  calendar event's link carries its id encoded, so an event is followed from its card alone (#35)
- [ ] A discussion's comments are still one page of a hundred, oldest first: `get_discussion_comments` pages by cursor
  only, so its tail needs a walk of cursors; its `totalCount` keeps a comment off the page from being said gone (#34)
- [ ] The tail of a pull request's reviews and comments against real GitHub, through the app (#35)
- [ ] One read of a fixed query in place of four (GitHub's MCP server lists no GraphQL tool, so that is a Connections
  change), should a home hold more watches than that leaves room for (the readings doc's growth with many watches,
  #40)
- [ ] `npm run home:fork` carries no connection sign-ins, so a fork wants a sign-in per connection before a pass (#36)
- [ ] With the mail connection: Gmail's history id as a `pages` read, and a service subscription with renewal, as
  data ([Connections](connections.md)); push through a relay stays in DESIGN.md "Open"
