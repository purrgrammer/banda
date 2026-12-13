/**
 * The shell asks for a sign-in's notification from the rows the daemon last sent, whether or not the rest of the shell
 * came yet: rendered on the server, with no browser, its notification hook in its place.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.hoisted(() => {
	const storage = () => {
		const kept = new Map<string, string>();
		return {
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => void kept.set(key, value),
			removeItem: (key: string) => void kept.delete(key),
		};
	};
	Object.assign(globalThis, {
		location: new URL("http://127.0.0.1/#token=t"),
		localStorage: storage(),
		sessionStorage: storage(),
		history: { replaceState() {}, pushState() {} },
		addEventListener() {},
		removeEventListener() {},
		CSS: { escape: (text: string) => text, supports: () => false },
		matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	});
});
const asked = vi.hoisted(() => [] as [rows: unknown, on: boolean, open: () => void][]);
// the app's stores have no server snapshot: their client one stands in
vi.mock("react", async (original) => {
	const react = (await original()) as typeof import("react");
	const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, snapshot, server) =>
		react.useSyncExternalStore(subscribe, snapshot, server ?? snapshot);
	return { ...react, default: { ...react, useSyncExternalStore }, useSyncExternalStore };
});
vi.mock("./first-run.ts", async (original) => ({ ...(await original()), firstRunStep: () => "done" }));
vi.mock("./Bring.tsx", async (original) => ({
	...(await original()),
	useBring: () => [{ view: { chosen: true } }, () => {}],
}));
// the daemon's rows, as the shell last took them: one chat whose provider's sign-in expired
const rows = vi.hoisted(() => [
	{ chat: 7, waits: { provider: "Anthropic", expired: true, outage: { provider: "anthropic", since: 5 } } },
]);
vi.mock("../lib/shell.ts", async (original) => {
	const shell = (await original()) as typeof import("../lib/shell.ts");
	return { ...shell, useShell: () => ({ ...shell.useShell(), rows }) };
});
vi.mock("./notify.ts", async (original) => ({
	...(await original()),
	useSignInNotifications: (rows: unknown, on: boolean, open: () => void) => void asked.push([rows, on, open]),
}));

it("asks for the sign-in notifications from the shell's rows, and one opens Settings", async () => {
	const { Shell } = await import("./Shell.tsx");
	renderToStaticMarkup(createElement(Shell));
	expect(asked).toHaveLength(1);
	const [given, on, open] = asked[0] ?? [];
	// the shell has not loaded here: its rows as they are, never held back, since an outage is said once whenever seen
	expect(given).toBe(rows);
	expect(on).toBe(false);
	open?.();
	expect(location.hash).toBe("#/settings");
});
