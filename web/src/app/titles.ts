/** Titles and times in words: pure, for the tests. A routine's title is the daemon's too. */

export { routineTitle } from "../../../src/core/routine-title.ts";

/** A time near `now` in words: "Today 09:00", "Tomorrow 09:00", "Fri 09:00" within the week, else "12 Nov 09:00". */
export function nearTime(at: number, now: number): string {
	const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	const midnight = (when: number) => new Date(when).setHours(0, 0, 0, 0);
	const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
	if (days === 0) return `Today ${time}`;
	if (days === 1) return `Tomorrow ${time}`;
	if (days === -1) return `Yesterday ${time}`;
	if (days > 1 && days < 7) return `${new Date(at).toLocaleDateString([], { weekday: "short" })} ${time}`;
	return `${new Date(at).toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}
