/** The specimen's data: one band, its chats, and pictures drawn in SVG so nothing loads from outside. */
import { getExample } from "open-bot-avatar";
import type { FileUIPart } from "@/components/ai-elements/types";
import calendar from "../../../shipped/connections/calendar.json";
import contacts from "../../../shipped/connections/contacts.json";
import drive from "../../../shipped/connections/drive.json";
import github from "../../../shipped/connections/github.json";
import gmail from "../../../shipped/connections/gmail.json";
import slack from "../../../shipped/connections/slack.json";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { staleWords } from "../../../src/core/stale.ts";
import type { WatchView } from "../../../src/server/api.ts";
import type { Service } from "../chat/Catalogue.tsx";
import type { CheckRun, Discussion, Issue, PullRequest, Repository } from "../chat/Object.tsx";
import type { RoutineRowView, WatchRowView } from "../chat/Panel.tsx";
import type { RowView, Who } from "../chat/Row.tsx";
import { type ScopeChoices, scopeChoicesOf } from "../lib/connect.ts";

/** An agent as the specimen shows one: its face and name, and the id its mentions link to. */
type Agent = Who & { readonly id: string };

export function sampleFace(shape: string, color: string) {
	const definition = getExample(shape);
	if (!definition) throw new Error(`Missing specimen shape: ${shape}`);
	return { definition, color };
}
export const SANCHO: Agent = { id: "sancho", face: defaultAvatarFace(), name: "Sancho" };
export const MARA: Agent = { id: "mara", face: sampleFace("mug", "#e48c54"), name: "Mara" };
export const OCTO: Agent = { id: "octo", face: sampleFace("controller", "#8b85d0"), name: "Octo" };
export const ATLAS: Agent = { id: "atlas", face: sampleFace("lightbulb", "#d4ae47"), name: "Atlas" };
export const OTTO: Agent = { id: "otto", face: sampleFace("sprout", "#56a875"), name: "Otto" };

const svg = (body: string, w = 640, h = 420) =>
	`data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;

/** A coast at dusk: the owner's photo. */
export const PHOTO = svg(
	`<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4b183"/><stop offset=".55" stop-color="#f7d9b5"/><stop offset="1" stop-color="#9ec5d6"/></linearGradient></defs><rect width="640" height="420" fill="url(#s)"/><circle cx="430" cy="230" r="46" fill="#fff3dc"/><path d="M0 300 C120 270 220 320 330 292 S540 260 640 288 V420 H0Z" fill="#5f8fa6"/><path d="M0 350 C160 330 300 370 460 342 S600 330 640 340 V420 H0Z" fill="#3f6f86"/><path d="M0 250 L90 190 L160 240 L230 170 L330 262 L0 262Z" fill="#7d6a64" opacity=".55"/>`,
);
/** A page in the agent's browser: a flight search. */
export const PAGE = svg(
	`<rect width="640" height="400" fill="#fff"/><rect width="640" height="56" fill="#0b3a6b"/><rect x="24" y="18" width="120" height="20" rx="4" fill="#fff" opacity=".9"/><rect x="24" y="80" width="592" height="64" rx="10" fill="#eef2f6"/><g fill="#d7dee6"><rect x="24" y="168" width="592" height="56" rx="10"/><rect x="24" y="236" width="592" height="56" rx="10"/><rect x="24" y="304" width="592" height="56" rx="10"/></g><g fill="#0b3a6b"><rect x="44" y="186" width="160" height="10" rx="5"/><rect x="44" y="254" width="140" height="10" rx="5"/><rect x="44" y="322" width="180" height="10" rx="5"/></g><g fill="#1f8a5b"><rect x="520" y="184" width="76" height="20" rx="6"/><rect x="520" y="252" width="76" height="20" rx="6"/><rect x="520" y="320" width="76" height="20" rx="6"/></g>`,
	640,
	400,
);
/** A video's first frame: a street. */
export const POSTER = svg(
	`<rect width="640" height="360" fill="#2b3440"/><rect y="230" width="640" height="130" fill="#3d4652"/><g fill="#f2c14e" opacity=".85"><rect x="40" y="70" width="70" height="160"/><rect x="140" y="40" width="90" height="190"/><rect x="420" y="60" width="80" height="170"/><rect x="520" y="90" width="80" height="140"/></g><rect x="290" y="280" width="60" height="6" fill="#fff" opacity=".7"/>`,
	640,
	360,
);

export const ROWS: readonly RowView[] = [
	{
		id: "mara",
		name: "Mara",
		faces: [MARA],
		excerpt: "Found three under €300.",
		time: "10:42",
		ask: "book the 9:15 to Lisbon?",
		asks: 1,
		state: "waiting",
	},
	{
		id: "octo",
		name: "Octo",
		faces: [OCTO],
		excerpt: "CI is green again on #34.",
		time: "10:31",
		unread: 2,
		state: "working",
	},
	{
		id: "trip",
		name: "Trip",
		faces: [SANCHO, MARA],
		excerpt: "Saturday works for both.",
		by: "Sancho",
		time: "9:58",
		unread: 120,
		ask: "2 asks",
		asks: 2,
	},
	{
		id: "sancho",
		name: "Sancho",
		faces: [SANCHO],
		excerpt: "Thanks, that's all for today.",
		by: "You",
		time: "Yesterday",
		reactions: 1,
	},
	{
		id: "atlas",
		name: "Atlas",
		faces: [ATLAS],
		excerpt: "Morning brief: three things today.",
		time: "Mon",
		paused: true,
		ask: "skip tomorrow's brief?",
		asks: 1,
		reactions: 2,
		unread: 1,
	},
	{ id: "desk", name: "Desk", faces: [SANCHO, OCTO, ATLAS], excerpt: "Merged.", by: "Octo", time: "Sun" },
];

export const PR: PullRequest = {
	repo: "purrgrammer/banda",
	number: 34,
	title: "One word per thing: chat, source, poll, extension",
	state: "open",
	author: "bandarra",
	branch: "terminology",
	checks: { passed: 11, failed: 0, running: 0 },
	reviews: "Octo approved",
	added: 412,
	removed: 380,
};

export const ATTACHED: (FileUIPart & { id: string })[] = [
	{ id: "a1", type: "file", mediaType: "image/svg+xml", filename: "coast.jpg", url: PHOTO },
	{ id: "a2", type: "file", mediaType: "application/pdf", filename: "Booking terms.pdf", url: "#" },
	{ id: "a3", type: "file", mediaType: "video/mp4", filename: "street.mov", url: "#" },
];

export const VOICE = [
	{ text: "Can you find", startSecond: 0, endSecond: 0.8 },
	{ text: "a flight to Lisbon", startSecond: 0.8, endSecond: 1.9 },
	{ text: "for the long weekend,", startSecond: 1.9, endSecond: 3.1 },
	{ text: "morning, window seat?", startSecond: 3.1, endSecond: 4.6 },
];

export const REPLY_VOICE = [
	{ text: "Three flights fit.", startSecond: 0, endSecond: 1.2 },
	{ text: "The 9:15 is the one I'd take:", startSecond: 1.2, endSecond: 2.9 },
	{ text: "€214, a window seat left.", startSecond: 2.9, endSecond: 4.4 },
];

export const PROVIDERS = [
	{ id: "anthropic", name: "Anthropic", by: "sign-in" },
	{ id: "openai", name: "OpenAI", by: "sign-in" },
	{ id: "github-copilot", name: "GitHub Copilot", by: "sign-in" },
	{ id: "google", name: "Google", by: "key", keyUrl: "https://aistudio.google.com/apikey" },
	{ id: "openrouter", name: "OpenRouter", by: "key", note: "Use a key · many models" },
	{ id: "xai", name: "xAI", by: "key" },
] as const;

export const ROUTINES: readonly RoutineRowView[] = [
	{ id: "umbrella", name: "Umbrella check", when: "Weekdays at 9:00", waiting: "set up" },
	{
		id: "pr-watch",
		name: "PR watch",
		when: "Every weekday at 8:00",
		next: "Tomorrow 8:00",
		last: "Last ran today 08:00",
	},
	{
		id: "release",
		name: "Release notes",
		when: "Fridays at 17:00",
		next: "Fri 17:00",
		last: "Last ran Fri 09:00",
	},
	{ id: "deps", name: "Stale dependencies", when: "On the 1st of each month", next: "1 Dec", paused: true },
	{
		id: "pr-142",
		name: "PR 142 check",
		when: "Every 10 minutes",
		paused: true,
		ended: "PR #142 merged this morning.",
	},
];

/**
 * Mara's routines and watches while her Anthropic sign-in fails to renew, once it is called expired: the due run
 * waits, the watch looks on.
 */
export const SIGN_IN_ROUTINES: readonly RoutineRowView[] = [
	{
		id: "pr-watch",
		name: "PR watch",
		when: "Every weekday at 8:00",
		waits: { provider: "Anthropic", expired: true },
		last: "Last ran yesterday 08:00",
	},
	{ id: "deps", name: "Stale dependencies", when: "On the 1st of each month", next: "1 Dec", paused: true },
];
export const SIGN_IN_WATCHES: readonly WatchRowView[] = [
	{
		id: "banda-142",
		name: "purrgrammer/banda #142",
		service: "GitHub",
		until: "until merged",
		next: "today 09:40",
		saw: "Saw today 09:10: ana approved, lint failed",
		waits: { provider: "Anthropic", expired: true },
	},
];
/** The same in its first quarter of an hour, before the sign-in is called expired: banda still checks, nothing to press. */
const checking = <Row extends { readonly waits?: unknown }>(rows: readonly Row[]): readonly Row[] =>
	rows.map((row) => (row.waits === undefined ? row : { ...row, waits: { provider: "Anthropic" } }));
export const CHECKING_ROUTINES: readonly RoutineRowView[] = checking(SIGN_IN_ROUTINES);
export const CHECKING_WATCHES: readonly WatchRowView[] = checking(SIGN_IN_WATCHES);

/**
 * What the daemon says of a watch on a workflow run where GitHub lists no Actions tools: of a change no one can allow
 * (`refused`), and of one that stands (`why`).
 */
export const UNREADABLE = {
	refused:
		"GitHub, as you connected it, can't read a workflow run. Follow a pull request, issue or repository instead.",
	why: "GitHub, as you connected it, can't read a workflow run. Stop this watch, or follow a pull request, issue or repository instead.",
} as const;

/**
 * What Mara watches: a pull request until it merges, one waiting for the owner, one waiting that she did not ask for,
 * a change waiting that no one can allow, a shared one following what her own does, one it cannot reach, one that
 * reads nothing since its connection cannot read its kind, one behind (its
 * newest wake had a gap), one that paused itself at its wakes a day, one done, and one ended when its account was
 * switched off.
 */
export const WATCHES: readonly WatchRowView[] = [
	{
		id: "banda-142",
		name: "purrgrammer/banda #142",
		service: "GitHub",
		until: "until merged",
		next: "today 09:40",
		saw: "Saw today 09:10: ana approved, lint failed",
	},
	{ id: "banda-150", name: "purrgrammer/banda #150", service: "GitHub", until: "until closed", waiting: "set up" },
	// written into Mara's folder by a command or another agent, not by her own watch tool: nobody is said to ask
	{
		id: "mara/banda-151-0c1d2e3f4a5b",
		name: "purrgrammer/banda #151",
		service: "GitHub",
		until: "until merged",
		waiting: "set up",
		unasked: true,
	},
	// a change written into her folder that would make her watch on #ops-b follow another channel: both are named
	{
		id: "mara/slack-channel-0c1d2e3f4a5b6c7d8e9f0a1b",
		name: "#ops-b",
		service: "Slack",
		waiting: "change",
		unasked: true,
		retarget: { from: "#ops-b as U0MARA", to: "slack/C0TESTOPSC as U0MARA" },
	},
	// a change written into her folder that would follow what GitHub, as connected, cannot read: no one can allow it,
	// so the row says why and offers only Don't
	{
		id: "mara/banda-142-0c1d2e3f4a5b",
		name: "purrgrammer/banda #142",
		service: "GitHub",
		waiting: "change",
		unasked: true,
		retarget: { from: "purrgrammer/banda #142 as bandarra", to: "purrgrammer/banda · run 20 as bandarra" },
		unreadable: UNREADABLE.refused,
	},
	// a shared watch from before agents had folders and her own follow #142 as the same account: each wakes alone
	{
		id: "banda-142-shared",
		name: "purrgrammer/banda #142",
		service: "GitHub",
		until: "until merged",
		next: "today 09:40",
		twins: 1,
		shared: true,
	},
	{
		id: "banda-98",
		name: "purrgrammer/banda #98",
		service: "GitHub",
		until: "until merged or closed",
		next: "today 09:40",
		saw: "Can't reach GitHub since today 08:10: GitHub did not answer",
		failing: true,
	},
	{
		id: "banda-131",
		name: "purrgrammer/banda #131",
		service: "GitHub",
		until: "until merged",
		next: "today 09:40",
		saw: "Saw today 09:05: lint failed; some changes may be missing",
		behind: true,
	},
	{
		id: "banda-120",
		name: "purrgrammer/banda #120",
		service: "GitHub",
		until: "until merged",
		saw: "Paused itself: it woke 24 times today, the most it may",
		paused: true,
	},
	{
		id: "banda-77",
		name: "purrgrammer/banda #77",
		service: "GitHub",
		until: "until merged",
		saw: "Done Fri 17:02: merged",
		done: true,
	},
	{
		id: "banda-60",
		name: "purrgrammer/banda #60",
		service: "GitHub",
		until: "until merged",
		saw: "Ended today 08:55: GitHub as @bandarra was switched off for Mara",
		done: true,
		ended: true,
	},
	{
		id: "banda-55",
		name: "purrgrammer/banda #55",
		service: "GitHub",
		until: "until merged",
		saw: 'Stopped: You turned off "pull request read" for GitHub. Turn it back on in GitHub\'s details, under Connections.',
		stopped: true,
		failing: true,
	},
	// its account must sign in again (after an update moved GitHub's address, say): the owner's to renew, not a failure
	{
		id: "banda-50",
		name: "purrgrammer/banda #50",
		service: "GitHub",
		until: "until merged",
		next: "today 09:40",
		saw: staleWords("GitHub", "oauth"),
		stopped: true,
		failing: true,
	},
	// written before banda refused a kind its connection cannot read: it reads nothing, and says why
	{
		id: "banda-run-9",
		name: "purrgrammer/banda · run 9",
		service: "GitHub",
		saw: UNREADABLE.why,
		failing: true,
		unreadable: UNREADABLE.why,
	},
];

/** Mara's watch on #142 as the daemon sends it, which its detail opens on. */
export const WATCH_VIEW: WatchView = {
	id: "wq7mfx3k2pd",
	name: "banda-142",
	path: "agents/mara/watches/banda-142.md",
	accepted: {
		sha: "0".repeat(64),
		watch: {
			object: "https://github.com/purrgrammer/banda/pull/142",
			account: "bandarra",
			until: "merged",
			ask: "Tell me when it is approved or a check fails. A comment of my own is not news.",
		},
	},
	state: "active",
	agent: "mara",
	object: {
		key: "github/bandarra/pull_request:purrgrammer/banda#142",
		ref: "github:pull_request:purrgrammer/banda#142",
		name: "purrgrammer/banda #142",
		connection: "github",
		service: "GitHub",
		account: "bandarra",
		ends: ["merged", "closed"],
	},
};

/** Mara's watch on a contact, which nothing ends: its detail says so and its editor has no end to pick. */
export const WATCH_CONTACT_VIEW: WatchView = {
	id: "wc4hzr8n6ty",
	name: "ana-garcia",
	path: "agents/mara/watches/ana-garcia.md",
	accepted: {
		sha: "1".repeat(64),
		watch: {
			object: "contacts/pc111",
			account: "me@example.com",
			ask: "Keep Ana's details current in my notes when they change.",
		},
	},
	state: "active",
	agent: "mara",
	object: {
		key: "contacts/me@example.com/contact:contacts/pc111",
		ref: "contacts:contact:contacts/pc111",
		name: "pc111",
		connection: "contacts",
		service: "Google Contacts",
		account: "me@example.com",
		ends: [],
	},
};

export const ACCOUNTS = [
	{ id: "gh-bandarra", connection: "GitHub", login: "@bandarra", agents: ["Mara", "Octo"] },
	{ id: "gh-purrgrammer", connection: "GitHub", login: "@purrgrammer", agents: ["Octo"] },
] as const;

export const FACTS = [
	{ id: "m0000000000", text: "Prefers window seats and morning flights." },
	{ id: "m0000000001", text: "Budget for weekend trips: under €300 a person." },
	{ id: "m0000000002", text: "Sister Ana lives in Lisbon." },
	{ id: "m0000000003", text: "Writes in English; reads Spanish and Portuguese." },
];

export const PERMISSIONS = [
	{ what: "Comment on pull requests in purrgrammer/banda", scope: "Always" },
	{ what: "Book flights under €300", scope: "Until Sunday" },
];

export const ISSUE: Issue = {
	repo: "purrgrammer/banda",
	number: 41,
	title: "The panel loses the open file on reload",
	state: "open",
	author: "ana-k",
	labels: ["bug", "web"],
	comments: 3,
	assignee: "bandarra",
};

export const CHECK_RUN: CheckRun = {
	repo: "purrgrammer/banda",
	pr: 34,
	name: "test (node 26)",
	state: "failed",
	step: "npm test",
	took: "3m 12s",
	url: "https://github.com/purrgrammer/banda/actions/runs/9921/job/7781",
	log: [
		"FAIL test/routines.test.ts > a paused routine never fires",
		"  expected 0 runs, got 1",
		"    at test/routines.test.ts:88:21",
	],
};

export const DISCUSSION: Discussion = {
	repo: "purrgrammer/banda",
	number: 52,
	title: "How should a watch say what it saw while paused?",
	state: "open",
	category: "Q&A",
	comments: 4,
	url: "https://github.com/purrgrammer/banda/discussions/52",
};

export const REPOSITORY: Repository = {
	repo: "purrgrammer/banda",
	release: "v0.1.0-alpha.5",
	released: Date.UTC(2026, 10, 3, 9),
	commit: "feat: a check run is followed until it completes, a notification until read",
	sha: "67e9f63",
	committed: Date.UTC(2026, 10, 7, 18),
	pull: { number: 34, title: "Keep objects as data", author: "ana-k", state: "open" },
	issue: { number: 41, title: "The panel loses the open file on reload", author: "ana-k", state: "open" },
	url: "https://github.com/purrgrammer/banda",
};

const DEFINITIONS: { readonly [id: string]: { readonly scopes?: readonly string[]; readonly access?: unknown } } = {
	calendar,
	contacts,
	drive,
	github,
	gmail,
	slack,
};

/** The access a connection banda ships offers, from its definition; its default scopes stand for the required row. */
export function choicesOf(id: string | undefined): ScopeChoices | undefined {
	const definition = id === undefined ? undefined : DEFINITIONS[id];
	return scopeChoicesOf(definition?.access as Parameters<typeof scopeChoicesOf>[0], definition?.scopes);
}

export const SERVICES: readonly Service[] = [
	// two accounts, and access the owner chose: the tile offers to change it
	{
		id: "github",
		name: "GitHub",
		does: "Pull requests, issues, checks",
		accounts: ["@bandarra", "@purrgrammer"],
		choices: true,
	},
	// an account whose sign-in no longer fits: the tile says so, and signs in again
	{ id: "gmail", name: "Gmail", does: "Read and draft email", accounts: [], stale: ["you@example.com"] },
	// a server not reached
	{
		id: "vercel",
		name: "Vercel",
		does: "Deployments and logs",
		accounts: ["@bandarra"],
		problem: "The server did not answer",
	},
	{ id: "calendar", name: "Google Calendar", does: "Your days and invites", accounts: [] },
	// a search provider, connected with a key of the owner's
	{ id: "brave", name: "Brave Search", does: "Search the web with your own key", accounts: [] },
];

/** A provider's ways to sign in, as the app words them. */
export const SIGN_IN_WAYS = [
	{ id: "browser", label: "Sign in in the browser" },
	{ id: "copy_code", label: "Sign in with a code" },
] as const;

/**
 * Settings' providers, one of each state: in use, connected, two accounts of one provider, set from outside banda,
 * connecting, failed, by sign-in and by key.
 */
/** The owner's servers: Ollama on the computer banda runs on, and a hosted gateway that bills per token, whose check failed. */
export const CUSTOM_PROVIDERS: readonly import("../areas/custom-providers.ts").CustomProviderView[] = [
	{
		id: "custom-ollama",
		name: "Ollama",
		kind: "ollama",
		baseUrl: "http://localhost:11434/v1",
		destination: { place: "computer", host: "localhost:11434", secure: false, url: "http://localhost:11434/v1" },
		key: "none",
		billing: "none",
		models: [
			{
				id: "qwen3:8b",
				images: false,
				reasoning: true,
				contextWindow: 40_960,
				maxTokens: 8192,
				source: { listed: true, limits: "owner" },
			},
		],
		tiers: { quick: "qwen3:8b", balanced: "qwen3:8b", deep: "qwen3:8b" },
		using: true,
		checked: { ok: true, at: 0, model: "qwen3:8b", ms: 412, reply: "OK" },
	},
	{
		id: "custom-team-gateway",
		name: "Team gateway",
		kind: "anthropic",
		baseUrl: "https://llm.example.com",
		destination: { place: "internet", host: "llm.example.com", secure: true, url: "https://llm.example.com" },
		key: "stored",
		billing: "rates",
		models: [
			{
				id: "relay-fast",
				images: false,
				reasoning: false,
				contextWindow: 128_000,
				maxTokens: 8192,
				cost: { input: 0.2, output: 0.8 },
				source: { listed: true, limits: "server" },
			},
		],
		tiers: { quick: "relay-fast", balanced: "relay-fast", deep: "relay-fast" },
		using: false,
		checked: {
			ok: false,
			at: 0,
			model: "relay-fast",
			failure: "auth",
			status: 401,
			detail: '401: {"message":"Incorrect API key provided: Bearer [key]"}',
		},
	},
];

/** What an Ollama server listed: a model with its context, one that reads images, one pi-ai's catalog also names, one embedding. */
export const SERVER_LISTING: import("../areas/custom-providers.ts").ListingView = {
	ok: true,
	routes: ["GET /api/tags", "POST /api/show"],
	models: [
		{ id: "qwen3:8b", contextWindow: 40_960, images: false },
		{ id: "llava:7b", contextWindow: 4096, images: true },
		{
			id: "Qwen/Qwen3-8B",
			catalog: {
				ref: "huggingface/Qwen/Qwen3-8B",
				provider: "Hugging Face",
				contextWindow: 40_960,
				maxTokens: 32_768,
				images: false,
				reasoning: true,
			},
		},
		{ id: "nomic-embed-text", images: false, chats: false },
	],
};

/** Every provider, as Add a provider lists them: a few of pi-ai's, each way of signing in. */
export const ADD_PROVIDERS: readonly import("../areas/tiers.ts").ProviderView[] = [
	{
		id: "anthropic",
		name: "Anthropic",
		apiKey: true,
		oauth: true,
		models: 17,
		presets: true,
		accounts: [{ id: "anthropic", label: "Anthropic", connected: true, connecting: false }],
	},
	{
		id: "openai",
		name: "OpenAI",
		apiKey: true,
		oauth: true,
		models: 42,
		presets: true,
		accounts: [{ id: "openai", label: "OpenAI", connected: false, connecting: false }],
	},
	{
		id: "cloudflare-ai-gateway",
		name: "Cloudflare AI Gateway",
		apiKey: true,
		oauth: false,
		models: 58,
		presets: false,
		form: {
			note: "AI Gateway runs under your Cloudflare account: banda needs an API token, the account's id and the gateway's.",
			methods: [
				{
					label: "API token",
					note: "Kept on the computer banda runs on, with the account and gateway ids.",
					fields: [
						{ id: "key", label: "Cloudflare API token", secret: true, placeholder: "Paste it" },
						{ id: "account", label: "Account ID", placeholder: "32 hex characters" },
						{ id: "gateway", label: "Gateway ID" },
					],
				},
			],
		},
		accounts: [{ id: "cloudflare-ai-gateway", label: "Cloudflare AI Gateway", connected: false, connecting: false }],
	},
	{
		id: "together",
		name: "Together",
		apiKey: true,
		oauth: false,
		models: 15,
		presets: false,
		accounts: [{ id: "together", label: "Together", connected: true, connecting: false }],
	},
	{
		id: "radius",
		name: "Radius",
		apiKey: true,
		oauth: true,
		models: 32,
		presets: false,
		refresh: true,
		accounts: [{ id: "radius", label: "Radius", connected: false, connecting: false }],
	},
];

/** A catalog as pi-ai has it, for a provider without banda's preset. */
export const TOGETHER_CATALOG: import("../areas/custom-providers.ts").ModelsListView = {
	source: "catalog",
	models: [
		{
			id: "Qwen/Qwen3-235B-A22B",
			name: "Qwen3 235B",
			contextWindow: 262_144,
			maxTokens: 32_768,
			images: false,
			reasoning: true,
			cost: { input: 0.2, output: 0.6 },
		},
		{
			id: "meta-llama/Llama-4-Maverick",
			name: "Llama 4 Maverick",
			contextWindow: 1_048_576,
			maxTokens: 16_384,
			images: true,
			reasoning: false,
			cost: { input: 0.27, output: 0.85 },
		},
		{
			id: "deepseek-ai/DeepSeek-V4",
			name: "DeepSeek V4",
			contextWindow: 131_072,
			maxTokens: 32_768,
			images: false,
			reasoning: true,
			cost: { input: 0, output: 0 },
		},
	],
};

/** Two sign-ins that stopped renewing (`expired`, since when): the one in use, and another account of the same provider. */
export const EXPIRED_PROVIDERS: readonly import("../chat/Settings.tsx").ProviderRow[] = [
	{
		id: "anthropic",
		name: "Anthropic",
		provider: "anthropic",
		label: "Personal",
		by: "sign-in",
		connected: true,
		signedIn: true,
		expired: new Date().setHours(3, 10, 0, 0),
	},
	{
		id: "anthropic@work",
		name: "Anthropic",
		provider: "anthropic",
		label: "Work",
		by: "sign-in",
		connected: true,
		signedIn: true,
		expired: new Date().setHours(3, 25, 0, 0) - 86_400_000,
	},
	{ id: "openai", name: "OpenAI", by: "sign-in", connected: true, signedIn: true },
];

export const SETTINGS_PROVIDERS: readonly import("../chat/Settings.tsx").ProviderRow[] = [
	{ id: "anthropic", name: "Anthropic", provider: "anthropic", label: "Personal", by: "sign-in", connected: true },
	{ id: "anthropic@work", name: "Anthropic", provider: "anthropic", label: "Work", by: "sign-in", connected: true },
	{ id: "openai", name: "OpenAI", by: "sign-in", connected: true },
	// a key from around the daemon: usable, never tried, and not ours to forget, so it offers to connect over it
	{
		id: "xai",
		name: "xAI",
		by: "sign-in",
		connected: true,
		ambient: true,
		source: "XAI_API_KEY",
	},
	{
		id: "github-copilot",
		name: "GitHub Copilot",
		by: "sign-in",
		connected: false,
		connecting: true,
		asks: true,
		ways: SIGN_IN_WAYS,
		way: "browser",
	},
	{ id: "google", name: "Google", by: "key", connected: false, error: "the key was refused" },
	{ id: "mistral", name: "Mistral", by: "key", connected: false },
	{ id: "groq", name: "Groq", by: "key", connected: false },
];

export const SETTINGS: import("../chat/Settings.tsx").SettingsData = {
	provider: { id: "anthropic", name: "Anthropic" },
	models: { quick: "Claude Haiku 5.5", balanced: "Claude Sonnet 5.5", deep: "Claude Opus 5.5" },
	connections: [
		{ id: "github", service: "GitHub", logins: ACCOUNTS.map((one) => one.login), agents: ["Mara", "Octo"] },
		{ id: "fetch", service: "Fetch", logins: [], agents: ["Mara"] },
		{ id: "gmail", service: "Gmail", logins: ["you@example.com"], agents: [], stale: true },
		{ id: "brave", service: "Brave Search", logins: [], agents: [] },
	],
	archived: [],
	theme: "system",
	paused: false,
	notify: "off",
	computer: { state: "up", box: "container", network: "guarded", browser: { state: "ready" } },
	signedIn: [{ agent: { ...MARA, id: "mara" }, site: "renfe.com", when: "2 Nov" }],
	builds: { app: "0.2.0 (4f2a9c1)", daemon: "0.2.0" },
	search: {
		provider: "duckduckgo",
		options: [{ id: "duckduckgo", name: "DuckDuckGo" }],
		connect: [{ id: "brave", name: "Brave Search" }],
	},
};

/** The same watch while its account must sign in again: its detail says so, in Connections' sentence. */
export const WATCH_SIGN_IN_VIEW: WatchView = {
	...WATCH_VIEW,
	state: "failing",
	failed: {
		at: WATCH_VIEW.looked ?? 0,
		since: WATCH_VIEW.looked ?? 0,
		stale: true,
		why: staleWords("GitHub", "oauth"),
	},
};
