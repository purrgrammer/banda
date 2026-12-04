/** The landing's `download` event: which platform and release a clicked install link stands for (site/downloads.ts). */
import { describe, expect, it } from "vitest";
import { downloadOf } from "../site/downloads.ts";

const asset = (name: string, tag = "v0.2.0") => `https://github.com/purrgrammer/banda/releases/download/${tag}/${name}`;

describe("landing download events", () => {
	it("names the platform from the link's file tag and the release from its address", () => {
		expect(downloadOf(asset("banda-0.2.0-mac-arm64.dmg"), "desktop/mac/arm64/dmg")).toEqual({
			platform: "mac",
			version: "v0.2.0",
		});
		expect(downloadOf(asset("banda-cli-0.2.0-linux-x64.tar.gz"), "cli/linux/x64/tar.gz")).toEqual({
			platform: "linux",
			version: "v0.2.0",
		});
		expect(downloadOf(asset("banda-0.2.0-android-arm64.apk"), "phone/android/arm64/apk")).toEqual({
			platform: "android",
			version: "v0.2.0",
		});
	});

	it("reads the platform off the file name when the link has no tag, as the hero's shortcut has none", () => {
		expect(downloadOf(asset("banda-0.3.0-linux-amd64.deb", "v0.3.0"))).toEqual({
			platform: "linux",
			version: "v0.3.0",
		});
		expect(downloadOf(asset("SHA256SUMS"))).toEqual({ platform: "github", version: "v0.2.0" });
	});

	it("counts the release pages, the web app and Zapstore as installs, and nothing else", () => {
		expect(downloadOf("https://github.com/purrgrammer/banda/releases")).toEqual({ platform: "github" });
		expect(downloadOf("https://github.com/purrgrammer/banda/releases/tag/v0.2.0")).toEqual({ platform: "github" });
		expect(downloadOf("https://app.banda.rocks/")).toEqual({ platform: "web" });
		expect(downloadOf("https://zapstore.dev/apps/app.banda")).toEqual({ platform: "zapstore" });
		expect(downloadOf("https://github.com/purrgrammer/banda")).toBeUndefined();
		expect(downloadOf("https://github.com/purrgrammer/banda/issues")).toBeUndefined();
		expect(downloadOf("https://banda.rocks/#downloads")).toBeUndefined();
	});
});
