/**
 * A web server starts with the app's dependencies already bundled, from the run's one bundle (test/global-setup.ts):
 * one that bundled them itself would do it for every server of every browser test.
 */
import { expect, it } from "vitest";
import { webServer } from "./helpers.ts";

it("a web server starts with the app's dependencies already bundled", async () => {
	const web = await webServer({ daemon: null });
	try {
		// a server that found its cache stale starts with nothing optimized and bundles in the background
		const optimizer = web.vite.environments.client.depsOptimizer;
		expect(Object.keys(optimizer?.metadata.optimized ?? {})).toContain("react");
	} finally {
		await web.close();
	}
});
