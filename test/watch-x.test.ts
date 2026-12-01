/**
 * Watches on X, as the shipped definition declares them: a followed post wakes on a reply and tells its quotes and an
 * edit, never its likes; followed mentions wake on each new one; a followed person tells a new bio or name. X's
 * answers are in the X API's shapes (`{data, includes, meta}`), as its hosted MCP server gives them.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Json } from "../src/core/follow.ts";
import type { McpTool } from "../src/core/mcp.ts";
import { Faults } from "./fault/faults.ts";
import { type Answer, failure, watchInvariants, watchScenario } from "./fault/watch-scenario.ts";
import { tempHome } from "./helpers.ts";

const tool = (name: string): McpTool => ({ name, description: "read", inputSchema: { type: "object" } });

/** X as banda ships it, its server at a test address, signed in as banda_rocks. */
const X = {
	name: "x",
	file: readFileSync(new URL("../shipped/connections/x.json", import.meta.url), "utf8").replace(
		"https://api.x.com/mcp",
		"https://example.com/mcp",
	),
	tools: ["get_posts_by_id", "search_posts_all", "get_users_mentions", "get_users_by_username", "get_users_me"].map(
		tool,
	),
	account: "banda_rocks",
};

const ana = { id: "11", username: "ana_dev", name: "Ana" };
const bo = { id: "12", username: "bo", name: "Bo" };
type Post = { [key: string]: Json };
const post = (id: string, author: string, text: string, day: number): Post => ({
	id,
	author_id: author,
	text,
	created_at: `2026-11-${String(day).padStart(2, "0")}T10:00:00.000Z`,
	public_metrics: { reply_count: 0, retweet_count: 0, like_count: 0, quote_count: 0 },
});

/** A list as X answers it: no `data` when it found nothing. */
const listOf = (posts: Post[], users: Json[]): Json =>
	posts.length === 0
		? { meta: { result_count: 0 } }
		: { data: posts, includes: { users }, meta: { result_count: posts.length } };

describe("a watch on X", () => {
	it("a followed post wakes on a reply, tells its quotes and an edit, and its likes are nothing", async () => {
		const answer: Answer = (name, args, step) => {
			const root = post("30", "11", "Shipping it", 20);
			const replies: Post[] = [];
			const metrics = root.public_metrics as { [key: string]: Json };
			if (step >= 1) metrics.like_count = 40;
			if (step >= 2) {
				replies.push(post("31", "12", "Congrats!", 21));
				metrics.reply_count = 1;
			}
			if (step >= 3) metrics.quote_count = 2;
			if (step >= 4) root.text = "Shipping it today";
			if (name === "get_posts_by_id" && args.id === "30") return { data: root, includes: { users: [ana] } };
			if (name === "search_posts_all" && args.query === "conversation_id:30") return listOf(replies, [bo]);
			return failure(`no ${name}`);
		};
		const summary = await watchScenario(await tempHome(), new Faults(), {
			connection: X,
			object: "x/post/30",
			answer,
			clicks: ["k1", "k2", "k3", "k4"],
		});
		expect(watchInvariants(summary)).toEqual([]);
		expect(summary.record.failed).toBeUndefined();
		expect(summary.wakes.map((wake) => [...wake.changes])).toEqual([["a reply: Congrats!"]]);
		expect(summary.tells.map((tell) => [...tell.changes])).toEqual([["2 quotes"], ["edited: Shipping it today"]]);
		expect(summary.record.done).toBeUndefined();
	}, 60_000);

	it("followed mentions wake on each new one, newest first, and a page that slides is nothing", async () => {
		const all = [post("41", "12", "@banda_rocks hi", 22), post("42", "11", "@banda_rocks does it do X?", 23)];
		const answer: Answer = (name, args, step) => {
			if (name !== "get_users_mentions" || args.id !== "2") return failure(`no ${name}`);
			const shown = all.slice(0, step).reverse();
			return listOf(shown, [ana, bo]);
		};
		const summary = await watchScenario(await tempHome(), new Faults(), {
			connection: X,
			object: "x/mentions/2",
			answer,
			clicks: ["k1", "k2"],
		});
		expect(watchInvariants(summary)).toEqual([]);
		expect(summary.record.failed).toBeUndefined();
		expect(summary.wakes.map((wake) => [...wake.changes])).toEqual([
			["mentioned you: @banda_rocks hi"],
			["mentioned you: @banda_rocks does it do X?"],
		]);
	}, 60_000);

	it("asks X only for what is newer than the newest it kept, and keeps the older ones beside them", async () => {
		const sinceTool = (name: string): McpTool => ({
			name,
			description: "read",
			inputSchema: { type: "object", properties: { id: { type: "string" }, since_id: { type: "string" } } },
		});
		const connection = {
			...X,
			tools: X.tools.map((each) => (each.name === "get_users_mentions" ? sinceTool(each.name) : each)),
		};
		const all = [
			post("41", "12", "@banda_rocks hi", 22),
			post("42", "11", "@banda_rocks does it do X?", 23),
			post("43", "12", "@banda_rocks again", 24),
		];
		const asked: (string | undefined)[] = [];
		const answer: Answer = (name, args, step) => {
			if (name !== "get_users_mentions" || args.id !== "2") return failure(`no ${name}`);
			const since = typeof args.since_id === "string" ? args.since_id : undefined;
			asked.push(since);
			// X hands only what is newer than since_id, newest first, and no `data` when there is none
			const shown = all
				.slice(0, step + 1)
				.filter((each) => since === undefined || BigInt(each.id as string) > BigInt(since))
				.reverse();
			return listOf(shown, [ana, bo]);
		};
		const summary = await watchScenario(await tempHome(), new Faults(), {
			connection,
			object: "x/mentions/2",
			answer,
			clicks: ["k1", "k2", "k3"],
		});
		expect(watchInvariants(summary)).toEqual([]);
		expect(summary.record.failed).toBeUndefined();
		// the baseline reads whole; each look after asks from the newest it kept
		expect(asked[0]).toBeUndefined();
		expect(asked.slice(1)).toEqual(expect.arrayContaining(["41", "42", "43"]));
		expect(asked.slice(1)).not.toContain(undefined);
		expect(summary.wakes.map((wake) => [...wake.changes])).toEqual([
			["mentioned you: @banda_rocks does it do X?"],
			["mentioned you: @banda_rocks again"],
		]);
		// an answer with nothing new is no change: the kept mentions are not taken as gone
		expect(summary.tells).toEqual([]);
	}, 60_000);

	it("pauses itself at X's refusal for payment and says so once, rather than ask again each look", async () => {
		const depleted = JSON.stringify({ title: "CreditsDepleted", status: 402, detail: "credits depleted" });
		const answer: Answer = (name, args, step) => {
			if (name !== "get_users_mentions" || args.id !== "2") return failure(`no ${name}`);
			if (step >= 1) return failure(`X said: ${depleted}`, undefined, true);
			return listOf([post("41", "12", "@banda_rocks hi", 22)], [bo]);
		};
		const summary = await watchScenario(await tempHome(), new Faults(), {
			connection: X,
			object: "x/mentions/2",
			answer,
			clicks: ["k1", "k2"],
		});
		expect(watchInvariants(summary)).toEqual([]);
		expect(summary.record.paused).toBe("payment");
		expect(summary.record.next).toBeUndefined();
		expect(summary.wakes).toEqual([]);
		// one line, at once, in the owner's words: never X's raw problem document
		expect(summary.troubles).toHaveLength(1);
		expect(summary.troubles[0]?.why).toContain("refused for payment, so it paused itself");
		expect(summary.troubles[0]?.why).not.toContain("CreditsDepleted");
	}, 60_000);

	it("a followed person tells a new bio or name; followers counting up is nothing", async () => {
		const answer: Answer = (name, args, step) => {
			if (name !== "get_users_by_username" || args.username !== "ana_dev") return failure(`no ${name}`);
			return {
				data: {
					...ana,
					description: step >= 2 ? "Now at Northstar" : "Builds things",
					...(step >= 3 ? { name: "Ana G." } : {}),
					public_metrics: { followers_count: 100 + step },
				},
			};
		};
		const summary = await watchScenario(await tempHome(), new Faults(), {
			connection: X,
			object: "x/user/ana_dev",
			answer,
			clicks: ["k1", "k2", "k3"],
		});
		expect(watchInvariants(summary)).toEqual([]);
		expect(summary.wakes).toEqual([]);
		expect(summary.tells.map((tell) => [...tell.changes])).toEqual([
			["new bio: Now at Northstar"],
			["renamed: Ana G."],
		]);
	}, 60_000);
});
