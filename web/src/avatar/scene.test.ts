import fc from "fast-check";
import type { AvatarMood, AvatarState } from "open-bot-avatar";
import { type AvatarMaterial, mountAvatar } from "open-bot-avatar/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { GLASS_FILTER, glassColor } from "./glass.ts";
import { beatOf, createFaceScene, type FaceScene, HAPPY_BEAT_MS, STATE_BEAT_MS } from "./scene.ts";

vi.mock("open-bot-avatar/dom", () => ({ mountAvatar: vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() })) }));

const face = defaultAvatarFace();
let element: HTMLElement;
const host = () => ({ innerHTML: "", textContent: "", style: {} }) as unknown as HTMLElement;
let page: EventTarget & { hidden: boolean };
let visibility: (entries: { isIntersecting: boolean }[]) => void;
const disconnect = vi.fn();
let scene: FaceScene;

const show = (
	state: AvatarState,
	mood: AvatarMood = "neutral",
	animated = state !== "idle" || mood === "happy",
	definition = face.definition,
	material: AvatarMaterial = "flat",
	rest?: AvatarState,
) => scene.show({ definition, color: face.color, size: 40, animated, state, mood, rest, material });
const live = () =>
	vi.mocked(mountAvatar).mock.results[0]?.value as {
		update: ReturnType<typeof vi.fn>;
		destroy: ReturnType<typeof vi.fn>;
	};
/** Looks handed to the scene on screen, in order, as state/mood. */
const looks = () =>
	live().update.mock.calls.flatMap(([options]) =>
		options.state === undefined ? [] : [`${options.state}/${options.mood}`],
	);

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	page = Object.assign(new EventTarget(), { hidden: false });
	vi.stubGlobal("document", page);
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: typeof visibility) {
				visibility = callback;
			}
			observe() {}
			disconnect = disconnect;
		},
	);
	element = host();
	scene = createFaceScene(element);
});
afterEach(() => {
	scene.destroy();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("a face changing state", () => {
	it("keeps one scene across every change of state, mood and face identity", () => {
		show("working");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(STATE_BEAT_MS.working);
		show("done");
		vi.advanceTimersByTime(STATE_BEAT_MS.done);
		show("idle", "neutral", false);
		// the same face, as a new object from a refetch
		show("working", "neutral", true, { ...face.definition });
		expect(mountAvatar).toHaveBeenCalledTimes(1);
		expect(live().destroy).not.toHaveBeenCalled();
		expect(looks()).toEqual(["done/neutral", "idle/neutral", "working/neutral"]);
	});

	it("plays done to the end of its beat before idle, however early idle is asked for", () => {
		show("done");
		visibility([{ isIntersecting: true }]);
		show("idle", "neutral", false);
		vi.advanceTimersByTime(STATE_BEAT_MS.done - 1);
		expect(looks()).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(looks()).toEqual(["idle/neutral"]);
	});

	it("lets a short run finish its beat, then shows the gladness asked for, then rests", () => {
		show("working");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(100);
		show("idle", "happy");
		expect(looks()).toEqual([]);
		vi.advanceTimersByTime(STATE_BEAT_MS.working - 100);
		expect(looks()).toEqual(["idle/happy"]);
		show("idle", "neutral", false);
		vi.advanceTimersByTime(HAPPY_BEAT_MS - 1);
		expect(looks()).toEqual(["idle/happy"]);
		vi.advanceTimersByTime(1);
		expect(looks()).toEqual(["idle/happy", "idle/neutral"]);
	});

	it("holds a look for its state's beat or gladness's, whichever is longer; idle and waiting give way at once", () => {
		const state = fc.constantFrom<AvatarState>("idle", "thinking", "working", "waiting", "blocked", "done");
		fc.assert(
			fc.property(state, fc.boolean(), (at, happy) => {
				const beat = beatOf({ state: at, mood: happy ? "happy" : "neutral" });
				expect(beat).toBe(Math.max(STATE_BEAT_MS[at], happy ? HAPPY_BEAT_MS : 0));
				if (!happy && (at === "idle" || at === "waiting")) expect(beat).toBe(0);
			}),
			{ numRuns: pbtRuns(50) },
		);
	});

	it("goes from idle straight into the next state, with no beat to wait for", () => {
		show("working");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(STATE_BEAT_MS.working);
		show("idle", "neutral", false);
		show("blocked");
		expect(looks()).toEqual(["idle/neutral", "blocked/neutral"]);
	});

	// the browser queues the changes since its last call: off screen when watched, on screen once the feed scrolled to it
	it("goes by the newest of the changes one call of the observer brings", () => {
		show("working");
		visibility([{ isIntersecting: false }, { isIntersecting: true }]);
		expect(mountAvatar).toHaveBeenCalledTimes(1);
		visibility([{ isIntersecting: true }, { isIntersecting: false }]);
		expect(live().destroy).toHaveBeenCalledTimes(1);
	});

	it("stays live at rest while on screen, and only then goes still and stops watching", () => {
		show("working");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(STATE_BEAT_MS.working);
		show("idle", "neutral", false);
		expect(live().destroy).not.toHaveBeenCalled();
		expect(disconnect).not.toHaveBeenCalled();
		visibility([{ isIntersecting: false }]);
		expect(live().destroy).toHaveBeenCalledTimes(1);
		expect(disconnect).toHaveBeenCalledTimes(1);
	});

	it("does not hold a look the page cannot see, and drops the beat with its scene", () => {
		show("done");
		visibility([{ isIntersecting: true }]);
		page.hidden = true;
		page.dispatchEvent(new Event("visibilitychange"));
		expect(live().destroy).toHaveBeenCalledTimes(1);
		show("idle", "neutral", false);
		expect(vi.getTimerCount()).toBe(0);
		expect(looks()).toEqual([]);
	});

	it("leaves no timer or listener behind when the face goes away mid-beat", () => {
		show("done");
		visibility([{ isIntersecting: true }]);
		scene.destroy();
		expect(vi.getTimerCount()).toBe(0);
		expect(live().destroy).toHaveBeenCalledTimes(1);
		page.dispatchEvent(new Event("visibilitychange"));
		expect(mountAvatar).toHaveBeenCalledTimes(1);
	});
});

describe("a face's finish", () => {
	const fur = { kind: "fur" } as unknown as AvatarMaterial;

	it("draws a flat face at rest as an SVG, with no scene", () => {
		show("idle", "neutral", false);
		expect(element.innerHTML).toContain("<svg");
		expect(mountAvatar).not.toHaveBeenCalled();
	});

	it("paints a face with a material at rest as the library's still, and moves that same scene once it works", () => {
		show("idle", "neutral", false, face.definition, fur);
		expect(mountAvatar).toHaveBeenCalledTimes(1);
		expect(vi.mocked(mountAvatar).mock.calls[0]?.[1]).toMatchObject({ material: fur, still: true });
		show("working", "neutral", true, face.definition, fur);
		visibility([{ isIntersecting: true }]);
		expect(mountAvatar).toHaveBeenCalledTimes(1);
		expect(live().update).toHaveBeenCalledWith(expect.objectContaining({ state: "working", still: false }));
	});

	it("drops the still scene when the finish goes back to flat", () => {
		show("idle", "neutral", false, face.definition, fur);
		show("idle", "neutral", false, face.definition, "flat");
		expect(live().destroy).toHaveBeenCalledTimes(1);
		expect(element.innerHTML).toContain("<svg");
	});
});

describe("a look that plays once", () => {
	it("celebrates for one beat, then holds its rest for as long as it is asked for, with no timer left running", () => {
		show("done", "neutral", true, face.definition, "flat", "idle");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(STATE_BEAT_MS.done - 1);
		expect(looks()).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(looks()).toEqual(["idle/neutral"]);
		show("done", "neutral", true, face.definition, "flat", "idle");
		vi.advanceTimersByTime(STATE_BEAT_MS.done * 3);
		expect(looks()).toEqual(["idle/neutral"]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("draws its rest when still", () => {
		show("done", "neutral", false, face.definition, "flat", "idle");
		expect(element.innerHTML).toContain("<svg");
		expect(mountAvatar).not.toHaveBeenCalled();
	});
});

describe("less motion", () => {
	it("never mounts a live scene when the owner asks for less motion: every look is a still drawing", () => {
		vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
		show("working");
		visibility([{ isIntersecting: true }]);
		page.dispatchEvent(new Event("visibilitychange"));
		expect(mountAvatar).not.toHaveBeenCalled();
		expect(element.innerHTML).toContain("<svg");
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("a face on glass", () => {
	const glass = { id: "glass" } as unknown as AvatarMaterial;

	it("gives glass the face's colour deepened and draws its layer through the filter; flat again clears it", () => {
		show("working", "neutral", true, face.definition, glass);
		visibility([{ isIntersecting: true }]);
		expect(vi.mocked(mountAvatar).mock.calls.at(-1)?.[1]).toMatchObject({
			material: glass,
			color: glassColor(face.color),
		});
		expect((element as unknown as { style: { filter: string } }).style.filter).toBe(GLASS_FILTER);
		show("working", "neutral", true, face.definition, "flat");
		expect((element as unknown as { style: { filter: string } }).style.filter).toBe("");
	});

	// a finish loads after the face is drawn: the face it changes on screen takes glass's colour too
	it("deepens the colour when a live face turns to glass", () => {
		show("working", "neutral", true, face.definition, "flat");
		visibility([{ isIntersecting: true }]);
		show("working", "neutral", true, face.definition, glass);
		expect(live().update).toHaveBeenCalledWith(
			expect.objectContaining({ material: glass, color: glassColor(face.color) }),
		);
	});
});
