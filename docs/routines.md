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
reads `RoutineRuns`): it marks the record `paused: "ended"` with when, why and the run, so that run's call replayed
ends nothing twice, and puts one plain `banda.routine-ended` line in the chat ("<title> · done: <why>", as a watch
that ends says it), which counts as unread; Resume, or a version from the box the owner allows (`accept`), brings it
back, and the owner's own edit does not. Its fault point is `end:before`/`end:after` in test/fault/routine-worker.ts. Watches have
their own section ([Watches](watches.md)).

A due time whose agent thinks with a provider whose sign-in fails to renew (`SignInTrouble`) is held: the task's
checkpoint is `held`, naming the provider, and it waits on that provider's check task (`waitOut` in
../src/core/sign-in-waits.ts), so any clear (the check working, a sign-in, a renewal elsewhere, a sign-out) ends the wait
with no clock; with no check alive it looks again hourly. Nothing is recorded meanwhile, and `fired` stays, so the run
that follows is one for every due time that came. `reconcile` makes a held task again once its agent thinks with
another provider (the daemon reconciles on every change of the companion's choice of models, and an agent's file on its
acceptance). Run now goes around it.

Entry points: ../src/core/routines.ts, ../src/core/schedule.ts, ../src/core/control.ts, ../src/server/routines.ts,
../web/src/app/routines.tsx and ../web/src/chat/RoutineEditor.tsx.
