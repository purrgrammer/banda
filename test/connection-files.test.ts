/**
 * A connection's change that sends a file (X's `media_upload`, base64 in an argument): the model names a file the chat
 * holds by its sha256, never its bytes; the draft shows that file; and only the approved call carries its bytes, read
 * from the blob store and checked against its hash. A file the chat does not hold, or a definition that makes such a
 * tool a read, is refused.
 */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { hold } from "../src/core/blobs.ts";
import { readDefinition } from "../src/core/definitions.ts";
import { openWaits } from "../src/core/status.ts";
import { context } from "../src/core/store.ts";
import { answer } from "../src/core/wait.ts";
import { connectionDefinition, define } from "./fixtures/connected.ts";
import { closeAll, fakes, open, web } from "./fixtures/connections-world.ts";
import { startFakeMcp } from "./fixtures/mcp-server.ts";
import { until } from "./helpers.ts";

afterEach(closeAll);

const world = async () => {
	const fake = await startFakeMcp();
	fakes.push(fake);
	const s = await open(fake);
	await define(
		s,
		"cal",
		connectionDefinition({ url: fake.url, reads: ["list_events", "whoami"], files: { create_event: "title" } }),
	);
	return { fake, s };
};

describe("a change that sends a chat file", () => {
	it("is offered by sha, drafted with the file, and runs with its bytes only once approved", async () => {
		const { fake, s } = await world();
		const first = await s.say("hello");
		await s.done(first.turn);
		const bytes = Buffer.from("a tiny image, as far as anyone knows");
		const sha = await s.blobs.put(bytes);
		expect(sha).toBe(createHash("sha256").update(bytes).digest("hex"));
		await s.harness.commit(
			(tx) => hold(tx, first.chat, { sha, name: "cat.png", mimeType: "image/png", size: bytes.byteLength }, "owner", 1),
			context,
		);
		s.model.plan([{ tool: "cal__create_event", args: { title: sha, day: "mon" } }]);
		const ran = await s.say("upload the cat");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		// the draft shows the file, never its bytes, and nothing reached the server yet
		expect(wait.ask).toMatchObject({
			args: { title: { sha, name: "cat.png", mimeType: "image/png", size: bytes.byteLength }, day: "mon" },
		});
		expect(fake.calls).toEqual([]);
		await answer(s.harness, wait.key, "approve", web, "bearer");
		await s.done(ran.turn);
		expect(fake.calls).toEqual([{ tool: "create_event", args: { title: bytes.toString("base64"), day: "mon" } }]);
	});

	it("refuses a file the chat does not hold, and a contents given in its place, before asking", async () => {
		const { fake, s } = await world();
		const first = await s.say("hello");
		await s.done(first.turn);
		s.model.plan(
			[{ tool: "cal__create_event", args: { title: "f".repeat(64), day: "mon" } }],
			[{ tool: "cal__create_event", args: { title: "iVBORw0KGgoAAAANSUhEUg==", day: "mon" } }],
		);
		const ran = await s.say("upload these");
		await s.done(ran.turn);
		const results = (await s.results(ran.chat)).slice(-2);
		expect(results.map((result) => result.error)).toEqual([true, true]);
		expect(results[0]?.text).toContain("That file is not in this chat.");
		expect(results[1]?.text).toContain("Name the file by its sha256 link");
		expect(await openWaits(s.harness)).toEqual([]);
		expect(fake.calls).toEqual([]);
	});

	it("the model is offered the argument as a file's sha, not the server's own words for it", async () => {
		const { s } = await world();
		const offered = s.registry
			.snapshot()
			.tools()
			.find(({ tool }) => tool.name === "cal__create_event")?.tool.parameters as {
			properties: { title: { description: string } };
		};
		expect(offered.properties.title.description).toContain("by its sha256");
	});

	it("a definition may not make a tool that sends a file a read", () => {
		const read = readDefinition(
			"cal",
			connectionDefinition({
				url: "https://cal.example/mcp",
				reads: ["create_event"],
				files: { create_event: "title" },
			}),
		);
		expect("errors" in read && read.errors.join()).toContain("sends a file");
	});
});

describe("a change whose media banda uploads first", () => {
	it("drafts the chat's files, and once approved uploads each and runs with the ids the uploads gave", async () => {
		const fake = await startFakeMcp();
		fakes.push(fake);
		fake.onCall = async (name) =>
			name === "send_payment" ? { text: JSON.stringify({ data: { id: `m${fake.calls.length}` } }) } : { text: "ok" };
		const s = await open(fake);
		await define(
			s,
			"cal",
			connectionDefinition({
				url: fake.url,
				reads: ["list_events", "whoami"],
				uploads: {
					create_event: { arg: "title", tool: "send_payment", file: "amount", with: { to: "x" }, id: "data.id" },
				},
			}),
		);
		const first = await s.say("hello");
		await s.done(first.turn);
		const bytes = Buffer.from("an image");
		const sha = await s.blobs.put(bytes);
		await s.harness.commit(
			(tx) => hold(tx, first.chat, { sha, name: "cat.png", mimeType: "image/png", size: bytes.byteLength }, "owner", 1),
			context,
		);
		s.model.plan([{ tool: "cal__create_event", args: { title: [sha], day: "mon" } }]);
		const ran = await s.say("post the cat");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		expect(wait.ask).toMatchObject({
			args: { title: [{ sha, name: "cat.png", mimeType: "image/png", size: bytes.byteLength }], day: "mon" },
		});
		expect(fake.calls).toEqual([]);
		await answer(s.harness, wait.key, "approve", web, "bearer");
		await s.done(ran.turn);
		expect(fake.calls).toEqual([
			{ tool: "send_payment", args: { to: "x", amount: bytes.toString("base64") } },
			{ tool: "create_event", args: { title: ["m1"], day: "mon" } },
		]);
	});

	it("uploads each file with the arguments its media type takes: a GIF as a GIF, an image as an image", async () => {
		const fake = await startFakeMcp();
		fakes.push(fake);
		fake.onCall = async (name) =>
			name === "send_payment" ? { text: JSON.stringify({ data: { id: `m${fake.calls.length}` } }) } : { text: "ok" };
		const s = await open(fake);
		await define(
			s,
			"cal",
			connectionDefinition({
				url: fake.url,
				reads: ["list_events", "whoami"],
				uploads: {
					create_event: {
						arg: "title",
						tool: "send_payment",
						file: "amount",
						with: { category: "image" },
						withType: { "image/gif": { category: "gif" } },
						id: "data.id",
						types: ["image/png", "image/gif"],
					},
				},
			}),
		);
		const first = await s.say("hello");
		await s.done(first.turn);
		const held = async (name: string, mimeType: string, text: string) => {
			const bytes = Buffer.from(text);
			const sha = await s.blobs.put(bytes);
			await s.harness.commit(
				(tx) => hold(tx, first.chat, { sha, name, mimeType, size: bytes.byteLength }, "owner", 1),
				context,
			);
			return { sha, bytes };
		};
		const png = await held("cat.png", "image/png", "a png");
		const gif = await held("cat.gif", "image/gif", "a gif");
		s.model.plan([{ tool: "cal__create_event", args: { title: [png.sha, gif.sha], day: "mon" } }]);
		const ran = await s.say("post the cats");
		const wait = await until(async () => (await openWaits(s.harness)).find((w) => w.ask.type === "approval"));
		await answer(s.harness, wait.key, "approve", web, "bearer");
		await s.done(ran.turn);
		expect(fake.calls).toEqual([
			{ tool: "send_payment", args: { category: "image", amount: png.bytes.toString("base64") } },
			{ tool: "send_payment", args: { category: "gif", amount: gif.bytes.toString("base64") } },
			{ tool: "create_event", args: { title: ["m1", "m2"], day: "mon" } },
		]);
	});

	it("a definition may not upload a media type its own way that it does not take", () => {
		const read = readDefinition(
			"cal",
			connectionDefinition({
				url: "https://example.com/mcp",
				reads: ["list_events"],
				uploads: {
					create_event: {
						arg: "title",
						tool: "send_payment",
						file: "amount",
						withType: { "image/gif": { category: "gif" } },
						id: "data.id",
						types: ["image/png"],
					},
				},
			}),
		);
		expect("errors" in read && read.errors.join()).toContain("uploads image/gif its own way");
	});

	it("refuses a file of a type or size the service does not take, before asking", async () => {
		const fake = await startFakeMcp();
		fakes.push(fake);
		const s = await open(fake);
		await define(
			s,
			"cal",
			connectionDefinition({
				url: fake.url,
				reads: ["list_events", "whoami"],
				uploads: {
					create_event: {
						arg: "title",
						tool: "send_payment",
						file: "amount",
						id: "data.id",
						types: ["image/png"],
						maxBytes: 8,
					},
				},
			}),
		);
		const first = await s.say("hello");
		await s.done(first.turn);
		const held = async (name: string, mimeType: string, text: string) => {
			const bytes = Buffer.from(text);
			const sha = await s.blobs.put(bytes);
			await s.harness.commit(
				(tx) => hold(tx, first.chat, { sha, name, mimeType, size: bytes.byteLength }, "owner", 1),
				context,
			);
			return sha;
		};
		const pdf = await held("notes.pdf", "application/pdf", "pdf");
		const big = await held("big.png", "image/png", "a png larger than eight bytes");
		s.model.plan(
			[{ tool: "cal__create_event", args: { title: [pdf], day: "mon" } }],
			[{ tool: "cal__create_event", args: { title: [big], day: "mon" } }],
		);
		const ran = await s.say("post these");
		await s.done(ran.turn);
		const results = (await s.results(ran.chat)).slice(-2);
		expect(results.map((result) => result.error)).toEqual([true, true]);
		expect(results[0]?.text).toContain("notes.pdf is application/pdf");
		expect(results[1]?.text).toContain("big.png is larger");
		expect(await openWaits(s.harness)).toEqual([]);
		expect(fake.calls).toEqual([]);
	});
});

describe("a file named where a change takes none", () => {
	it("is refused before asking, so the draft never shows a file that would not be sent", async () => {
		const { fake, s } = await world();
		const first = await s.say("hello");
		await s.done(first.turn);
		const bytes = Buffer.from("a tiny image");
		const sha = await s.blobs.put(bytes);
		await s.harness.commit(
			(tx) => hold(tx, first.chat, { sha, name: "cat.png", mimeType: "image/png", size: bytes.byteLength }, "owner", 1),
			context,
		);
		const lookalike = { sha, name: "cat.png", mimeType: "image/png", size: bytes.byteLength };
		s.model.plan([{ tool: "cal__create_event", args: { title: "Tea", day: "mon", notes: [lookalike] } }]);
		const ran = await s.say("book it with the cat");
		await s.done(ran.turn);
		const said = (await s.results(ran.chat)).at(-1);
		expect(said?.error).toBe(true);
		expect(said?.text).toContain("A file goes only in title");
		expect(await openWaits(s.harness)).toEqual([]);
		expect(fake.calls).toEqual([]);
	});
});
