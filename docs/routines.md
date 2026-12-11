# Routines

Routines run on timers, with deduplicated wakes, runs a day, pause and run now. Every routine wakes in its
agent's chat; a wake draws its event line only when the agent replied or the run failed, and trouble (a failed run, a
skipped due time, the runs a day reached) is an error line that counts as unread. The panel's Work tab lists them;
a row opens the routine's detail in the same panel: Pause or Resume, Edit (the owner's own editor, in its place), and
its runs. Each run is recorded on the routine's record in the commit that fired or skipped it, and the commit that
ended its Turn says how it ended and where its wake is in the chat; what it said is read from the chat as the feed
reads it, so a run that spoke opens its line there and a quiet one opens nothing. A routine's id is minted in the
store and says nothing of its file; its record holds the file's path, and nothing else joins the two (DESIGN.md
"Routines"). A routine's run can end its routine with `end_routine`, the one tool only a run is offered (`chatTools`
reads `RoutineRuns`): it marks the record `paused: "ended"` with when and why, marks the run so a replayed call ends
nothing twice, and puts a plain `banda.routine-ended` line in the chat that counts as unread; Resume, or a new version
allowed, brings it back. Its fault point is `end:before`/`end:after` in test/fault/routine-worker.ts. Watches have
their own section ([Watches](watches.md)).

Entry points: ../src/core/routines.ts, ../src/core/schedule.ts, ../src/core/control.ts, ../src/server/routines.ts,
../web/src/app/routines.tsx and ../web/src/chat/RoutineEditor.tsx.
