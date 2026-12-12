/**
 * The listing the owner's Check now asks for on a watch its connection cannot read (`capabilities.relist`): one in
 * flight for each connection, whatever the number of presses, and one that fails says the connection's problem in its
 * own words, never that the kind cannot be read.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, expect, it } from "vitest";
import { Connected } from "../src/core/connections.ts";
import { context } from "../src/core/store.ts";
import { openConnected, signInAsOwner } from "./fixtures/connected.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { tempHome, until } from "./helpers.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});

/** GitHub, faked, added and signed in; `listings` counts each time its tools are listed from here on. */
async function setUp() {
	const fake = await startGithubObjects();
	cleanup.push(() => fake.close());
	const home = await tempHome();
	const shipped = join(home, "shipped");
	await mkdir(shipped, { recursive: true });
	await writeFile(join(shipped, "github.json"), githubObjectDefinition(fake.url));
	const s = await openConnected({ home, respond: () => fauxAssistantMessage("done"), shipped, retryDelays: [60_000] });
	cleanup.push(() => s.close());
	await s.capabilities.addShipped("github");
	expect(await signInAsOwner(s.capabilities, "github")).toMatchObject({ ok: true });
	return { fake, capabilities: s.capabilities, harness: s.harness };
}

// kills: a listing for every press (no merging of the ones in flight)
it("lists a connection once for every press made while one listing is in flight", async () => {
	const { fake, capabilities } = await setUp();
	let listings = 0;
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	fake.onList = async () => {
		listings++;
		await held;
	};
	const presses = Array.from({ length: 4 }, () => capabilities.relist("github"));
	await until(() => listings > 0);
	release();
	await Promise.all(presses);
	expect(listings).toBe(1);
	// one after it finished is a listing of its own
	await capabilities.relist("github");
	expect(listings).toBe(2);
}, 60_000);

// kills: a failed listing swallowed, which leaves the watch saying it cannot read its kind
it("throws the connection's problem when the listing fails, to each press that waited for it", async () => {
	const { fake, capabilities } = await setUp();
	fake.onList = async () => {
		throw new Error("down");
	};
	const said = await Promise.all(
		Array.from({ length: 2 }, () =>
			capabilities.relist("github").then(
				() => "listed",
				(error: Error & { status?: number }) => `${error.status} ${error.message}`,
			),
		),
	);
	for (const words of said) {
		expect(words).toMatch(/^502 GitHub didn't list its tools\./);
		expect(words).not.toContain("can't read");
	}
}, 60_000);

// kills: a listing of no tools kept, which would stand in for what the server offers until something listed it again
it("takes a listing of no tools as one that failed: the tools listed before stay", async () => {
	const { fake, capabilities, harness } = await setUp();
	const listed = async () => Object.keys((await harness.snapshot(Connected, context))?.connections.github?.tools ?? {});
	const before = await listed();
	expect(before.length).toBeGreaterThan(0);
	fake.tools = [];
	await expect(capabilities.relist("github")).rejects.toMatchObject({
		status: 502,
		message: "GitHub didn't list its tools: it listed none",
	});
	expect(await listed()).toEqual(before);
}, 60_000);
