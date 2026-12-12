/**
 * The notification for a sign-in that expired (DESIGN.md "The app"): one per outage, a provider and since when its
 * renewal failed, however many chats think with it; said by a device that first looks after it expired; never again
 * after a reload; not while banda is in front. The device's memory of what it said is localStorage, a few keys.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL_REMEDY } from "../../../src/core/model-words.ts";
import type { ChatRow } from "../../../src/server/api.ts";

const kept = new Map<string, string>();
const shown: { title: string; options: NotificationOptions }[] = [];
const page = { visibilityState: "hidden", hasFocus: () => false };
/** The notifications made, to click, and what a click did. */
const notices: { onclick: (() => void) | undefined }[] = [];
const done: string[] = [];
Object.assign(globalThis, {
	localStorage: {
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => void kept.set(key, value),
		removeItem: (key: string) => void kept.delete(key),
	},
	document: page,
	Notification: class {
		onclick: (() => void) | undefined;
		constructor(title: string, options: NotificationOptions) {
			shown.push({ title, options });
			notices.push(this);
		}
		close() {
			done.push("closed");
		}
	},
	window: { focus: () => done.push("focused") },
});

/** The notify module as a page that just (re)loaded finds it. */
const loaded = async () => {
	vi.resetModules();
	return (await import("./notify.ts")).noticeSignIns;
};
const row = (waits?: ChatRow["waits"]) => ({ ...(waits === undefined ? {} : { waits }) });
const expired = (provider: string, id: string, since: number) =>
	row({ provider, expired: true, outage: { provider: id, since } });
const anthropic = expired("Anthropic", "anthropic", 1000);
const open = () => {};

beforeEach(() => {
	kept.clear();
	shown.length = 0;
	notices.length = 0;
	done.length = 0;
	page.visibilityState = "hidden";
	page.hasFocus = () => false;
});

describe("the notification for a sign-in that expired", () => {
	it("is one per outage, however many chats think with it, with the fix; none while still checking", async () => {
		const notice = await loaded();
		notice([row({ provider: "Anthropic" }), row()], true, open);
		expect(shown).toEqual([]);
		notice([anthropic, anthropic, row()], true, open);
		expect(shown).toEqual([
			{ title: "Your Anthropic sign-in expired", options: { body: MODEL_REMEDY.signIn, tag: "sign-in:Anthropic" } },
		]);
		// pushed again, it is the same outage: nothing more
		notice([anthropic, anthropic], true, open);
		expect(shown).toHaveLength(1);
		// another provider is its own
		notice([anthropic, expired("OpenAI", "openai", 1000)], true, open);
		expect(shown.map(({ title }) => title)).toEqual(["Your Anthropic sign-in expired", "Your OpenAI sign-in expired"]);
	});

	it("opens banda where the owner signs in again when clicked, and goes", async () => {
		(await loaded())([anthropic], true, () => done.push("opened"));
		notices[0]?.onclick?.();
		expect(done).toEqual(["focused", "opened", "closed"]);
	});

	it("says a second outage of the same provider, once it renewed and expired again", async () => {
		const notice = await loaded();
		notice([anthropic], true, open);
		notice([row()], true, open);
		notice([expired("Anthropic", "anthropic", 9000)], true, open);
		expect(shown).toHaveLength(2);
	});

	it("is said by a device that first looks after it expired, and not again once it reloads", async () => {
		await (await loaded())([anthropic], true, open);
		expect(shown).toHaveLength(1);
		(await loaded())([anthropic], true, open);
		expect(shown).toHaveLength(1);
	});

	it("is not notified while banda is in front, where the chat says it, nor after", async () => {
		const notice = await loaded();
		page.visibilityState = "visible";
		page.hasFocus = () => true;
		notice([anthropic], true, open);
		page.visibilityState = "hidden";
		page.hasFocus = () => false;
		notice([anthropic, row()], true, open);
		expect(shown).toEqual([]);
	});

	it("is not notified on a device that turned notifications off", async () => {
		(await loaded())([anthropic], false, open);
		expect(shown).toEqual([]);
	});

	it("keeps a few outages, the newest", async () => {
		const notice = await loaded();
		for (let since = 1; since <= 12; since++) notice([expired("Anthropic", "anthropic", since)], true, open);
		expect(shown).toHaveLength(12);
		expect(JSON.parse(kept.get("banda.sign-ins-said") ?? "[]")).toHaveLength(8);
		notice([expired("Anthropic", "anthropic", 12)], true, open);
		expect(shown).toHaveLength(12);
	});
});
