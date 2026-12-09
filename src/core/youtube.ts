/**
 * A YouTube video read as its transcript (DESIGN.md "The box", Network; docs/web.md): what `web_fetch` gives back for
 * a video's address, since the page itself says nothing without scripts.
 *
 * It asks YouTube's own player API (Innertube) which caption tracks the video has, as YouTube's Android app does,
 * picks one, and reads it. The first request is a POST, which the box's proxy would hold as a write, so this runs in
 * the daemon over its public fetch: https to a public address, no cookie, no sign-in, no key, naming banda. The
 * track's address is YouTube's answer, so it is read only when it is YouTube's own captions endpoint. What comes back
 * is foreign content; the caller frames it. A video YouTube will not serve (no captions, unavailable, private,
 * age-restricted, an address it takes for automated, an empty answer) is said for what it is: nothing is ever made
 * up in a transcript's place.
 */
import { decodeEntities } from "./html-text.ts";
import type { PublicFetch } from "./public-fetch.ts";
import { BANDA_VERSION } from "./version.ts";

/** The host both requests reach, for the activity's line. */
export const YOUTUBE_HOST = "www.youtube.com";
const PLAYER = `https://${YOUTUBE_HOST}/youtubei/v1/player?prettyPrint=false`;
/** The one path a caption track is read from. */
const TIMEDTEXT_PATH = "/api/timedtext";

/**
 * The Android app's version the player is asked as. YouTube serves caption tracks that can be read without a proof
 * of origin token only to some clients, this one among them (its web client's tracks answer with nothing), and it
 * stops answering versions it has retired: when every video starts failing with "its API may have changed", this is
 * the constant to raise, to a version of the YouTube Android app then current. Last checked live 2026-12-09.
 */
export const ANDROID_CLIENT_VERSION = "20.10.38";

/** How long one request may take, and the most read of the player's answer and of a track. */
const REQUEST_MS = 20_000;
const MAX_PLAYER_BYTES = 2 * 1024 * 1024;
const MAX_TRACK_BYTES = 8 * 1024 * 1024;
/** About how far apart the transcript's time marks are. */
export const MARK_EVERY_MS = 30_000;
/** The language read when none is asked for and the owner's is not known. */
export const DEFAULT_LANGUAGE = "en";

const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LANGUAGE = /^[A-Za-z0-9]{1,8}(-[A-Za-z0-9]{1,8}){0,3}$/;

export type Video = {
	readonly id: string;
	/** The captions' language the address asks for (`hl`, or a player's `cc_lang_pref`), when it names one. */
	readonly language?: string;
};

/**
 * The video `url` is the address of, or undefined when it is not one: `youtube.com/watch?v=`, `youtu.be/<id>`,
 * `/shorts/<id>` and `/embed/<id>`, on `www.` and `m.` too. Any other YouTube page (a channel, a playlist, a search)
 * is no video, and is read as the page it is.
 */
export function youtubeVideo(url: URL): Video | undefined {
	if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
	if (url.port !== "" || url.username !== "" || url.password !== "") return undefined;
	const host = url.hostname.toLowerCase().replace(/\.$/, "");
	const parts = url.pathname.split("/").filter((part) => part !== "");
	let id: string | undefined | null;
	if (host === "youtu.be") id = parts.length === 1 ? parts[0] : undefined;
	else if (!HOSTS.has(host)) return undefined;
	else if (parts.length === 1 && parts[0] === "watch") id = url.searchParams.get("v");
	else if (parts.length === 2 && (parts[0] === "shorts" || parts[0] === "embed")) id = parts[1];
	if (id === undefined || id === null || !VIDEO_ID.test(id)) return undefined;
	const asked = url.searchParams.get("cc_lang_pref") ?? url.searchParams.get("hl");
	return asked !== null && LANGUAGE.test(asked) ? { id, language: asked } : { id };
}

/** The address a video is watched at. */
export const watchAddress = (id: string) => `https://${YOUTUBE_HOST}/watch?v=${id}`;

/** One caption track of a video: its language as YouTube codes it, and whether YouTube generated it from the sound. */
export type Track = {
	readonly language: string;
	readonly generated: boolean;
	readonly url: string;
};

/** One caption: when it starts, in milliseconds, and what it says, as one line. */
export type Cue = { readonly at: number; readonly text: string };

export type Transcript =
	| {
			readonly title?: string;
			readonly channel?: string;
			/** The track read, and every track the video has, in YouTube's order. */
			readonly track: Track;
			readonly tracks: readonly Track[];
			readonly cues: readonly Cue[];
	  }
	| {
			readonly failed: string;
			/** YouTube's own words for why, when it gave some: foreign text, which the caller frames as data. */
			readonly quoted?: string;
	  };

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const string = (value: unknown) => (typeof value === "string" ? value : undefined);
const unserved = (why: string) => ({ failed: `YouTube did not serve the transcript: ${why}` });

/** The primary language of a code: `es` of `es-419`. */
const primary = (code: string) => (code.split("-")[0] ?? code).toLowerCase();

/**
 * The track to read: for each language wanted, in order, one a person wrote before one YouTube generated, the exact
 * code before another of the same language (`es-419` for `es`); and when the video has none of them, its first
 * written track, else its first. Undefined only when it has no track.
 */
export function pickTrack(tracks: readonly Track[], wanted: readonly string[]): Track | undefined {
	for (const language of wanted) {
		const code = language.toLowerCase();
		for (const generated of [false, true]) {
			const among = tracks.filter((track) => track.generated === generated);
			const found =
				among.find((track) => track.language.toLowerCase() === code) ??
				among.find((track) => primary(track.language) === primary(code));
			if (found !== undefined) return found;
		}
	}
	return tracks.find((track) => !track.generated) ?? tracks[0];
}

/** The caption tracks a player's answer lists: only ones at YouTube's own captions endpoint, over https. */
function tracksOf(player: Record<string, unknown>): Track[] {
	const listed = record(record(player.captions).playerCaptionsTracklistRenderer).captionTracks;
	if (!Array.isArray(listed)) return [];
	return listed.flatMap((each): Track[] => {
		const track = record(each);
		const language = string(track.languageCode);
		const base = string(track.baseUrl);
		if (language === undefined || !LANGUAGE.test(language) || base === undefined) return [];
		let url: URL;
		try {
			url = new URL(base);
		} catch {
			return [];
		}
		if (url.protocol !== "https:" || url.host !== YOUTUBE_HOST || url.pathname !== TIMEDTEXT_PATH) return [];
		if (url.username !== "" || url.password !== "") return [];
		return [{ language, generated: track.kind === "asr", url: url.href }];
	});
}

/** Why a player's answer plays no video, in banda's words (with YouTube's, to be framed); undefined when it plays. */
function unplayable(player: Record<string, unknown>): { failed: string; quoted?: string } | undefined {
	const playability = record(player.playabilityStatus);
	const status = string(playability.status);
	if (status === "OK") return undefined;
	if (status === undefined) return unserved("its player answered something unexpected; its API may have changed");
	const reason = oneLine(string(playability.reason) ?? "").slice(0, 200);
	if (/not a bot|unusual traffic/i.test(reason))
		return unserved(
			"it asked for a sign-in to confirm this is not a bot, as it does to an address it takes for automated. " +
				"Try again later, or tell the owner you could not read it",
		);
	if (/private/i.test(reason)) return { failed: "the video is private" };
	if (
		status === "LOGIN_REQUIRED" &&
		(playability.desktopLegacyAgeGateReason !== undefined || /\bage\b|inappropriate/i.test(reason))
	)
		return {
			failed:
				"the video is age-restricted: YouTube serves it only to a signed-in account, and web_fetch never signs in",
		};
	if (status === "LOGIN_REQUIRED")
		return { failed: "YouTube serves this video only to a signed-in account, and web_fetch never signs in" };
	return reason === ""
		? { failed: "the video is not available" }
		: { failed: "the video is not available", quoted: reason };
}

/**
 * Every `<tag …>…</tag>` of `xml`, in order: its attributes as written and what is inside. One pass, no backtracking.
 * Undefined when one is never closed or holds another of its kind: a document that is not what it says it is.
 */
function elements(xml: string, tag: string): { attrs: string; inner: string }[] | undefined {
	const found: { attrs: string; inner: string }[] = [];
	const open = `<${tag}`;
	const close = `</${tag}>`;
	const opens = (at: number) => {
		const after = xml.charAt(at + open.length);
		return after === ">" || after === "/" || /\s/.test(after);
	};
	let at = 0;
	for (;;) {
		const start = xml.indexOf(open, at);
		if (start < 0) return found;
		at = start + open.length;
		if (!opens(start)) continue;
		const end = xml.indexOf(">", start);
		if (end < 0) return undefined;
		at = end + 1;
		if (xml.charAt(end - 1) === "/") continue;
		const stop = xml.indexOf(close, at);
		if (stop < 0) return undefined;
		const inner = xml.slice(at, stop);
		for (let nested = inner.indexOf(open); nested >= 0; nested = inner.indexOf(open, nested + open.length))
			if (opens(at + nested)) return undefined;
		found.push({ attrs: xml.slice(start + open.length, end), inner });
		at = stop + close.length;
	}
}

const attribute = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
/**
 * What a caption's markup says: tags gone, references decoded, one line. A tag holds no `<`, so each is matched from
 * its last `<` and the time stays linear in the caption, however many `<` are never closed.
 */
const said = (inner: string) => oneLine(decodeEntities(inner.replace(/<[^<>]*>/g, "")));

/**
 * A caption track as cues, in any of the shapes YouTube serves one: `<timedtext format="3">` (`<p t d>`, in
 * milliseconds, a generated track's words in `<s>`), the older `<transcript>` (`<text start dur>`, in seconds, its
 * references encoded twice) and json3 (`events[].segs[].utf8`). Undefined when it is none of them, is cut short, or
 * its markup is broken.
 */
export function parseTimedText(body: string): Cue[] | undefined {
	const text = body.trim();
	const cues: Cue[] = [];
	const add = (at: number, line: string) => {
		if (Number.isFinite(at) && at >= 0 && line !== "") cues.push({ at, text: line });
	};
	if (text.startsWith("{")) {
		let events: unknown;
		try {
			events = record(JSON.parse(text)).events;
		} catch {
			return undefined;
		}
		if (!Array.isArray(events)) return undefined;
		for (const each of events) {
			const event = record(each);
			const segs = Array.isArray(event.segs) ? event.segs : [];
			add(Number(event.tStartMs), oneLine(segs.map((seg) => string(record(seg).utf8) ?? "").join("")));
		}
	} else if (text.includes("<timedtext") && text.endsWith("</timedtext>")) {
		const captions = elements(text, "p");
		if (captions === undefined) return undefined;
		for (const p of captions) add(Number(attribute(p.attrs, "t")), said(p.inner));
	} else if (text.includes("<transcript") && text.endsWith("</transcript>")) {
		const captions = elements(text, "text");
		if (captions === undefined) return undefined;
		for (const line of captions)
			add(Math.round(Number(attribute(line.attrs, "start")) * 1000), oneLine(decodeEntities(said(line.inner))));
	} else return undefined;
	return cues.sort((a, b) => a.at - b.at);
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * The cues as text: lines of what was said, each opening with the time it starts at, `[mm:ss]` (`[h:mm:ss]` when the
 * video runs an hour or more), a new line about every `every` milliseconds.
 */
export function transcriptText(cues: readonly Cue[], every = MARK_EVERY_MS): string {
	const hours = (cues.at(-1)?.at ?? 0) >= 3_600_000;
	const stamp = (ms: number) => {
		const seconds = Math.floor(ms / 1000);
		const rest = `${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
		return hours
			? `[${Math.floor(seconds / 3600)}:${rest}]`
			: `[${two(Math.floor(seconds / 60))}:${two(seconds % 60)}]`;
	};
	const lines: string[][] = [];
	let mark = Number.NEGATIVE_INFINITY;
	for (const cue of cues) {
		if (cue.at - mark >= every) {
			mark = cue.at;
			lines.push([stamp(cue.at)]);
		}
		lines.at(-1)?.push(cue.text);
	}
	return lines.map((line) => line.join(" ")).join("\n");
}

export type ReadOptions = {
	readonly fetch: PublicFetch;
	/** The languages wanted, most wanted first; `DEFAULT_LANGUAGE` is tried after them. */
	readonly languages?: readonly string[];
	/** `youtube` before each request leaves, `youtube:answered` once it was answered. */
	readonly fault?: (point: string) => void;
	readonly signal?: AbortSignal;
};

/** One request to YouTube, its body read whole: the answer, or why there was none. */
async function ask(
	options: ReadOptions,
	url: string,
	init: Parameters<PublicFetch>[1],
): Promise<{ status: number; body: string } | { failed: string }> {
	const fault = options.fault ?? (() => {});
	fault("youtube");
	let answer: { status: number; body: string } | { failed: string };
	try {
		const response = await options.fetch(url, {
			...init,
			headers: { ...init?.headers, "user-agent": `banda/${BANDA_VERSION}`, "accept-language": "en" },
			timeoutMs: REQUEST_MS,
			...(options.signal === undefined ? {} : { signal: options.signal }),
		});
		answer = { status: response.status, body: await response.text() };
	} catch (error) {
		answer = unserved(oneLine(error instanceof Error ? error.message : String(error)).slice(0, 300));
	}
	fault("youtube:answered");
	return answer;
}

/**
 * The transcript of the video `id`: the player asked for its tracks, one picked (`pickTrack`), read and parsed. Two
 * requests at most, both to `YOUTUBE_HOST`; it never throws for what YouTube answered, and says why when there is no
 * transcript to give.
 */
export async function readTranscript(id: string, options: ReadOptions): Promise<Transcript> {
	const asked = await ask(options, PLAYER, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			context: {
				client: { clientName: "ANDROID", clientVersion: ANDROID_CLIENT_VERSION, androidSdkVersion: 30, hl: "en" },
			},
			videoId: id,
		}),
		maxBytes: MAX_PLAYER_BYTES,
	});
	if ("failed" in asked) return asked;
	if (asked.status === 429 || asked.status === 403)
		return unserved(
			`HTTP ${asked.status}, as it answers an address it takes for automated. Try again later, or tell the owner ` +
				"you could not read it",
		);
	let player: Record<string, unknown>;
	try {
		player = record(JSON.parse(asked.body));
	} catch {
		player = {};
	}
	if (asked.status !== 200 || Object.keys(player).length === 0)
		return unserved(`its player answered something unexpected (HTTP ${asked.status}); its API may have changed`);
	// an answer about another video is never read as this one's
	const details = record(player.videoDetails);
	const answered = string(details.videoId);
	if (answered !== undefined && answered !== id)
		return unserved("its player answered for another video than the one asked; its API may have changed");
	const why = unplayable(player);
	if (why !== undefined) return why;
	const tracks = tracksOf(player);
	const track = pickTrack(tracks, [...(options.languages ?? []), DEFAULT_LANGUAGE]);
	if (track === undefined) return { failed: "the video has no captions, so there is no transcript to read" };
	const read = await ask(options, track.url, { maxBytes: MAX_TRACK_BYTES });
	if ("failed" in read) return read;
	if (read.status !== 200) return unserved(`HTTP ${read.status} for its captions`);
	if (read.body.trim() === "") return unserved("its answer for the captions was empty");
	const cues = parseTimedText(read.body);
	if (cues === undefined) return unserved("its answer was not captions banda can read; its format may have changed");
	if (cues.length === 0) return { failed: "the video's captions are empty, so there is no transcript to read" };
	const title = oneLine(string(details.title) ?? "").slice(0, 300);
	const channel = oneLine(string(details.author) ?? "").slice(0, 200);
	return {
		...(title === "" ? {} : { title }),
		...(channel === "" ? {} : { channel }),
		track,
		tracks,
		cues,
	};
}
