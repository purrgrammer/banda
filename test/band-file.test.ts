/**
 * The band's own file, `band.json` at the workspace root: typed by its schema, its pins written in the owner's order,
 * never through a link nor over a file that does not fit; and its pins through the API, the file's strings below API 2
 * and typed from it.
 */
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { type Box, openBox } from "../src/box/box.ts";
import { AGENT_NAME } from "../src/core/agents.ts";
import { BAND_FILE, bandFile, DEFAULT_PINS, isPin, MAX_PINS, pinned, readBandFile } from "../src/core/band.ts";
import type { Workspace } from "../src/server/agents.ts";
import { BadRequest } from "../src/server/http.ts";
import type { Deps } from "../src/server/routes/area.ts";
import { band, bandView, centre, pin } from "../src/server/routes/band.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome } from "./helpers.ts";
import { pbtRuns } from "./pbt.ts";

const boxes: Box[] = [];
afterAll(async () => {
	for (const box of boxes) await box.close();
});

async function workspace(): Promise<Workspace> {
	const box = openBox(hostBox(await tempHome()), () => {});
	boxes.push(box);
	return { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
}

const pinArb = fc.oneof(
	fc.stringMatching(/^[a-z][a-z0-9]{0,8}(?:-[a-z0-9]{1,4})?$/),
	fc.integer({ min: 1, max: 99_999 }).map((room) => `group:${room}`),
);

describe("band.json", () => {
	it("pins Sancho with no file, nothing with an empty list", () => {
		expect(readBandFile(undefined)).toEqual({ pinned: DEFAULT_PINS });
		expect(readBandFile(bandFile({ pinned: [] }))).toEqual({ pinned: [] });
	});

	it("reads only what fits its schema, so nothing else is ever written over", () => {
		for (const text of [
			"pinned: [sancho]",
			"{}",
			'{"pinned": "sancho"}',
			'{"pinned": ["Sancho"]}',
			'{"pinned": ["mara", "mara"]}',
			'{"pinned": [], "more": true}',
			'{"pinned": [], "centred": "yes"}',
			JSON.stringify({ pinned: Array.from({ length: MAX_PINS + 1 }, (_, i) => `group:${i + 1}`) }),
		])
			expect(readBandFile(text)).toHaveProperty("unreadable");
		expect(readBandFile('{ "pinned": ["mara", "group:3"] }')).toEqual({ pinned: ["mara", "group:3"] });
	});

	it("reads back any band it writes: pins in order, centred only when on", () => {
		fc.assert(
			fc.property(fc.uniqueArray(pinArb, { maxLength: MAX_PINS }), fc.boolean(), (pins, centred) => {
				expect(readBandFile(bandFile({ pinned: pins, centred }))).toEqual({
					pinned: pins,
					...(centred ? { centred } : {}),
				});
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("pins to the end of the row and unpins, never twice", () => {
		fc.assert(
			fc.property(fc.uniqueArray(pinArb, { maxLength: 10 }), pinArb, fc.boolean(), (pins, one, on) => {
				const next = pinned(pins, one, on);
				expect(next.filter((each) => each === one)).toHaveLength(on ? 1 : 0);
				if (on) expect(next.at(-1)).toBe(one);
				expect(next.filter((each) => each !== one)).toEqual(pins.filter((each) => each !== one));
			}),
			{ numRuns: pbtRuns(100) },
		);
	});

	it("takes agents' ids, as an agent file names them, and groups' rooms as pins, nothing else", () => {
		fc.assert(
			fc.property(fc.string({ maxLength: 12 }), (text) => {
				expect(isPin(text)).toBe(AGENT_NAME.test(text) || /^group:[1-9][0-9]{0,9}$/.test(text));
			}),
			{ numRuns: pbtRuns(200) },
		);
		expect(["sancho", "mara-2", "group:3"].every(isPin)).toBe(true);
		expect(["", "Sancho", "group:0", "group:x", "../x", "a b"].some(isPin)).toBe(false);
	});
});

describe("pinning in the box", () => {
	it("writes band.json at the workspace root and reads it back", async () => {
		const at = await workspace();
		expect(await bandView(at)).toEqual({ pinned: ["sancho"], centred: false });
		expect(await pin(at, "mara", true)).toEqual({ pinned: ["sancho", "mara"], centred: false });
		expect(await centre(at, true)).toEqual({ pinned: ["sancho", "mara"], centred: true });
		expect(await pin(at, "group:4", true)).toEqual({ pinned: ["sancho", "mara", "group:4"], centred: true });
		expect(await pin(at, "sancho", false)).toEqual({ pinned: ["mara", "group:4"], centred: true });
		expect(JSON.parse(readFileSync(join(at.root, BAND_FILE), "utf8"))).toEqual({
			pinned: ["mara", "group:4"],
			centred: true,
		});
		expect(await centre(at, false)).toEqual({ pinned: ["mara", "group:4"], centred: false });
		expect(JSON.parse(readFileSync(join(at.root, BAND_FILE), "utf8"))).toEqual({ pinned: ["mara", "group:4"] });
	});

	it("never writes over a file that does not fit, and shows Sancho's pins while it is there", async () => {
		const at = await workspace();
		mkdirSync(at.root, { recursive: true });
		writeFileSync(join(at.root, BAND_FILE), "pinned:\n  - mara\n");
		expect(await bandView(at)).toEqual({ pinned: ["sancho"], centred: false, unavailable: true });
		await expect(pin(at, "octo", true)).rejects.toBeInstanceOf(BadRequest);
		await expect(centre(at, true)).rejects.toBeInstanceOf(BadRequest);
		expect(readFileSync(join(at.root, BAND_FILE), "utf8")).toBe("pinned:\n  - mara\n");
	});

	it("never writes through a link", async () => {
		const at = await workspace();
		mkdirSync(at.root, { recursive: true });
		const outside = join(at.root, "..", "outside.json");
		writeFileSync(outside, bandFile({ pinned: ["mara"] }));
		symlinkSync(outside, join(at.root, BAND_FILE));
		expect(await bandView(at)).toEqual({ pinned: ["sancho"], centred: false, unavailable: true });
		await expect(pin(at, "octo", true)).rejects.toBeInstanceOf(BadRequest);
		expect(readFileSync(outside, "utf8")).toBe(bandFile({ pinned: ["mara"] }));
	});
});

describe("pins through the API", () => {
	async function area() {
		const at = await workspace();
		const started = band.start?.({ workspace: at, changed() {} } as unknown as Deps);
		if (started?.route === undefined || started.shell === undefined) throw new Error("the band's area is missing");
		const { route, shell } = started;
		const ask = async (api: number, method: string, path: string, body: Record<string, unknown> = {}) =>
			(
				(await route({
					method,
					path,
					url: new URL(`http://localhost/api${path}`),
					api,
					json: async () => body,
					signal: AbortSignal.abort(),
				})) as { body: unknown } | undefined
			)?.body;
		const event = async (api: number) => ((await shell(api))[0] as { band: unknown }).band;
		return { at, ask, event };
	}

	it("takes and gives each pin as its string below API 2, as a released app sends and reads it", async () => {
		const { at, ask, event } = await area();
		for (const api of [0, 1]) {
			expect(await ask(api, "GET", "/band")).toEqual({ pinned: ["sancho"], centred: false });
			expect(await event(api)).toEqual({ pinned: ["sancho"], centred: false });
		}
		expect(await ask(0, "POST", "/band/pin", { pin: "mara", on: true })).toEqual({
			pinned: ["sancho", "mara"],
			centred: false,
		});
		expect(await ask(1, "POST", "/band/pin", { pin: "group:4", on: true })).toEqual({
			pinned: ["sancho", "mara", "group:4"],
			centred: false,
		});
		expect(await ask(0, "POST", "/band", { centred: true })).toEqual({
			pinned: ["sancho", "mara", "group:4"],
			centred: true,
		});
		expect(await event(1)).toEqual({ pinned: ["sancho", "mara", "group:4"], centred: true });
		for (const refused of [{ agent: "mara" }, "group:0", "Mara", 4])
			await expect(ask(1, "POST", "/band/pin", { pin: refused, on: true })).rejects.toThrow(
				"pin is an agent's id or group:<room>",
			);
		expect(JSON.parse(readFileSync(join(at.root, BAND_FILE), "utf8"))).toEqual({
			pinned: ["sancho", "mara", "group:4"],
			centred: true,
		});
	});

	it("takes and gives each pin typed from API 2, and band.json keeps its strings", async () => {
		const { at, ask, event } = await area();
		expect(await ask(2, "GET", "/band")).toEqual({ pinned: [{ agent: "sancho" }], centred: false });
		expect(await ask(2, "POST", "/band/pin", { pin: { agent: "mara" }, on: true })).toEqual({
			pinned: [{ agent: "sancho" }, { agent: "mara" }],
			centred: false,
		});
		const pinned = [{ agent: "sancho" }, { agent: "mara" }, { room: 4 }];
		expect(await ask(2, "POST", "/band/pin", { pin: { room: 4 }, on: true })).toEqual({ pinned, centred: false });
		expect(await ask(2, "POST", "/band", { centred: true })).toEqual({ pinned, centred: true });
		expect(await event(2)).toEqual({ pinned, centred: true });
		expect(JSON.parse(readFileSync(join(at.root, BAND_FILE), "utf8"))).toEqual({
			pinned: ["sancho", "mara", "group:4"],
			centred: true,
		});
		// each pin as it was given back unpins it: what the app reads is what it sends
		for (const each of pinned) await ask(2, "POST", "/band/pin", { pin: each, on: false });
		expect(await ask(2, "GET", "/band")).toEqual({ pinned: [], centred: true });
		for (const refused of [
			"mara",
			"group:4",
			{ agent: "group:4" },
			{ agent: "Mara" },
			{ room: 0 },
			{ room: 1.5 },
			{ room: "4" },
			{ agent: "mara", room: 4 },
			[{ agent: "mara" }],
		])
			await expect(ask(2, "POST", "/band/pin", { pin: refused, on: true }), JSON.stringify(refused)).rejects.toThrow(
				"pin is { agent: <its id> } or { room: <its room> }",
			);
		expect(JSON.parse(readFileSync(join(at.root, BAND_FILE), "utf8"))).toEqual({ pinned: [], centred: true });
	});
});
