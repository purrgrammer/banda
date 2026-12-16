/**
 * A read as the app draws it: not read, failed and read are never one another, whatever order the daemon answers in;
 * asked again, what was read stays; what was read for one key is never drawn for another; and a read let go says nothing.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "../../../test/pbt.ts";
import { ask, type Held, NOT_READ, pause, type ReadEvent, readOf, readState } from "./reads.ts";

const key = fc.constantFrom("a", "b");
const event: fc.Arbitrary<ReadEvent<string[]>> = fc.oneof(
	key.map((k) => ({ type: "asked" as const, key: k })),
	// the empty list among them: read and empty is still read
	fc.tuple(key, fc.array(fc.string())).map(([k, v]) => ({ type: "answered" as const, key: k, next: () => [k, ...v] })),
	fc.tuple(key, fc.string()).map(([k, v]) => ({ type: "put" as const, key: k, next: () => [k, v] })),
	key.map((k) => ({ type: "refused" as const, key: k, error: "no answer" })),
);
const events = fc.array(event, { maxLength: 12 });
const after = (all: readonly ReadEvent<string[]>[]) =>
	all.reduce<Held<string[]>>((held, each) => readState(held, each), NOT_READ);

describe("a read's state", () => {
	it("is failed only by a failure, read only by a value of its own key, and reading until one of them", () => {
		fc.assert(
			fc.property(events, key, (all, shown) => {
				const read = readOf(after(all), shown);
				const started = all.map((each) => each.type === "asked" && each.key !== shown).lastIndexOf(true);
				const own = all.slice(started + 1).filter((each) => each.key === shown);
				const since = own.slice(own.findIndex((each) => each.type === "asked"));
				const valued = since.some((each) => each.type === "answered" || each.type === "put");
				const last = since.at(-1)?.type;
				if (own.every((each) => each.type !== "asked")) expect(read).toEqual({ state: "reading" });
				else expect(read.state).toBe(valued ? "read" : last === "refused" ? "failed" : "reading");
				if (read.state === "read") {
					expect(read.value[0]).toBe(shown);
					expect(read.error !== undefined).toBe(last === "refused");
				}
			}),
			{ numRuns: pbtRuns(500) },
		);
	});

	it("keeps what was read while it is asked again and when that fails, and starts over for another key", () => {
		fc.assert(
			fc.property(events, key, (all, shown) => {
				const held = after([...all, { type: "asked", key: shown }, { type: "answered", key: shown, next: () => [] }]);
				expect(held.read).toEqual({ state: "read", value: [], reading: false });
				const asked = readState(held, { type: "asked", key: shown });
				expect(asked.read).toEqual({ state: "read", value: [], reading: true });
				const refused = readState(asked, { type: "refused", key: shown, error: new Error("gone") });
				expect(refused.read).toEqual({ state: "read", value: [], reading: false, error: new Error("gone") });
				expect(readOf(held, undefined)).toBe(held.read);
				expect(readOf(held, "another")).toEqual({ state: "reading" });
				expect(readState(held, { type: "asked", key: "another" }).read).toEqual({ state: "reading" });
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("stays as it is while asked quietly, whatever was shown", () => {
		fc.assert(
			fc.property(events, key, (all, shown) => {
				const held = after(all);
				const [quiet, loud] = [true, false].map((each) => readState(held, { type: "asked", key: shown, quiet: each }));
				expect(quiet).toEqual(held.key === shown ? held : loud);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("leaves a failure up through quiet askings until one answers, and clears it when the owner asks", () => {
		const asked = { type: "asked", key: "a", quiet: true } as const;
		const refused = { type: "refused", key: "a", error: "no answer" } as const;
		const failed = [asked, refused, asked, refused, asked];
		expect(failed.map((_, n) => after(failed.slice(0, n + 1)).read.state)).toEqual([
			"reading",
			"failed",
			"failed",
			"failed",
			"failed",
		]);
		expect(after([...failed, { type: "answered", key: "a", next: () => [] }]).read.state).toBe("read");
		expect(after([...failed, { type: "asked", key: "a" }]).read.state).toBe("reading");
	});
});

describe("asking", () => {
	it("tells how it went, joined to what is shown, and nothing once let go, its wait included", async () => {
		const told: ReadEvent<number>[] = [];
		const tell = (each: ReadEvent<number>) => void told.push(each);
		ask(
			"a",
			async () => 2,
			tell,
			(was, next) => (was ?? 0) + next,
		);
		ask("b", () => Promise.reject(new Error("no answer")), tell);
		let went = false;
		const leave = ask(
			"c",
			async (signal) => {
				await pause(1, signal);
				went = true;
				return 3;
			},
			tell,
		);
		leave();
		ask("d", async () => 4, tell)();
		await pause(20, new AbortController().signal);
		expect(told.map((each) => `${each.key} ${each.type}`)).toEqual([
			"a asked",
			"b asked",
			"c asked",
			"d asked",
			"a answered",
			"b refused",
		]);
		const answered = told.find((each) => each.type === "answered");
		expect(answered?.type === "answered" && answered.next(5)).toBe(7);
		expect(went).toBe(false);
	});
});
