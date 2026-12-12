/**
 * A provider whose sign-in the daemon calls expired, in an agent's chat (DESIGN.md "The app"): one line at the chat's
 * foot, a reply that failed at it saying the same with Sign in again, and one notification per provider and outage.
 * Each is drawn from the daemon's view of the chat (`ChatRow.waits`) and of the reply (`Item.signIn`) alone.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MODEL_REMEDY, MODEL_WORDS } from "../../../src/core/model-words.ts";
import type { Item } from "../../../src/server/api.ts";
import { signInOf } from "../app/AgentChat.tsx";
import { FeedView } from "../app/Feed.tsx";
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
const OUTAGE = { provider: "anthropic", since: 1000 };
const EXPIRED = { provider: "Anthropic", outage: OUTAGE, onSignIn: () => {} };

const asked: Item = { id: 1, role: "user", text: "What's on tomorrow?", at: 1 } as Item;
/** A reply that failed, in a sign-in outage or not, in the daemon's words. */
const failed = (id: number, signIn: typeof OUTAGE | undefined): Item =>
	({
		id,
		role: "assistant",
		text: "",
		error: signIn !== undefined ? `${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}` : MODEL_WORDS.busy,
		...(signIn === undefined ? {} : { signIn }),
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

	it("is said only once the daemon calls it expired, never while it is still checking", () => {
		const onSignIn = () => {};
		expect(signInOf({ provider: "Anthropic", expired: true, outage: OUTAGE }, onSignIn)).toEqual({
			provider: "Anthropic",
			outage: OUTAGE,
			onSignIn,
		});
		expect(signInOf({ provider: "Anthropic" }, onSignIn)).toBeUndefined();
		expect(signInOf(undefined, onSignIn)).toBeUndefined();
		expect(signInOf({ provider: "Anthropic", expired: true, outage: OUTAGE }, undefined)).toBeUndefined();
	});

	it("a reply that failed in that same outage says the same, Sign in again in place of Try again", () => {
		const shown = feed([asked, failed(2, OUTAGE)], EXPIRED);
		expect(shown).toContain(`${SENTENCE}·Sign in again`);
		expect(shown).not.toContain("Try again");
		expect(shown).not.toContain("Couldn't get a reply");
	});

	it("while banda is still checking, or once it renews, the reply reads as any failure, with Try again", () => {
		const shown = feed([asked, failed(2, OUTAGE)]);
		expect(shown).toContain(`Couldn't get a reply: ${MODEL_WORDS.signIn} ${MODEL_REMEDY.signIn}·Try again`);
		expect(shown).not.toContain("can't answer");
	});

	it("a reply that failed in a past outage, or at another provider, reads as any failure in today's", () => {
		for (const then of [
			{ provider: "anthropic", since: 1 },
			{ provider: "openai", since: OUTAGE.since },
		]) {
			const shown = feed([asked, failed(2, then)], EXPIRED);
			expect(shown, JSON.stringify(then)).toContain(`Couldn't get a reply: ${MODEL_WORDS.signIn}`);
			expect(shown, JSON.stringify(then)).toContain("Try again");
			expect(shown, JSON.stringify(then)).not.toContain("can't answer");
			expect(shown, JSON.stringify(then)).not.toContain("·Sign in again");
		}
	});

	it("a reply that failed for another reason is not said to be the sign-in, though the sign-in expired since", () => {
		const shown = feed([asked, failed(2, undefined)], EXPIRED);
		expect(shown).toContain(`Couldn't get a reply: ${MODEL_WORDS.busy}·Try again`);
		expect(shown).not.toContain("can't answer");
	});
});
