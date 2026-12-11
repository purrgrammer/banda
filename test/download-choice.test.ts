/**
 * The site's hero offers the download made for the device it reads, from the links the page publishes, and the platform
 * chooser otherwise: never a Windows, Intel Mac or ARM Linux file (none is published), never an x64 file on ARM, and the
 * releases on Linux x64 when no Debian desktop is published. site/public/download-choice.js, run as the page runs it.
 */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pbtRuns } from "./pbt.ts";

type Device = { ua: string; platform: string; maxTouchPoints: number; architecture?: string };
type Choice = { href: string; label: string; system?: string };
const context: {
	bandaDownload?: { chooseDownload: (device: Device, find: (file: string) => string | undefined) => Choice };
} = {};
runInNewContext(readFileSync(new URL("../site/public/download-choice.js", import.meta.url), "utf8"), context);
const choose = context.bandaDownload?.chooseDownload;
if (choose === undefined) throw new Error("download-choice.js defines no chooseDownload");

/** What the page publishes, by file key: today's files, any of which a release may lack. */
const PUBLISHED = ["desktop/mac/arm64/dmg", "desktop/linux/x64/deb", "phone/android/arm64/apk"];
const href = (file: string) => `https://github.com/purrgrammer/banda/releases/download/v1/${file.replaceAll("/", "-")}`;

const DEVICES: readonly (Device & { system: "mac" | "linux" | "android" | "ios" | "other"; arm: boolean })[] = [
	{
		system: "mac",
		arm: true,
		ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)",
		platform: "MacIntel",
		maxTouchPoints: 0,
	},
	{
		system: "ios",
		arm: true,
		ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)",
		platform: "MacIntel",
		maxTouchPoints: 5,
	},
	{ system: "linux", arm: false, ua: "Mozilla/5.0 (X11; Linux x86_64)", platform: "Linux x86_64", maxTouchPoints: 0 },
	{ system: "linux", arm: true, ua: "Mozilla/5.0 (X11; Linux)", platform: "Linux aarch64", maxTouchPoints: 0 },
	{
		system: "android",
		arm: true,
		ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8)",
		platform: "Linux armv8l",
		maxTouchPoints: 5,
	},
	{
		system: "other",
		arm: false,
		ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
		platform: "Win32",
		maxTouchPoints: 0,
	},
	{ system: "ios", arm: true, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", platform: "iPhone", maxTouchPoints: 5 },
];

describe("the hero's download", () => {
	it("is a published file made for the device's system and architecture, the web app on iOS, the chooser, or Linux x64's releases", () => {
		fc.assert(
			fc.property(
				fc.constantFrom(...DEVICES),
				fc.subarray(PUBLISHED),
				fc.option(fc.constantFrom("arm", "x86"), { nil: undefined }),
				(device, published, architecture) => {
					const find = (file: string) => (published.includes(file) ? href(file) : undefined);
					const chosen = choose({ ...device, ...(architecture === undefined ? {} : { architecture }) }, find);
					const arm = device.system === "android" || architecture === undefined ? device.arm : architecture === "arm";
					const wanted =
						device.system === "mac"
							? `desktop/mac/${arm ? "arm64" : "x64"}/dmg`
							: device.system === "linux"
								? `desktop/linux/${arm ? "arm64" : "x64"}/deb`
								: device.system === "android"
									? "phone/android/arm64/apk"
									: undefined;
					if (wanted !== undefined && published.includes(wanted)) {
						expect(chosen.href).toBe(href(wanted));
						// a Mac's file opens the guide to macOS's Open Anyway; nothing else does
						expect(chosen.system).toBe(device.system);
					} else if (device.system === "ios")
						expect(chosen).toEqual({ href: "https://app.banda.rocks/", label: "Open the web app" });
					else if (device.system === "linux" && !arm)
						expect(chosen).toEqual({ href: "https://github.com/purrgrammer/banda/releases", label: "View releases" });
					else expect(chosen).toEqual({ href: "#downloads", label: "Choose your platform" });
				},
			),
			{ numRuns: pbtRuns(300) },
		);
	});

	it("names what it offers in the label", () => {
		const find = (file: string) => href(file);
		expect(choose(DEVICES[0] as Device, find).label).toBe("Download for macOS (Apple silicon)");
		expect(choose(DEVICES[2] as Device, find).label).toBe("Download for Linux (Debian, Ubuntu, x64)");
		expect(choose(DEVICES[4] as Device, find).label).toBe("Download for Android");
	});
});
