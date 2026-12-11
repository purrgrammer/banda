/**
 * The band's computer in words, wherever the app speaks of it: a title, the owner's fix, and whether "Start it" helps;
 * and what pressing it came to. Each `problem` the daemon sets (`src/box/problem.ts`) has its fix here; the daemon's
 * own message never reaches the owner. Pure: no DOM, so it is unit-tested.
 */
import type { ComputerProblem } from "../../../src/box/problem.ts";
import type { ComputerView } from "../../../src/server/api.ts";
import { Refused } from "./refusals.ts";

export type ComputerWords = {
	/** The whole sentence, where nothing around it names the band's computer (the chat). */
	readonly title: string;
	/** The state alone, under a heading that already names it (Settings). */
	readonly state: "Starting…" | "Preparing…" | "Off" | "Still off";
	readonly detail?: string;
	/** The button's words, where starting it again can help; absent where only the owner's fix can. */
	readonly action?: "Start it";
};

/** Each problem's fix; `start: false` where pressing Start cannot help until the owner fixed it. */
const FIXES = {
	"docker-missing": { detail: "Install Docker.", start: true },
	"docker-stopped": { detail: "Start Docker.", start: true },
	"docker-denied": { detail: "Let your account use Docker, then log out and back in.", start: true },
	"docker-old": { detail: "Update Docker.", start: true },
	"no-kvm": { detail: "Turn on virtualization and give your account KVM access.", start: true },
	"bundle-missing": { detail: "Reinstall banda.", start: false },
	"bundle-corrupt": { detail: "Reinstall banda.", start: false },
	restart: { detail: "Restart banda.", start: false },
	"no-space": { detail: "Free up some disk space.", start: true },
	failed: { detail: "It could not start.", start: true },
} as const satisfies Record<ComputerProblem, { readonly detail: string; readonly start: boolean }>;

/**
 * What to say of a computer that is not up; undefined when it is, which needs no words. `tried`: the owner's own press
 * of Start it came back with it off, which is said as an attempt that failed, not as if nothing happened.
 */
export function computerWords(
	computer: Pick<ComputerView, "state" | "problem">,
	{ tried = false }: { readonly tried?: boolean } = {},
): ComputerWords | undefined {
	switch (computer.state) {
		case "up":
			return undefined;
		case "starting":
			return { title: "The band's computer is starting…", state: "Starting…" };
		case "building":
			return { title: "Preparing the band's computer…", state: "Preparing…", detail: "A few minutes, the first time." };
		case "offline": {
			const fix = FIXES[computer.problem ?? "failed"];
			return {
				...(tried
					? { title: "The band's computer is still off", state: "Still off" }
					: { title: "The band's computer is off", state: "Off" }),
				detail: fix.detail,
				...(fix.start ? { action: "Start it" as const } : {}),
			};
		}
		default: {
			const exhaustive: never = computer.state;
			return exhaustive;
		}
	}
}

/** What a press of Start it came to: the computer as the attempt left it, or why it could not be asked. */
export type StartOutcome = { readonly view: ComputerView } | { readonly refused: string };

/** Press Start it with `start`; never rejects: a refusal is its reason, in the daemon's words for it or ours. */
export async function pressStart(start: () => Promise<ComputerView>): Promise<StartOutcome> {
	try {
		return { view: await start() };
	} catch (error) {
		return { refused: error instanceof Refused ? error.message : "banda did not answer. Try again." };
	}
}

/** The computer as a Start it button and its words show it, given the owner's press: under way, or what it came to. */
export type Pressed = {
	/** The daemon's state, or starting while the owner's press runs. */
	readonly state: ComputerView["state"];
	readonly words: ComputerWords | undefined;
	/** The button's words: "Starting…" while the press runs; absent where pressing cannot help. */
	readonly action: "Start it" | "Starting…" | undefined;
	/** Why the daemon could not be asked, while the button is there to try again. */
	readonly refused: string | undefined;
};

/**
 * What to show of `computer` given the owner's press: `pending` while it runs, `outcome` once it came back. A press
 * that came back with the computer off says it is still off; one refused says why, beside the button.
 */
export function pressed(
	computer: Pick<ComputerView, "state" | "problem">,
	{ pending, outcome }: { readonly pending: boolean; readonly outcome: StartOutcome | undefined },
): Pressed {
	const state = pending ? "starting" : computer.state;
	const tried = outcome !== undefined && "view" in outcome && computer.state === "offline";
	const words = computerWords(
		{ state, ...(computer.problem === undefined ? {} : { problem: computer.problem }) },
		{ tried },
	);
	const action = pending ? "Starting…" : words?.action;
	const refused = outcome !== undefined && "refused" in outcome && action !== undefined ? outcome.refused : undefined;
	return { state, words, action, refused };
}
