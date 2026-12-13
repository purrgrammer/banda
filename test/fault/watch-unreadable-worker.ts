/**
 * Brings a home with watches as 0.2.0 left them (format 10) to the build's format under a fault schedule, as a
 * daemon's start does: checks what the process before left, then runs until it settles, starting over after a thrown
 * fault. The step commits nothing. Prints how many attempts this process took.
 *
 * argv: home, fault schedule JSON (Fault[])
 */
import { type Fault, Faults, InjectedFault } from "./faults.ts";
import { checkSettled, checkStopped, migrate } from "./watch-unreadable-scenario.ts";

const [home, schedule] = process.argv.slice(2) as [string, string];
const faults = new Faults(JSON.parse(schedule) as Fault[]);
const injected = (error: unknown): boolean =>
	error instanceof InjectedFault || (error instanceof Error && error.cause !== undefined && injected(error.cause));
await checkStopped(home);
for (let attempts = 1; ; attempts++) {
	try {
		await migrate(home, (point) => faults.hit(point));
		await checkSettled(home);
		console.log(JSON.stringify({ attempts }));
		break;
	} catch (error) {
		if (!injected(error)) throw error;
		await checkStopped(home);
	}
}
