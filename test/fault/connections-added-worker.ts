/**
 * Brings a home with connections as 0.1.0-alpha.8 left them (format 9) to the build's format under a fault schedule, as a daemon's start
 * does: checks what the process before left, then runs until it settles, starting over after a thrown fault. The
 * step's one commit passes `commit:before` and `commit:after`. Prints how many attempts this process took, and how
 * many commits a run that met no fault made.
 *
 * argv: home, fault schedule JSON (Fault[])
 */

import { checkSettled, checkStopped, migrate } from "./connections-added-scenario.ts";
import { type Fault, Faults, InjectedFault } from "./faults.ts";

const [home, schedule] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(schedule) as Fault[]);
const injected = (error: unknown): boolean =>
	error instanceof InjectedFault || (error instanceof Error && error.cause !== undefined && injected(error.cause));
await checkStopped(home);
for (let attempts = 1; ; attempts++) {
	try {
		await migrate(
			home,
			(point) => faults.hit(point),
			(storage) => faults.storage(storage),
		);
		await checkSettled(home);
		console.log(JSON.stringify({ attempts, commits: faults.hits("commit:before") }));
		break;
	} catch (error) {
		if (!injected(error)) throw error;
		await checkStopped(home);
	}
}
