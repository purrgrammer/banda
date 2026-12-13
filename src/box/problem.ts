/**
 * Why the band's computer is off, as one of a closed list of codes: set where the failure is born, by the code that
 * throws it, never guessed afterwards from its words. The app turns a code into words and a fix; the message stays the
 * log's.
 */
export const COMPUTER_PROBLEMS = [
	"docker-missing",
	"docker-stopped",
	"docker-denied",
	"docker-old",
	"no-kvm",
	"bundle-missing",
	"bundle-corrupt",
	"restart",
	"no-space",
	"failed",
] as const;
export type ComputerProblem = (typeof COMPUTER_PROBLEMS)[number];

/** A failure that leaves the computer off, with its code. */
export class ComputerError extends Error {
	readonly problem: ComputerProblem;
	constructor(problem: ComputerProblem, message: string, options?: ErrorOptions) {
		super(message, options);
		this.problem = problem;
	}
}

/**
 * The code of what failed: its own, when it names one; `no-space` for a write the disk had no room for, as the system
 * said where the write failed (`ENOSPC`, on the error or on what it wraps, a `failed` one's included); or `failed`.
 */
export function problemOf(error: unknown): ComputerProblem {
	if (error instanceof ComputerError && error.problem !== "failed") return error.problem;
	for (let at: unknown = error; at instanceof Error; at = at.cause)
		if ("code" in at && at.code === "ENOSPC") return "no-space";
	return "failed";
}

/**
 * A computer that is not up, as one sentence: the words the app says it with wherever it speaks of it, and a refusal's
 * when what was asked needed it.
 */
export const COMPUTER_NOT_UP = {
	starting: "The band's computer is starting…",
	building: "Preparing the band's computer…",
	offline: "The band's computer is off",
} as const;
