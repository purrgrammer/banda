/**
 * Reading a code off a picture: the browser's detector where it has one, and the page's own decoder for every picture
 * the detector reads nothing of or cannot read, so a code is read whatever the detector does.
 */
import { describe, expect, it } from "vitest";
import { type Detector, type ReadCode, readWith } from "./qr-reader.ts";

const VIDEO = {} as HTMLVideoElement;

/** A detector, and the page's own decoder: one that reads a code in every picture, or one that reads nothing. */
function rig(detector: Detector | undefined, decoder: "reads" | "reads nothing" = "reads") {
	let loaded = 0;
	let asked = 0;
	const own = async (): Promise<ReadCode> => {
		loaded++;
		return async () => {
			asked++;
			return decoder === "reads" ? "banda://pair?ticket=t&invite=i" : undefined;
		};
	};
	return { read: readWith(detector, own), loaded: () => loaded, asked: () => asked };
}

describe("reading a code off the picture", () => {
	it("takes what the browser's detector reads, and never loads the page's own decoder", async () => {
		const { read, loaded } = rig({ detect: async () => [{ rawValue: "banda://pair?ticket=a&invite=b" }] });
		expect(await read(VIDEO)).toBe("banda://pair?ticket=a&invite=b");
		expect(await read(VIDEO)).toBe("banda://pair?ticket=a&invite=b");
		expect(loaded()).toBe(0);
	});

	it("reads with the page's own decoder every picture the detector reads nothing of", async () => {
		// Android's WebView names Google's detector; without the service's download it answers nothing, and never throws
		const { read, loaded, asked } = rig({ detect: async () => [] });
		expect(await read(VIDEO)).toBe("banda://pair?ticket=t&invite=i");
		expect(loaded()).toBe(1);
		expect(asked()).toBe(1);
	});

	it("loads the page's own decoder once, and asks a detector that reads nothing again each time", async () => {
		let detected = 0;
		const { read, loaded, asked } = rig(
			{
				detect: async () => {
					detected++;
					return detected < 3 ? [] : [{ rawValue: "banda://pair?ticket=late&invite=b" }];
				},
			},
			"reads nothing",
		);
		expect(await read(VIDEO)).toBeUndefined();
		expect(await read(VIDEO)).toBeUndefined();
		expect(await read(VIDEO)).toBe("banda://pair?ticket=late&invite=b");
		expect(loaded()).toBe(1);
		expect(asked()).toBe(2);
	});

	it("stops asking a detector that throws, and reads with the page's own decoder from then on", async () => {
		let detected = 0;
		const { read, asked } = rig({
			detect: async () => {
				detected++;
				throw new DOMException("Barcode detection service unavailable.", "NotSupportedError");
			},
		});
		expect(await read(VIDEO)).toBe("banda://pair?ticket=t&invite=i");
		expect(await read(VIDEO)).toBe("banda://pair?ticket=t&invite=i");
		expect(detected).toBe(1);
		expect(asked()).toBe(2);
	});

	it("reads with the page's own decoder alone where the browser has no detector", async () => {
		const { read, loaded } = rig(undefined);
		expect(await read(VIDEO)).toBe("banda://pair?ticket=t&invite=i");
		expect(loaded()).toBe(1);
	});
});
