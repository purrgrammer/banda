/**
 * A provider whose sign-in the daemon calls expired, in an agent's chat (DESIGN.md "The app"): one line at the chat's
 * foot, a reply that failed at it saying the same with Sign in again, and one notification per provider and outage.
 * Each is drawn from the daemon's view of the chat (`ChatRow.waits`) and of the reply (`Item.signIn`) alone.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MODEL_REMEDY, MODEL_WORDS } from "../../../src/core/model-words.ts";
import type { ChatRow, Item } from "../../../src/server/api.ts";
import { FeedView } from "../app/Feed.tsx";
import { signInNotices } from "../app/notify.ts";
import { view } from "../lib/chat.ts";
import { SignInNotice } from "./SignInNotice.tsx";

// the request module reads the page's address for its token as it loads
vi.hoisted(() => {
	Object.assign(globalThis, { location: { hash: "#token=t", pathname: "/", search: "" } });
	Object.assign(globalThis, { history: { replaceState: () => {} }, addEventListener: () => {} });
});

const MARA = { id: "mara", name: "Mara", face: { definition: {}, color: "#000" } } as never;
const IDLE = { busy: false, running: [], thinking: false };
const SENTENCE = "Mara can't answer: your Anthropic sign-in expired";
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
const EXPIRED = { provider: "Anthropic", onSignIn: () => {} };

const asked: Item = { id: 1, role: "user", text: "What's on tomorrow?", at: 1 } as Item;
/** A reply that failed, at its provider's sign-in or not, in the daemon's words. */
const failed = (id: number, signIn: boolean): Item =>
	({
		id,
		role: "assistant",
		text: "",
		error: signIn ? `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}` : MODEL_WORDS.busy,
		...(signIn ? { signIn: true } : {}),
		at: id,
	}) as Item;
const feed = (items: readonly Item[], signIn?: typeof EXPIRED) =>
	text(
		renderToStaticMarkup(
			createElement(FeedView, {
				chat: 1,
				who: MARA,
				segments: view(items, [], IDLE),
				compact: false,
				onTryAgain: () => {},
				signIn,
			}),
		),
	);

describe("a sign-in that expired, in the chat", () => {
	it("says at the foot who can't answer and why, with Sign in again; nothing while it is not expired", () => {
		const shown = text(renderToStaticMarkup(createElement(SignInNotice, { agent: "Mara", signIn: EXPIRED })));
		expect(shown).toBe(`${SENTENCE}·Sign in again`);
		expect(text(renderToStaticMarkup(createElement(SignInNotice, { agent: "Mara", signIn: undefined })))).toBe("");
	});

	it("a reply that failed at it says the same, Sign in again in place of Try again", () => {
		const shown = feed([asked, failed(2, true)], EXPIRED);
		expect(shown).toContain(`${SENTENCE}·Sign in again`);
		expect(shown).not.toContain("Try again");
		expect(shown).not.toContain("Couldn't get a reply");
	});

	it("while banda is still checking, or once it renews, the reply reads as any failure, with Try again", () => {
		const shown = feed([asked, failed(2, true)]);
		expect(shown).toContain(`Couldn't get a reply: ${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}·Try again`);
		expect(shown).not.toContain("can't answer");
	});

	it("a reply that failed for another reason is not said to be the sign-in, though the sign-in expired since", () => {
		const shown = feed([asked, failed(2, false)], EXPIRED);
		expect(shown).toContain(`Couldn't get a reply: ${MODEL_WORDS.busy}·Try again`);
		expect(shown).not.toContain("can't answer");
	});
});

describe("the notification for a sign-in that expired", () => {
	const row = (waits?: ChatRow["waits"]) => ({ ...(waits === undefined ? {} : { waits }) });
	const anthropic = row({ provider: "Anthropic", expired: true });

	it("is one per provider and outage, however many chats think with it, and none on the first look", () => {
		// the first look only learns: what was expired already is not news
		const first = signInNotices(undefined, [anthropic]);
		expect(first.notify).toEqual([]);
		// a provider still checked says nothing; called expired, it is said once, for two chats alike
		const checking = signInNotices(new Set(), [row({ provider: "Anthropic" }), row()]);
		expect(checking.notify).toEqual([]);
		const expired = signInNotices(checking.expired, [anthropic, anthropic, row()]);
		expect(expired.notify).toEqual(["Anthropic"]);
		// pushed again, it is the same outage: nothing more
		const again = signInNotices(expired.expired, [anthropic, anthropic]);
		expect(again.notify).toEqual([]);
		// another provider is its own; renewed, then expired again, is another outage
		const other = signInNotices(again.expired, [anthropic, row({ provider: "OpenAI", expired: true })]);
		expect(other.notify).toEqual(["OpenAI"]);
		const renewed = signInNotices(other.expired, [row()]);
		expect(renewed.notify).toEqual([]);
		expect(signInNotices(renewed.expired, [anthropic]).notify).toEqual(["Anthropic"]);
	});
});
