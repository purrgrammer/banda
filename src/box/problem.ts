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
	"taken",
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

/** The code of what failed: its own, or `failed` for anything that carries none. */
export const problemOf = (error: unknown): ComputerProblem =>
	error instanceof ComputerError ? error.problem : "failed";
