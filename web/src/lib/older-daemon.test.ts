/**
 * Against banda on the computer older than this app, the app says it needs updating (a daemon that says no API is
 * older too), and reads its band, whose pins such a daemon sends as names, without throwing.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BandView } from "../../../src/server/api/band.ts";
import { API } from "../../../src/server/api.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { isOlderApi, typedPins } from "./older-daemon.ts";

describe("an older daemon", () => {
	it("is one that speaks below this app's API, or says none", () => {
		fc.assert(
			fc.property(fc.option(fc.integer({ min: 0, max: API + 3 }), { nil: undefined }), (api) => {
				expect(isOlderApi(api)).toBe(api === undefined || api < API);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("has its band read whatever its pins are: only typed pins kept, in order, and the same band when all are", () => {
		const pin = fc.oneof(
			fc.record({ agent: fc.constantFrom("sancho", "mara") }),
			fc.record({ room: fc.nat(9) }),
			fc.constantFrom("sancho", "g:3", null, 7),
		);
		fc.assert(
			fc.property(fc.array(pin, { maxLength: 6 }), (pinned) => {
				const band = { pinned } as unknown as BandView;
				const read = typedPins(band);
				expect(read.pinned).toEqual(pinned.filter((each) => typeof each === "object" && each !== null));
				if (read.pinned.length === pinned.length) expect(read).toBe(band);
			}),
			{ numRuns: pbtRuns(100) },
		);
	});
});
