/**
 * X as a first-class connection: its definition (X's hosted MCP server, signed in to as banda's shipped client), the
 * links and ids that name its objects, and the cards drawn from what X's tools answer, in the X API's own shapes
 * (`{data, includes}`), as a spike against api.x.com/mcp recorded them.
 */
import { afterEach, describe, expect, it } from "vitest";
import { accountField, accountReadOf, ceilingOf, requiredOf } from "../src/core/connections.ts";
import { begin, CLIENTS, clientNamed } from "../src/core/oauth.ts";
import { cardOf, readArgs, recognise } from "../src/core/objects.ts";
import { definition } from "./fixtures/shipped.ts";

const x = () => definition("x");
const kinds = () => x().objects ?? {};
const refOf = (text: string) => recognise(text, [{ name: "x", objects: kinds() }])[0];

const ana = {
	id: "11",
	username: "ana_dev",
	name: "Ana",
	profile_image_url: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
};
const bo = { id: "12", username: "bo", name: "Bo", profile_image_url: "https://evil.example/face.jpg" };

afterEach(() => {
	delete process.env.BANDA_X_CLIENT_ID;
});

describe("the X definition", () => {
	it("signs in to X's hosted MCP server with the owner's own app: banda ships none", () => {
		const connection = x();
		expect(connection).toMatchObject({ service: "X", url: "https://api.x.com/mcp", auth: "oauth", client: "x" });
		expect(connection.api).toBeUndefined();
		expect(connection.scopes).toEqual(["tweet.read", "users.read", "offline.access"]);
		// every choice's scope is one an account may ask for
		for (const choice of connection.access?.choices ?? [])
			for (const scope of choice.scopes) expect(ceilingOf(connection)).toContain(scope);
		expect(connection.account).toEqual({ tool: "get_users_me", field: "data.username" });
		// what no choice offers is asked for by every sign-in, signing in again included: reading and renewal
		expect(requiredOf(connection)).toEqual(["tweet.read", "users.read", "offline.access"]);
		expect(connection.access?.required).toBe("Read posts and who people are");
		expect(clientNamed("x")).toBe("x");
		expect(CLIENTS.x.ownApp).toBe(true);
		expect(CLIENTS.x.client()).toEqual({ id: "" });
		// the owner registers their own redirects: no port is banda's to hold them to
		expect(CLIENTS.x.ports).toBeUndefined();
		expect(CLIENTS.x.shipped()).toBe(false);
		process.env.BANDA_X_CLIENT_ID = "dev-app";
		expect(CLIENTS.x.client()).toEqual({ id: "dev-app" });
	});

	it("asks for the file's scopes as X spells them, renewal included, with PKCE", () => {
		const server = { ...CLIENTS.x.server, scopes: x().scopes ?? [] };
		const { url } = begin(
			"x",
			"https://api.x.com/mcp",
			server,
			{ id: "owners-app" },
			"http://127.0.0.1:7788/oauth/callback",
			0,
		);
		const asked = new URL(url);
		expect(asked.origin + asked.pathname).toBe("https://x.com/i/oauth2/authorize");
		expect(asked.searchParams.get("scope")).toBe("tweet.read users.read offline.access");
		expect(asked.searchParams.get("code_challenge_method")).toBe("S256");
		expect(asked.searchParams.get("client_id")).toBe("owners-app");
	});

	it("names the account by the username in get_users_me's data", () => {
		const answer = { data: { id: "2", username: "banda_rocks", name: "Banda" } };
		expect(accountField(answer, "data.username")).toBe("banda_rocks");
		expect(accountField(answer, "data.missing")).toBeUndefined();
		expect(accountField({ data: [] }, "data.username")).toBeUndefined();
	});

	it("names the account's read by its listed name, dots and all, else by what comes before the first dot", () => {
		expect(accountReadOf("get_users_me.data.username", [])).toEqual({ tool: "get_users_me", field: "data.username" });
		expect(accountReadOf("get_me.login", ["get_me"])).toEqual({ tool: "get_me", field: "login" });
		// a server whose tools hold dots: the read the file lists wins, the longest first
		expect(accountReadOf("ns.whoami.handle", ["ns.whoami", "ns"])).toEqual({ tool: "ns.whoami", field: "handle" });
		// with none listed, the tool is everything before the first dot
		expect(accountReadOf("ns.whoami.handle", [])).toEqual({ tool: "ns", field: "whoami.handle" });
		expect(accountReadOf("whoami", [])).toBeUndefined();
		expect(accountReadOf("a.b.c.d.e.f", [])).toBeUndefined();
	});

	it("posts and blocks only on the floor; reads are listed, never guessed", () => {
		const connection = x();
		expect(connection.floors).toMatchObject({ create_posts: "private", users_id_block: "account" });
		expect(connection.reads).toContain("get_posts_by_id");
		expect(connection.reads).not.toContain("create_posts");
		expect(connection.reads).not.toContain("users_id_block");
		// what a draft says it does, in the owner's words, not X's tool name
		expect(connection.words).toMatchObject({ create_posts: "Post on X", users_id_block: "Block someone on X" });
		// list changes are named, so they ask rather than wait switched off, under their own choice
		expect(connection.needs?.add_lists_member).toEqual(["list.write"]);
		expect(connection.access?.choices.map((choice) => choice.label)).toContain("Make and change your lists");
	});

	it("reads no chat (DMs) and sends none: no choice asks for X's dm scopes, so those tools wait for the owner", () => {
		const connection = x();
		const choices = (connection.access?.choices ?? []).flatMap((choice) => choice.scopes);
		expect(choices.filter((scope) => scope.startsWith("dm."))).toEqual([]);
		const chat = connection.groups?.Chat ?? [];
		expect(chat).toContain("get_chat_conversations");
		for (const tool of chat) {
			expect(connection.reads).not.toContain(tool);
			expect(Object.hasOwn(connection.floors, tool)).toBe(false);
		}
	});
});

describe("X's objects", () => {
	it("knows a post by its link on x.com or twitter.com, and by x/post/<id>", () => {
		for (const text of [
			"https://x.com/ana_dev/status/1890000000000000001",
			"https://twitter.com/ana_dev/status/1890000000000000001",
			"https://x.com/ana_dev/status/1890000000000000001/photo/1",
			"https://x.com/ana_dev/status/1890000000000000001?s=20",
			"x/post/1890000000000000001",
		])
			expect(refOf(text), text).toMatchObject({ kind: "post", values: { id: "1890000000000000001" } });
		// a post's link is the post, never its author
		expect(recognise("https://x.com/ana_dev/status/1890000000000000001", [{ name: "x", objects: kinds() }])).toEqual([
			expect.objectContaining({ kind: "post" }),
		]);
		expect(refOf("https://evil.example/ana_dev/status/1")).toBeUndefined();
	});

	it("reads a post by its id, with its author, what it answers and quotes, and its replies only when followed", () => {
		const ref = refOf("x/post/1890000000000000001");
		const post = kinds().post;
		if (ref === undefined || post === undefined) throw new Error("no post kind");
		expect(readArgs(post.reads.post!, ref, undefined)).toMatchObject({
			id: "1890000000000000001",
			// X's hosted MCP server names these its own way ("post", not "tweet"): a name it does not list drops the list
			expansions: expect.arrayContaining(["author_id", "referenced_posts", "in_reply_to_user_id"]),
			"post.fields": expect.arrayContaining(["public_metrics", "note_post", "display_text_range"]),
		});
		expect(post.reads.replies).toMatchObject({ follow: true, tool: "search_posts_all" });
		expect(readArgs(post.reads.replies!, ref, undefined)).toMatchObject({
			query: "conversation_id:1890000000000000001",
		});
	});

	it("knows a person by their profile's link, and none of X's own pages as one", () => {
		for (const text of [
			"https://x.com/Ana_Dev",
			"https://twitter.com/ana_dev",
			"https://x.com/ana_dev/likes",
			"https://x.com/ana_dev?s=21",
		])
			expect(refOf(text), text).toMatchObject({ kind: "person", values: { username: "ana_dev" } });
		for (const text of [
			"https://x.com/home",
			"https://x.com/explore",
			"https://x.com/i/bookmarks",
			"https://x.com/search?q=banda",
			"https://x.com/settings/profile",
			"https://x.com/notifications",
			"https://x.com/communitynotes",
			"https://x.com/rules",
			"https://x.com/a_name_much_too_long_for_x",
			"https://x.com/",
		])
			expect(refOf(text), text).toBeUndefined();
	});

	it("knows mentions, a search and a person by their ids", () => {
		expect(refOf("x/mentions/2126960269783859200")).toMatchObject({ kind: "mentions" });
		// a user's id is a number: written with leading zeros it is the same user, and a handle in its place is no id
		expect(refOf("x/mentions/0042")).toMatchObject({ kind: "mentions", values: { user: "42" } });
		expect(refOf("x/mentions/banda_rocks")).toBeUndefined();
		expect(refOf("x/search/banda%20agents")).toMatchObject({ kind: "search", values: { query: "banda agents" } });
		expect(refOf("x/user/ana_dev")).toMatchObject({ kind: "person", values: { username: "ana_dev" } });
	});
});

describe("X's cards", () => {
	const postRef = { connection: "x", kind: "post", values: { id: "30" } };

	it("draws a post: its author by id, links said as where they go, what it quotes, its counts", () => {
		const card = cardOf(kinds().post!, postRef, {
			post: {
				data: {
					id: "30",
					author_id: "11",
					text: "Shipping it https://t.co/abc https://t.co/pic",
					created_at: "2026-11-28T10:00:00.000Z",
					entities: {
						urls: [
							{ url: "https://t.co/abc", display_url: "banda.rocks", expanded_url: "https://banda.rocks" },
							{ url: "https://t.co/pic", media_key: "3_1", display_url: "pic.x.com/1" },
						],
					},
					public_metrics: {
						reply_count: 2,
						retweet_count: 3,
						like_count: 1200,
						quote_count: 1,
						impression_count: 9000,
					},
					referenced_tweets: [
						{ type: "quoted", id: "29" },
						{ type: "replied_to", id: "28" },
					],
					in_reply_to_user_id: "12",
					attachments: { media_keys: ["3_1"] },
				},
				includes: {
					// the author is found by id, whatever its place
					users: [bo, ana],
					tweets: [{ id: "29", author_id: "12", text: "What do you think?" }],
				},
			},
		});
		expect(card).toEqual({
			card: "post",
			text: "Shipping it banda.rocks",
			author: "Ana",
			handle: "@ana_dev",
			avatar: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
			created: "2026-11-28T10:00:00.000Z",
			replies: 2,
			reposts: 3,
			likes: 1200,
			quotes: 1,
			views: 9000,
			replyTo: "@bo",
			quotedHandle: "@bo",
			quoted: "What do you think?",
			media: 1,
			url: "https://x.com/ana_dev/status/30",
			// the link its words show, to where it goes; the media link is none
			links: [{ shown: "banda.rocks", url: "https://banda.rocks/" }],
		});
	});

	it("says a long post whole, from its note, and keeps a face only from X's image host", () => {
		const card = cardOf(kinds().post!, postRef, {
			post: {
				data: { id: "30", author_id: "12", text: "Short…", note_tweet: { text: "The whole long post" } },
				includes: { users: [bo] },
			},
		});
		expect(card).toMatchObject({ text: "The whole long post", handle: "@bo" });
		expect(card).not.toHaveProperty("avatar");
		expect(() => cardOf(kinds().post!, postRef, { post: { title: "credits depleted", status: 402 } })).toThrow();
	});

	it("draws mentions and a search as the newest few posts, each with its author", () => {
		const posts = Array.from({ length: 7 }, (_, n) => ({
			id: String(100 + n),
			author_id: n % 2 === 0 ? "11" : "12",
			text: `post ${n}`,
			created_at: `2026-11-2${n}T10:00:00.000Z`,
		}));
		const mentions = cardOf(
			kinds().mentions!,
			{ connection: "x", kind: "mentions", values: { user: "2" } },
			{ mentions: { data: posts, includes: { users: [ana, bo] }, meta: { result_count: 7 } } },
		);
		expect(mentions).toMatchObject({ card: "posts", place: "mentions", title: "Mentions", total: 7 });
		if (mentions.card !== "posts") throw new Error("not posts");
		expect(mentions.posts.map((each) => each.id)).toEqual(["106", "105", "104", "103", "102"]);
		expect(mentions.posts[0]).toMatchObject({ handle: "@ana_dev", url: "https://x.com/ana_dev/status/106" });
		const search = cardOf(
			kinds().search!,
			{ connection: "x", kind: "search", values: { query: "banda agents" } },
			{ search: { meta: { result_count: 0 } } },
		);
		expect(search).toMatchObject({
			card: "posts",
			place: "search",
			title: "banda agents",
			posts: [],
			url: "https://x.com/search?q=banda%20agents&f=live",
		});
	});

	it("draws a person on the contact card, as X's", () => {
		const card = cardOf(
			kinds().person!,
			{ connection: "x", kind: "person", values: { username: "ana_dev" } },
			{ user: { data: { ...ana, description: "Builds things", location: "Lisbon" } } },
		);
		expect(card).toMatchObject({
			card: "contact",
			service: "x",
			name: "Ana",
			handle: "@ana_dev",
			title: "Builds things",
			organization: "Lisbon",
			photo: ana.profile_image_url,
			url: "https://x.com/ana_dev",
		});
	});
});

describe("X's refusals", () => {
	it("only a problem with status 402 is a refusal for payment", async () => {
		const { paymentRequired } = await import("../src/core/mcp.ts");
		// as api.x.com/mcp answered a spike whose app had no credits
		expect(
			paymentRequired(
				'{"detail":"credits depleted","status":402,"title":"Payment Required","type":"https://api.x.com/2/problems/credits-depleted"}',
			),
		).toBe(true);
		expect(paymentRequired('{"status":403}')).toBe(false);
		expect(paymentRequired('{"status":"402"}')).toBe(false);
		expect(paymentRequired("status 402")).toBe(false);
		expect(paymentRequired(`{"status":402,"pad":"${"x".repeat(5000)}"}`)).toBe(false);
	});
});

describe("X's answers as the live server gives them", () => {
	const kindsOf = () => definition("x").objects ?? {};
	it("a reply leaves out the handles it answers, and X's escaped text reads as written", () => {
		// as get_posts_by_id answered for a reply by @XDevelopers (trimmed)
		const card = cardOf(
			kindsOf().post!,
			{ connection: "x", kind: "post", values: { id: "2125003873849143718" } },
			{
				post: {
					data: {
						id: "2125003873849143718",
						author_id: "2244994945",
						text: "@kyletruong 🫂 🚀 Docs &amp; packages &lt;3",
						display_text_range: [12, 41],
						in_reply_to_user_id: "1",
						referenced_tweets: [{ type: "replied_to", id: "2125002564722741743" }],
						public_metrics: { reply_count: 0, retweet_count: 3, like_count: 10, quote_count: 1, impression_count: 525 },
					},
					includes: {
						users: [
							{ id: "2244994945", username: "XDevelopers", name: "Developers" },
							{ id: "1", username: "kyletruong", name: "Kyle" },
						],
					},
				},
			},
		);
		expect(card).toMatchObject({ text: "🫂 🚀 Docs & packages <3", replyTo: "@kyletruong", views: 525 });
	});

	it("every read of a post asks for the range X shows", () => {
		for (const kind of Object.values(kindsOf()))
			for (const read of Object.values(kind.reads))
				if (read.args["post.fields"] !== undefined) expect(read.args["post.fields"]).toContain("display_text_range");
	});
});

describe("a post's media", () => {
	const kindsOf = () => definition("x").objects ?? {};
	const ref = { connection: "x", kind: "post", values: { id: "40" } };
	const answered = (media: unknown[], keys: string[]) => ({
		post: {
			data: { id: "40", author_id: "11", text: "Look", attachments: { media_keys: keys } },
			includes: { users: [{ id: "11", username: "ana_dev", name: "Ana" }], media },
		},
	});

	it("draws its first image by key, a video by its still, and only from X's image host", () => {
		const photo = { media_key: "3_1", type: "photo", url: "https://pbs.twimg.com/media/a.jpg", alt_text: "A cat" };
		const video = { media_key: "7_2", type: "video", preview_image_url: "https://pbs.twimg.com/ext/b.jpg" };
		expect(cardOf(kindsOf().post!, ref, answered([video, photo], ["3_1", "7_2"]))).toMatchObject({
			media: 2,
			image: "https://pbs.twimg.com/media/a.jpg",
			imageAlt: "A cat",
		});
		expect(cardOf(kindsOf().post!, ref, answered([video], ["7_2"]))).toMatchObject({
			image: "https://pbs.twimg.com/ext/b.jpg",
		});
		const elsewhere = cardOf(
			kindsOf().post!,
			ref,
			answered([{ ...photo, url: "https://evil.example/a.jpg" }], ["3_1"]),
		);
		expect(elsewhere).toMatchObject({ media: 1 });
		expect(elsewhere).not.toHaveProperty("image");
	});

	it("uploads media as a chat file the owner approves, never as bytes the model writes", () => {
		expect(definition("x").files).toEqual({ media_upload: "media" });
		expect(definition("x").reads).not.toContain("media_upload");
	});

	it("a watch asks for replies, mentions and a search's posts only since the newest it kept", () => {
		const kinds = definition("x").objects ?? {};
		for (const [kind, as] of [
			["post", "replies"],
			["mentions", "mentions"],
			["search", "search"],
		] as const)
			expect(kinds[kind]?.reads[as]?.since).toEqual({
				arg: "since_id",
				list: `${as}.data`,
				by: "id",
				keep: 20,
				beside: [`${as}.includes.users`],
				more: `${as}.meta.next_token`,
				count: `${as}.meta.result_count`,
			});
	});

	it("uploads a post's GIF as a GIF and its other images as images", () => {
		const upload = definition("x").uploads?.create_posts;
		expect(upload?.with).toEqual({ media_category: "tweet_image" });
		expect(upload?.withType).toEqual({ "image/gif": { media_category: "tweet_gif" } });
		expect(upload?.types).toContain("image/gif");
		// a video goes to X in chunks, which a single upload does not do: not taken
		expect(upload?.types?.some((type) => type.startsWith("video/"))).toBe(false);
	});
});

describe("a post's drafts", () => {
	it("a reply names the post it answers and says Reply; a quote says Quote; a new post names none", async () => {
		const { draftedOn } = await import("../src/core/objects.ts");
		const kinds = definition("x").objects ?? {};
		expect(
			draftedOn("x", "create_posts", { text: "Agreed", reply: { in_reply_to_tweet_id: "1890000000000000001" } }, kinds),
		).toMatchObject({
			refs: [{ connection: "x", kind: "post", values: { id: "1890000000000000001" } }],
			verb: "Reply",
			what: "Reply to",
		});
		expect(draftedOn("x", "create_posts", { text: "This", quote_tweet_id: "42" }, kinds)).toMatchObject({
			refs: [{ kind: "post", values: { id: "42" } }],
			verb: "Quote",
		});
		expect(draftedOn("x", "create_posts", { text: "Hello" }, kinds)).toBeUndefined();
	});
});

describe("a quote, as X's hosted server answers it", () => {
	it("leaves the quote's link out of its words and names the quoted author by that link when X does not expand them", () => {
		// get_posts_by_id for a quote by @XDevelopers (trimmed): the quoted post's author is not among the users
		const card = cardOf(
			definition("x").objects!.post!,
			{ connection: "x", kind: "post", values: { id: "2120289321693630734" } },
			{
				post: {
					data: {
						id: "2120289321693630734",
						author_id: "2244994945",
						text: "Your agent can no longer send an 𝕏 Chat to your ex by mistake https://t.co/oBb2FoixQD",
						display_text_range: [0, 61],
						entities: {
							urls: [
								{
									url: "https://t.co/oBb2FoixQD",
									display_url: "x.com/santiagomed/st…",
									expanded_url: "https://twitter.com/santiagomed/status/2120282633334583387",
									start: 62,
									end: 85,
								},
							],
						},
						referenced_tweets: [{ type: "quoted", id: "2120282633334583387" }],
					},
					includes: {
						users: [{ id: "2244994945", username: "XDevelopers", name: "Developers" }],
						tweets: [
							{
								id: "2120282633334583387",
								author_id: "1215441834412953600",
								text: "X MCP now has a read-only mode…",
								note_tweet: { text: "X MCP now has a read-only mode. Add ?read_only=true to your MCP URL." },
							},
						],
					},
				},
			},
		);
		expect(card).toMatchObject({
			text: "Your agent can no longer send an X Chat to your ex by mistake",
			quotedHandle: "@santiagomed",
			quoted: "X MCP now has a read-only mode. Add ?read_only=true to your MCP URL.",
		});
	});
});
