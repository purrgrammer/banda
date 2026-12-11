/**
 * Every failure that leaves the band's computer off has a code, set where it is born (`src/box/problem.ts`): a throw
 * on the way up is a `ComputerError` with its code, and what carries none is `failed`. The plain errors the way up
 * already had are `failed`, counted here so that no new one joins them unclassified: a new throw there is a
 * `ComputerError`, with `failed` when no other code fits.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { COMPUTER_PROBLEMS, ComputerError, problemOf } from "../src/box/problem.ts";

/** The files the computer comes up through, and how many plain errors each still makes. */
const PLAIN = {
	"src/box/box.ts": 7,
	"src/box/container.ts": 0,
	"src/box/microvm.ts": 32,
	"src/box/microvm-assets.ts": 0,
	"src/box/docker-import.ts": 3,
	"src/box/guarded-proxy.ts": 2,
	"src/box/egress-config.ts": 1,
};

it("gives no new failure on the way up without a code", () => {
	const counted = Object.fromEntries(
		Object.keys(PLAIN).map((file) => [file, readFileSync(file, "utf8").match(/\bnew Error\(/g)?.length ?? 0]),
	);
	expect(counted, "a new throw on the computer's way up is a ComputerError with its code").toEqual(PLAIN);
});

it("reads the code a failure carries, and calls any other failed", () => {
	for (const problem of COMPUTER_PROBLEMS) expect(problemOf(new ComputerError(problem, "x"))).toBe(problem);
	expect(problemOf(new Error("x"))).toBe("failed");
	expect(problemOf("x")).toBe("failed");
});
