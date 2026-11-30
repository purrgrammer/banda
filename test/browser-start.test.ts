/**
 * The browser's user agent (src/box/browser-start.ts, DESIGN.md "The browser"): Chromium's desktop Linux one without
 * "Headless", with a `banda/<version>` token, its Chromium version read from the installed package when the browser starts.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { browserStart, CHROMIUM_MAJOR, userAgent } from "../src/box/browser-start.ts";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
	version: string;
};

describe("the browser's user agent", () => {
	it("is Chromium's desktop Linux one, not headless, naming banda and its version", () => {
		expect(userAgent("156", "0.1.0")).toBe(
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 banda/0.1.0",
		);
		expect(userAgent("157")).toBe(
			`Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 banda/${version}`,
		);
		expect(userAgent("156")).not.toMatch(/Headless/);
	});

	it("refuses a version that could break out of the flag", () => {
		expect(() => userAgent("156", '1" --x')).toThrow(/Invalid banda version/);
	});

	it("is the flag the browser starts with, its Chromium version read when it starts", () => {
		const script = browserStart({ agent: "ana", proxy: "proxy:8080", trust: "/trust.pem" });
		expect(script).toContain(`major=$(${CHROMIUM_MAJOR})`);
		const exec = script.split("\n").at(-1) ?? "";
		expect(exec).toMatch(/^exec chromium /);
		expect(exec).toContain(`--user-agent="${userAgent("$major")}" about:blank`);
	});

	it("reads Chromium's major version from Debian's package", () => {
		const dir = mkdtempSync(join(tmpdir(), "banda-ua-"));
		try {
			const stub = join(dir, "dpkg-query");
			writeFileSync(stub, "#!/bin/sh\nprintf '%s' '156.0.8078.73-1~deb12u1'\n", { mode: 0o755 });
			const major = execFileSync("/bin/sh", ["-c", CHROMIUM_MAJOR], {
				env: { PATH: `${dir}:/usr/bin:/bin` },
				encoding: "utf8",
			});
			expect(major.trim()).toBe("156");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
