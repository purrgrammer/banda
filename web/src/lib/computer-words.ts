/**
 * The band's computer in words, wherever the app speaks of it: a title, the owner's fix, and whether "Start it" helps.
 * Each `problem` the daemon sets (`src/box/problem.ts`) has its fix here; the daemon's own message never reaches the
 * owner. Pure: no DOM, so it is unit-tested.
 */
import type { ComputerProblem } from "../../../src/box/problem.ts";
import type { ComputerView } from "../../../src/server/api.ts";

export type ComputerWords = {
	readonly title: string;
	readonly detail?: string;
	/** The button's words, where starting it again can help; absent where only the owner's fix can. */
	readonly action?: "Start it";
};

const OFF = "The band's computer is off";

/** Each problem's fix; `start: false` where pressing Start cannot help until the owner fixed it. */
const FIXES = {
	"docker-missing": { detail: "Install Docker Desktop.", start: true },
	"docker-stopped": { detail: "Start Docker Desktop.", start: true },
	"docker-denied": { detail: "Let your account use Docker, then sign in again.", start: true },
	"docker-old": { detail: "Update Docker Desktop.", start: true },
	"no-kvm": { detail: "Turn on virtualization and give your account KVM access.", start: true },
	taken: { detail: "Another banda is using it. Close it.", start: true },
	"bundle-missing": { detail: "Reinstall banda.", start: false },
	"bundle-corrupt": { detail: "Reinstall banda.", start: false },
	failed: { detail: "It could not start.", start: true },
} as const satisfies Record<ComputerProblem, { readonly detail: string; readonly start: boolean }>;

/** What to say of a computer that is not up; undefined when it is, which needs no words. */
export function computerWords(computer: Pick<ComputerView, "state" | "problem">): ComputerWords | undefined {
	switch (computer.state) {
		case "up":
			return undefined;
		case "starting":
			return { title: "The band's computer is starting…" };
		case "building":
			return { title: "Preparing the band's computer…", detail: "A few minutes, the first time." };
		case "offline": {
			const fix = FIXES[computer.problem ?? "failed"];
			return { title: OFF, detail: fix.detail, ...(fix.start ? { action: "Start it" as const } : {}) };
		}
		default: {
			const exhaustive: never = computer.state;
			return exhaustive;
		}
	}
}
