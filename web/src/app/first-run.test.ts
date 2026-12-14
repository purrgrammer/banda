import { describe, expect, it } from "vitest";
import type { GreetingView, TiersView } from "../lib/api.ts";
import { computerLine, firstRunStep, firstTap, greetingDue } from "./first-run.ts";

const tiers = (picks: Partial<TiersView> = {}): TiersView => ({
	provider: { id: "anthropic", name: "Anthropic", local: false },
	presets: true,
	models: {
		quick: { id: "q", name: "Quick" },
		balanced: { id: "b", name: "Balanced" },
		deep: { id: "d", name: "Deep" },
	},
	providers: [{ id: "anthropic", name: "Anthropic" }],
	chosen: true,
	catalog: [],
	...picks,
});

const failed = (provider: string): GreetingView => ({ state: "failed", why: "the model failed", provider });

describe("first run", () => {
	it("waits until the daemon has said both the provider and the greeting", () => {
		expect(firstRunStep(undefined, undefined)).toBe("unknown");
		expect(firstRunStep(tiers(), undefined)).toBe("unknown");
	});

	it("shows the providers while none is picked, whatever the greeting says", () => {
		const none = tiers({ providers: [] });
		expect(firstRunStep(none, { state: "answered" })).toBe("providers");
		// an ambient key the owner never picked is not a pick
		const ambient = tiers({ providers: [{ id: "anthropic", name: "Anthropic", ambient: true }], chosen: false });
		expect(firstRunStep(ambient, { state: "answered" })).toBe("providers");
	});

	it("does not end with a credential and no answer: it stays until the lead answered, or the owner went in without", () => {
		expect(firstRunStep(tiers(), { state: "none" })).toBe("providers");
		expect(firstRunStep(tiers(), { state: "running" })).toBe("providers");
		expect(firstRunStep(tiers(), failed("anthropic"))).toBe("providers");
		expect(firstRunStep(tiers(), { state: "answered" })).toBe("done");
		expect(firstRunStep(tiers(), { state: "skipped" })).toBe("done");
	});

	it("says the computer is getting ready while the greeting may wait for it, and nothing otherwise", () => {
		expect(computerLine("Sancho", "starting")).toBe("Sancho's computer is starting.");
		expect(computerLine("Sancho", "building")).toBe(
			"Sancho's computer is being prepared, which takes a few minutes the first time.",
		);
		expect(computerLine("Sancho", "up")).toBeUndefined();
		expect(computerLine("Sancho", "offline")).toBeUndefined();
		expect(computerLine("Sancho", undefined)).toBeUndefined();
	});

	it("asks for the greeting once a provider is picked, and again only on another provider after a failure", () => {
		expect(greetingDue(tiers(), { state: "none" })).toBe(true);
		expect(greetingDue(tiers({ providers: [] }), { state: "none" })).toBe(false);
		expect(greetingDue(tiers(), undefined)).toBe(false);
		expect(greetingDue(tiers(), { state: "running" })).toBe(false);
		expect(greetingDue(tiers(), { state: "answered" })).toBe(false);
		expect(greetingDue(tiers(), { state: "skipped" })).toBe(false);
		// failed on the provider the band thinks with: the owner's move
		expect(greetingDue(tiers(), failed("anthropic"))).toBe(false);
		// the owner changed provider since: tried by itself
		expect(
			greetingDue(
				tiers({
					provider: { id: "openai", name: "OpenAI", local: false },
					providers: [{ id: "openai", name: "OpenAI" }],
				}),
				failed("anthropic"),
			),
		).toBe(true);
	});
});

// The daemon thinks with a provider without banda's preset only once it is started on a model: a tap on one of the
// first screen opens the model step, never "use", which the daemon refuses with "Pick the model … starts on first".
describe("a tap on the first screen", () => {
	it("opens the model step for a connected provider without a preset, from the environment or not", () => {
		expect(firstTap({ presets: false }, { connected: true, ambient: true })).toBe("add");
		expect(firstTap({ presets: false }, { connected: true })).toBe("add");
	});
	it("uses an ambient one with a preset, opens a cloud's form, and connects any other", () => {
		expect(firstTap({ presets: true }, { connected: true, ambient: true })).toBe("use");
		expect(firstTap({ presets: true, form: { methods: [] } as never }, { connected: false })).toBe("add");
		expect(firstTap({ presets: true }, { connected: false })).toBe("pick");
		expect(firstTap({ presets: true }, { connected: true })).toBe("pick");
	});
});
