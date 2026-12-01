/**
 * A source link in a message (DESIGN.md "Search"): the daemon's link by ids (`chat:<chat>/<entry>`,
 * `group:<room>/<entry>`) opens the app's own place for it, and a link written before ids, by the app's route, still
 * opens where it did. Each shows its kind's icon and its label.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

let server: WebServer;
let url: string;
beforeAll(async () => {
	if (!hasChrome()) return;
	server = await webServer();
	url = `${server.origin}/#/specimen?section=source-links&scheme=light&only=1`;
});
afterAll(async () => {
	await server?.close();
});

const links = `[...document.querySelectorAll('#source-links a[data-source-kind]')]`;
const shown = `${links}.map((a) => ({ href: a.getAttribute('href'), kind: a.dataset.sourceKind, text: a.textContent }))`;

it.skipIf(!hasChrome())("opens the daemon's links at the app's places, and the links written before them", async () => {
	await withPage(url, { width: 1440, height: 900 }, async (page) => {
		await page.until(`${links}.length === 7 && ${links}.every((a) => !a.textContent.endsWith(': Message'))`);
		expect(await page.run(shown)).toEqual([
			{ href: "#/a/mara?at=42", kind: "message", text: "Message: Our decision" },
			{ href: "#/g/7?at=12", kind: "group", text: "Group: Group discussion" },
			{ href: "#/a/mara?at=42", kind: "message", text: "Message: Take the 09:15 train" },
			{ href: "#/g/7?at=12", kind: "group", text: "Group: Morning train confirmed" },
			{ href: "#/a/mara?at=42", kind: "message", text: "Message: Our decision" },
			{ href: "#/g/7?at=12", kind: "group", text: "Group: Morning train confirmed" },
			{ href: "#/artifact/abcdef0123456789", kind: "artifact", text: "Artifact: Lisbon itinerary" },
		]);
	});
});
