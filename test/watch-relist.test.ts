/**
 * The listing the owner's Check now asks for on a watch its connection cannot read (`capabilities.relist`): one in
 * flight for each connection, whatever the number of presses, and one that fails says the connection's problem in its
 * own words, never that the kind cannot be read.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, expect, it } from "vitest";
import { acceptedConnection, Connected } from "../src/core/connections.ts";
import { kindReadable } from "../src/core/object-access.ts";
import { context } from "../src/core/store.ts";
import { openConnected, signInAsOwner } from "./fixtures/connected.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { tempHome, until } from "./helpers.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});

/** GitHub, faked, added and signed in; `listings` counts each time its tools are listed from here on. */
async function setUp(retryDelays: readonly number[] = [60_000]) {
	const fake = await startGithubObjects();
	cleanup.push(() => fake.close());
	const home = await tempHome();
	const shipped = join(home, "shipped");
	await mkdir(shipped, { recursive: true });
	await writeFile(join(shipped, "github.json"), githubObjectDefinition(fake.url));
	const s = await openConnected({ home, respond: () => fauxAssistantMessage("done"), shipped, retryDelays });
	let open = true;
	cleanup.push(() => (open ? s.close() : Promise.resolve()));
	await s.capabilities.addShipped("github");
	expect(await signInAsOwner(s.capabilities, "github")).toMatchObject({ ok: true });
	/** The daemon stops and starts again on the same home. */
	const restart = async () => {
		open = false;
		await s.close();
		const again = await openConnected({ home, respond: () => fauxAssistantMessage("done"), shipped, retryDelays });
		cleanup.push(() => again.close());
		return again;
	};
	return { fake, capabilities: s.capabilities, harness: s.harness, restart };
}

/** Whether GitHub, as `harness` holds its listing now, can read a pull request: what Follow and Allow judge by. */
async function readsPulls(harness: Awaited<ReturnType<typeof setUp>>["harness"]) {
	return harness.commit(async (tx) => {
		const connection = await acceptedConnection(tx, "github");
		const kind = connection?.objects?.pull_request;
		if (connection === undefined || kind === undefined) throw new Error("no pull requests");
		return kindReadable(connection, (await tx.doc(Connected)).connections.github, kind);
	}, context);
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

// kills: a listing of no tools taken as one that failed here: what a connection does with it is as on main
it("keeps a listing that comes back with no tools, in place of the one before, with no problem", async () => {
	const { fake, capabilities, harness } = await setUp();
	const listed = async () => Object.keys((await harness.snapshot(Connected, context))?.connections.github?.tools ?? {});
	expect((await listed()).length).toBeGreaterThan(0);
	fake.tools = [];
	await capabilities.relist("github");
	expect(await listed()).toEqual([]);
	const shown = (await capabilities.view()).connections.find((each) => each.name === "github");
	expect(shown?.state).toBe("connected");
	expect(shown?.problem).toBeUndefined();
}, 60_000);

// kills: a listing of no tools not due, which nothing asks again for: GitHub listing again went unseen until the
// owner pressed something
it("asks a server that listed no tools again on its own, until it lists them", async () => {
	const { fake, capabilities, harness } = await setUp([20]);
	const all = fake.tools;
	let listings = 0;
	fake.onList = async () => {
		listings++;
	};
	fake.tools = [];
	await capabilities.relist("github");
	expect(await readsPulls(harness)).toBeUndefined();
	await until(() => listings >= 3);
	fake.tools = all;
	await until(async () => (await readsPulls(harness)) === true);
	const listing = (await harness.snapshot(Connected, context))?.connections.github;
	expect(listing?.due).toBeUndefined();
	// listed, it is asked nothing more
	const after = listings;
	await new Promise((resolve) => setTimeout(resolve, 200));
	expect(listings).toBe(after);
}, 60_000);

// kills: the start sweep skipping a listing of no tools kept at the version in effect
it("asks a server that listed no tools again at start", async () => {
	const { fake, capabilities, harness, restart } = await setUp();
	const all = fake.tools;
	fake.tools = [];
	await capabilities.relist("github");
	expect(await readsPulls(harness)).toBeUndefined();
	fake.tools = all;
	const again = await restart();
	expect(await readsPulls(again.harness)).toBe(true);
}, 60_000);
