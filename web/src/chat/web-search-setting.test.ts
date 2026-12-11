import { expect, it } from "vitest";
import type { WebSearchView } from "../lib/api.ts";
import { searchSetting, shownChoice } from "./web-search-setting.ts";

const duck = { id: "duckduckgo", name: "DuckDuckGo" };
const brave = { id: "brave", name: "Brave Search" };

it("with no provider connected, shows DuckDuckGo alone, who sees the searches, and what there is to connect", () => {
	const view: WebSearchView = { provider: "duckduckgo", options: [duck], connect: [brave] };
	expect(searchSetting(view)).toEqual({
		value: "duckduckgo",
		options: [duck],
		seen: "Your searches are seen by DuckDuckGo.",
		fellBack: false,
		connect: [brave],
	});
});

it("lists a connected provider beside DuckDuckGo, and says it sees the searches once it is chosen", () => {
	const offered = searchSetting({ provider: "duckduckgo", options: [duck, brave] });
	expect(offered.options).toEqual([duck, brave]);
	expect(offered.seen).toBe("Your searches are seen by DuckDuckGo.");
	expect(offered.connect).toEqual([]);
	const chosen = searchSetting({ provider: "brave", options: [duck, brave] });
	expect(chosen.value).toBe("brave");
	expect(chosen.seen).toBe("Your searches are seen by Brave Search.");
	expect(chosen.fellBack).toBe(false);
});

it("a provider chosen that lost its key is never shown as chosen: DuckDuckGo is, and the line says why", () => {
	const lapsed = searchSetting({ provider: "duckduckgo", options: [duck], connect: [brave], lapsed: "Brave Search" });
	expect(lapsed.value).toBe("duckduckgo");
	expect(lapsed.options).toEqual([duck]);
	expect(lapsed.seen).toBe("Brave Search has no key now, so your searches are seen by DuckDuckGo.");
	expect(lapsed.fellBack).toBe(true);
	expect(lapsed.connect).toEqual([brave]);
});

it("a view that names an engine it does not offer still shows one that is offered", () => {
	expect(searchSetting({ provider: "gone", options: [duck] }).value).toBe("duckduckgo");
});

it("a pick shows at once, and only while it is one of the choices", () => {
	const setting = searchSetting({ provider: "duckduckgo", options: [duck, brave] });
	expect(shownChoice(setting, undefined)).toBe("duckduckgo");
	expect(shownChoice(setting, "brave")).toBe("brave");
	// the provider lost its key while the pick was on its way: the choice is no longer there to show
	const without = searchSetting({ provider: "duckduckgo", options: [duck], lapsed: "Brave Search" });
	expect(shownChoice(without, "brave")).toBe("duckduckgo");
});

it("a provider whose key it rejected stays chosen, and the line says so, with what the owner can do", () => {
	const view: WebSearchView = { provider: "brave", options: [duck, brave], keyRefused: "Brave Search" };
	const refused = searchSetting(view);
	expect(refused.value).toBe("brave");
	expect(refused.seen).toBe(
		"Brave Search rejected the key, so your searches fail. Give it a new key, or search with DuckDuckGo.",
	);
	expect(refused.fellBack).toBe(true);
	expect(refused.keyRefused).toEqual({ id: "brave", name: "Brave Search" });
	// nothing rejected: no line of it, nothing to do
	expect(searchSetting({ provider: "brave", options: [duck, brave] }).keyRefused).toBeUndefined();
});

it("settings banda could not read show no engine as chosen, and say searches fail, never that DuckDuckGo sees them", () => {
	const unread = searchSetting({ provider: "", options: [duck, brave], settingUnreadable: true });
	expect(unread).toEqual({
		value: "",
		options: [duck, brave],
		seen: "banda could not read your settings (config.json), so your searches fail until it can.",
		fellBack: true,
		connect: [],
	});
	expect(shownChoice(unread, undefined)).toBe("");
});

it("a chosen provider's key banda could not read stays chosen, and the line says so, not that the key is gone", () => {
	const unread = searchSetting({ provider: "brave", options: [duck, brave], keyUnreadable: "Brave Search" });
	expect(unread.value).toBe("brave");
	expect(unread.seen).toBe(
		"banda could not read Brave Search's key, so your searches fail until it can. They go nowhere else.",
	);
	expect(unread.fellBack).toBe(true);
	expect(unread.keyRefused).toBeUndefined();
});
