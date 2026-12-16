import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { hasChrome, withPage } from "./smoke/chrome.ts";

// A blank page has three causes `innerText` cannot tell apart; a timed-out `until` names what tells them apart.
it.skipIf(!hasChrome())("a timed-out until names its unfinished requests, #root and a screenshot", async () => {
	const held: ServerResponse[] = [];
	const server = createServer((request, response) => {
		if (request.url === "/")
			response
				.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" })
				.end(
					`<body><div id="root"></div><script src="/missing.js?token=abc"></script><script>fetch("/held?token=abc")</script></body>`,
				);
		else if (request.url?.startsWith("/held")) held.push(response);
		else response.writeHead(404).end();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	let screenshot: string | undefined;
	try {
		const address = server.address();
		if (address === null || typeof address === "string") throw new Error("HTTP fixture did not bind a port");
		const origin = `http://127.0.0.1:${address.port}`;
		await withPage(origin, { width: 1280, height: 800 }, async (page) => {
			await expect(page.until("document.getElementById('root')")).resolves.toBeUndefined();
			const error = await page.until("false", 1_000).then(
				() => undefined,
				(reason: unknown) => (reason instanceof Error ? reason.message : String(reason)),
			);
			if (error === undefined) throw new Error("until resolved on a condition that never holds");
			expect(error).toContain(`GET ${origin}/held pending`);
			expect(error).toContain(`GET ${origin}/missing.js 404 net::ERR_ABORTED`);
			expect(error).toContain("#root children: 0; vite error overlay: false");
			expect(error).not.toContain("token");
			screenshot = /\nscreenshot: (.+)$/.exec(error)?.[1];
			expect(screenshot?.startsWith(tmpdir())).toBe(true);
			expect(existsSync(screenshot ?? "")).toBe(true);
		});
	} finally {
		if (screenshot !== undefined) await rm(screenshot, { force: true });
		server.closeAllConnections();
		await new Promise<void>((resolve, reject) =>
			server.close((error) => (error === undefined ? resolve() : reject(error))),
		);
	}
});
