/** X's cards: a post (a reply that quotes, a long one, one with media, one unreadable), mentions, a search, a person. */
import { DraftApproval } from "../../app/DraftApproval.tsx";
import { Bubble } from "../../chat/Feed.tsx";
import {
	ContactCard,
	ObjectLink,
	type Person,
	PostCard,
	PostsCard,
	type XPost,
	type XPosts,
} from "../../chat/Object.tsx";
import { Section } from "../stage.tsx";

export const POST: XPost = {
	text: "We just shipped watches for X: follow a post and your agent wakes on a reply, not on every like.",
	author: "Ana García",
	handle: "@ana_builds",
	created: "2026-11-28T09:41:00.000Z",
	replies: 18,
	reposts: 42,
	likes: 1280,
	quotes: 7,
	views: 48_200,
	media: 0,
	url: "https://x.com/ana_builds/status/1994000000000000001",
};

const POSTS: readonly (readonly [string, XPost])[] = [
	["A post, its counts", POST],
	[
		"A reply that quotes another post, with media",
		{
			...POST,
			text: "This is the part I like: drafts you approve before anything goes out.",
			author: "Teo",
			handle: "@teo",
			replyTo: "@ana_builds",
			quotedHandle: "@ana_builds",
			quoted: "We just shipped watches for X: follow a post and your agent wakes on a reply, not on every like.",
			media: 2,
			replies: 1,
			reposts: 0,
			likes: 9,
			quotes: 0,
			views: 412,
		},
	],
	[
		"A post with an image",
		{
			...POST,
			text: "The band, assembled.",
			author: "Banda",
			handle: "@banda_rocks",
			media: 2,
			image: "https://pbs.twimg.com/profile_images/2126962967753187328/BC42ahUx_400x400.jpg",
			imageAlt: "banda's face: a speech bubble with two eyes",
		},
	],
	[
		"A long post, a very long name, no counts",
		{
			...POST,
			text: "Notes from the planning call, in order:\n\n1. Platform first, then payments.\n2. Growth waits for the new funnel; nobody wants two launches in one week.\n3. The band keeps the list of open questions and asks the owners on Monday.\n\nThat is all of it. Thanks everyone for keeping it short.",
			author: "An author with a very long display name that wraps across lines on a phone",
			handle: "@a_very_long_one",
			replies: null,
			reposts: null,
			likes: null,
			quotes: null,
			views: null,
		},
	],
];

export const MENTIONS: XPosts = {
	title: "Mentions",
	place: "mentions",
	total: 3,
	url: "https://x.com/notifications/mentions",
	posts: [
		{
			id: "1",
			author: "Mira",
			handle: "@mira",
			text: "@banda_rocks does it work with my calendar too?",
			created: "2026-11-28T11:02:00.000Z",
			url: "https://x.com/mira/status/1",
		},
		{
			id: "2",
			author: "Bo",
			handle: "@bo",
			text: "Tried @banda_rocks over the weekend: the approvals are the part that made me trust it with my accounts.",
			created: "2026-11-27T18:30:00.000Z",
			url: "https://x.com/bo/status/2",
		},
		{
			id: "3",
			author: "Teo",
			handle: "@teo",
			text: "cc @banda_rocks",
			created: "2026-11-20T08:00:00.000Z",
		},
	],
};

const SEARCH: XPosts = {
	title: "local-first agents",
	place: "search",
	total: 0,
	url: "https://x.com/search?q=local-first%20agents&f=live",
	posts: [],
};

const PERSON: Person = {
	name: "Ana García",
	emails: "",
	phones: "",
	organization: "Lisbon",
	title: "Builds tools for small teams. Previously platform at a payments company.",
	other: false,
	url: "https://x.com/ana_builds",
	service: "x",
	handle: "@ana_builds",
};

type Draft = Parameters<typeof DraftApproval>[0]["ask"];
const QUOTE: Draft = {
	type: "approval",
	tool: "x__create_posts",
	verb: "Quote",
	as: "banda_rocks on X",
	on: { refs: ["x:post:x/post/1994000000000000001"], account: "banda_rocks" },
	args: { quote_tweet_id: "1994000000000000001", text: "Watches, the way they should work.", account: "banda_rocks" },
};

export function XSection() {
	return (
		<Section
			id="x"
			note="Posts, mentions, searches and people an agent names, as cards; a post or a quote is a draft you approve every time."
		>
			<div className="grid gap-6 lg:grid-cols-2">
				{POSTS.map(([label, post]) => (
					<div key={label} className="flex min-w-0 flex-col gap-1.5">
						<span className="text-meta text-ink-2">{label}</span>
						<PostCard post={post} />
					</div>
				))}
				<div className="flex min-w-0 flex-col gap-1.5">
					<span className="text-meta text-ink-2">Mentions, followed</span>
					<PostsCard list={MENTIONS} />
				</div>
				<div className="flex min-w-0 flex-col gap-1.5">
					<span className="text-meta text-ink-2">A search with nothing yet</span>
					<PostsCard list={SEARCH} />
				</div>
				<div className="flex min-w-0 flex-col gap-1.5">
					<span className="text-meta text-ink-2">A person</span>
					<ContactCard person={PERSON} />
				</div>
				<div className="flex min-w-0 flex-col gap-1.5">
					<span className="text-meta text-ink-2">Draft: quote a post</span>
					<DraftApproval
						chat={0}
						agent={{ name: "Iris" }}
						label="Quote this post"
						ask={QUOTE}
						wait="specimen-x-quote"
						drawn={<PostCard post={POST} />}
					/>
				</div>
				<div className="flex min-w-0 flex-col gap-1.5">
					<span className="text-meta text-ink-2">Named in a message</span>
					<Bubble mine>
						Reply to <ObjectLink object={{ ...POST, card: "post" }} href={POST.url ?? ""} /> and keep an eye on{" "}
						<ObjectLink object={{ ...MENTIONS, card: "posts" }} href={MENTIONS.url ?? ""} />
					</Bubble>
				</div>
			</div>
		</Section>
	);
}
