/**
 * What the desktop app's window may ask Electron for (desktop/src/allowed.ts): a check from the daemon's own origin,
 * however Electron spells it, and a request from the daemon's main frame only, never from an artifact's frame.
 */
import { describe, expect, it } from "vitest";
import { checkAllowed, requestAllowed } from "../desktop/src/allowed.ts";

const daemon = "http://127.0.0.1:53204";

describe("what the desktop window may ask for", () => {
	it("passes a check from the daemon's origin as Electron names it, with a trailing slash", () => {
		// Electron's `requestingOrigin` ends in a slash; `new URL(url).origin` does not
		expect(checkAllowed("notifications", `${daemon}/`, daemon)).toBe(true);
		expect(checkAllowed("media", `${daemon}/`, daemon)).toBe(true);
		expect(checkAllowed("clipboard-sanitized-write", daemon, daemon)).toBe(true);
	});

	it("fails a check from another origin, an unparsable one, or with no daemon yet", () => {
		for (const other of ["http://127.0.0.1:53205/", "http://localhost:53204/", "https://127.0.0.1:53204/", "null", ""])
			expect(checkAllowed("notifications", other, daemon), other).toBe(false);
		expect(checkAllowed("notifications", `${daemon}/`, undefined)).toBe(false);
	});

	it("fails a check or a request for what is not permitted", () => {
		for (const permission of [
			"geolocation",
			"midi",
			"clipboard-read",
			"openExternal",
			// the service worker's check, from the daemon's own origin
			"background-sync",
			"persistent-storage",
			"pointerLock",
			"",
		]) {
			expect(checkAllowed(permission, `${daemon}/`, daemon), permission).toBe(false);
			expect(requestAllowed(permission, true, `${daemon}/`, daemon), permission).toBe(false);
		}
	});

	it("returns false for an unparsable address, never throws", () => {
		for (const address of ["", "not a url"]) {
			expect(() => checkAllowed("notifications", address, daemon), address).not.toThrow();
			expect(checkAllowed("notifications", address, daemon), address).toBe(false);
			expect(() => requestAllowed("notifications", true, address, daemon), address).not.toThrow();
			expect(requestAllowed("notifications", true, address, daemon), address).toBe(false);
		}
	});

	it("matches no opaque origin, even one named as the daemon's", () => {
		// a `data:` address's origin is "null", as an opaque one's is
		expect(checkAllowed("notifications", "data:text/html,probe", "null")).toBe(false);
		expect(requestAllowed("notifications", true, "data:text/html,probe", "null")).toBe(false);
	});

	it("grants a request from the daemon's main frame", () => {
		expect(requestAllowed("notifications", true, `${daemon}/#/settings`, daemon)).toBe(true);
		expect(requestAllowed("media", true, `${daemon}/`, daemon)).toBe(true);
	});

	it("denies a request from an artifact's frame, though it is at the daemon's address", () => {
		expect(requestAllowed("notifications", false, `${daemon}/page/a1/1`, daemon)).toBe(false);
		expect(requestAllowed("media", false, `${daemon}/page/a1/1`, daemon)).toBe(false);
	});

	it("denies a request from another origin, an unparsable one, or with no daemon yet", () => {
		for (const other of ["http://127.0.0.1:53205/", "null", "not a url"])
			expect(requestAllowed("notifications", true, other, daemon), other).toBe(false);
		expect(requestAllowed("notifications", true, `${daemon}/`, undefined)).toBe(false);
	});
});
