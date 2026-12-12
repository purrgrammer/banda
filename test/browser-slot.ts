import { relative } from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import { BROWSERS, hold } from "./slots.ts";
import { hasChrome, openChrome } from "./smoke/chrome.ts";

// `ps` then says which file each test process runs, should one ever stall
process.title = `vitest ${relative(process.cwd(), expect.getState().testPath ?? "")}`;
afterAll(await hold(BROWSERS));

// The machine's first Chrome can take longer to start than one command may (COMMAND_MS), and the file's first test would
// pay for it. So, the slot held and before any test's clock starts, one is started and waited on until it answers, with
// no deadline of its own (the longest a timer runs): this hook's timeout is the bound.
beforeAll(async () => {
	if (!hasChrome()) return;
	const started = Date.now();
	const chrome = await openChrome();
	try {
		await chrome.cdp.send("Target.createTarget", { url: "about:blank" }, undefined, 2 ** 31 - 1);
		// written, not logged: vitest shows nothing a setup file's hook logs
		process.stderr.write(`Chrome's first answer took ${Date.now() - started} ms\n`);
	} finally {
		await chrome.stop();
	}
});
