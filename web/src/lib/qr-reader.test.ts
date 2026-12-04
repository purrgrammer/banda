/**
 * Reading a code off a picture: the browser's detector where it has one, and the page's own decoder once the detector
 * has read nothing for a while or cannot read, so a code is read whatever the detector does.
 */
import { describe, expect, it } from "vitest";
import { type Detector, type ReadCode, readWith } from "./qr-reader.ts";

const VIDEO = {} as HTMLVideoElement;
const CODE = "banda://pair?ticket=t&invite=i";
const NOTHING: Detector = { detect: async () => [] };

/**
 * A detector, and the page's own decoder: one that reads a code in every picture, or one that reads nothing. The
 * clock stands still unless a test moves it; `fails` loads of the decoder are refused first.
 */
function rig(detector: Detector | undefined, decoder: "reads" | "reads nothing" = "reads", fails = 0) {
	let loads = 0;
	let asked = 0;
	const clock = { at: 0 };
	const own = async (): Promise<ReadCode> => {
		loads++;
		if (loads <= fails) throw new Error("the decoder's file did not load");
		return async () => {
			asked++;
			return decoder === "reads" ? CODE : undefined;
		};
	};
	return { read: readWith(detector, own, () => clock.at), loads: () => loads, asked: () => asked, clock };
}

describe("reading a code off the picture", () => {
	it("takes what the browser's detector reads, and never loads the page's own decoder", async () => {
		const { read, loads } = rig({ detect: async () => [{ rawValue: "banda://pair?ticket=a&invite=b" }] });
		expect(await read(VIDEO)).toBe("banda://pair?ticket=a&invite=b");
		expect(await read(VIDEO)).toBe("banda://pair?ticket=a&invite=b");
		expect(loads()).toBe(0);
	});

	it("reads with the page's own decoder once the detector has read nothing four times in a row", async () => {
		// Android's WebView names Google's detector; without the service's download it answers nothing, and never throws
		const { read, loads, asked } = rig(NOTHING);
		for (let picture = 0; picture < 3; picture++) expect(await read(VIDEO)).toBeUndefined();
		expect(loads()).toBe(0);
		expect(await read(VIDEO)).toBe(CODE);
		expect(loads()).toBe(1);
		expect(asked()).toBe(1);
	});

	it("reads with the page's own decoder once the detector has read nothing for 600 ms, however few pictures", async () => {
		const { read, asked, clock } = rig(NOTHING);
		expect(await read(VIDEO)).toBeUndefined();
		clock.at = 599;
		expect(await read(VIDEO)).toBeUndefined();
		expect(asked()).toBe(0);
		clock.at = 600;
		expect(await read(VIDEO)).toBe(CODE);
	});

	it("asks the page's own decoder for one picture in four while a working detector sees no code", async () => {
		let detected = 0;
		const { read, loads, asked } = rig(
			{
				detect: async () => {
					detected++;
					return detected < 10 ? [] : [{ rawValue: "banda://pair?ticket=late&invite=b" }];
				},
			},
			"reads nothing",
		);
		for (let picture = 0; picture < 9; picture++) expect(await read(VIDEO)).toBeUndefined();
		// the detector was asked of every picture; the decoder of the fourth and the eighth, loaded once
		expect(detected).toBe(9);
		expect(asked()).toBe(2);
		expect(loads()).toBe(1);
		expect(await read(VIDEO)).toBe("banda://pair?ticket=late&invite=b");
		expect(asked()).toBe(2);
	});

	it("reads every picture with the page's own decoder once it read a code the detector did not", async () => {
		const { read, asked } = rig(NOTHING);
		for (let picture = 0; picture < 3; picture++) await read(VIDEO);
		expect(await read(VIDEO)).toBe(CODE);
		expect(await read(VIDEO)).toBe(CODE);
		expect(await read(VIDEO)).toBe(CODE);
		expect(asked()).toBe(3);
	});

	it("stops asking a detector that throws, and reads with the page's own decoder from then on", async () => {
		let detected = 0;
		const { read, asked } = rig({
			detect: async () => {
				detected++;
				throw new DOMException("Barcode detection service unavailable.", "NotSupportedError");
			},
		});
		expect(await read(VIDEO)).toBe(CODE);
		expect(await read(VIDEO)).toBe(CODE);
		expect(detected).toBe(1);
		expect(asked()).toBe(2);
	});

	it("reads with the page's own decoder alone where the browser has no detector", async () => {
		const { read, loads } = rig(undefined);
		expect(await read(VIDEO)).toBe(CODE);
		expect(loads()).toBe(1);
	});

	it("asks for the page's own decoder again on the next picture when loading it failed", async () => {
		const { read, loads } = rig(undefined, "reads", 1);
		await expect(read(VIDEO)).rejects.toThrow("did not load");
		expect(await read(VIDEO)).toBe(CODE);
		expect(await read(VIDEO)).toBe(CODE);
		expect(loads()).toBe(2);

		// behind a detector that reads nothing too: the picture after the failed load asks again, not four later
		const behind = rig(NOTHING, "reads", 1);
		for (let picture = 0; picture < 3; picture++) expect(await behind.read(VIDEO)).toBeUndefined();
		await expect(behind.read(VIDEO)).rejects.toThrow("did not load");
		expect(await behind.read(VIDEO)).toBe(CODE);
		expect(behind.loads()).toBe(2);
	});
});
