import fc from "fast-check";
import type { AvatarMood, AvatarState } from "open-bot-avatar";
import { type AvatarMaterial, mountAvatar } from "open-bot-avatar/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import { pbtRuns } from "../../../test/pbt.ts";
import { GLASS_FILTER, glassColor } from "./glass.ts";
import { beatOf, createFaceScene, type FaceScene, HAPPY_BEAT_MS, LINGER_MS, STATE_BEAT_MS } from "./scene.ts";
import { ASKING, type Drawn, FAILED, NOD, OWN_BEAT_MS, SLUMPED, STILL } from "./states.ts";

const motion = vi.hoisted(() => ({ less: false }));
vi.mock("open-bot-avatar/dom", () => ({
	mountAvatar: vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() })),
	prefersReducedMotion: () => motion.less,
}));

const FRAME_MS = 16;
const face = defaultAvatarFace();
let element: HTMLElement;
const host = () => ({ innerHTML: "", textContent: "", style: {} }) as unknown as HTMLElement;
let page: EventTarget & { hidden: boolean };
let visibility: (entries: { isIntersecting: boolean }[]) => void;
const disconnect = vi.fn();
let scene: FaceScene;

const show = (
	state: Drawn,
	mood: AvatarMood = "neutral",
	animated = state !== "idle" || mood === "happy",
	definition = face.definition,
	material: AvatarMaterial = "flat",
	rest?: Drawn,
) => scene.show({ definition, color: face.color, size: 40, animated, state, mood, rest, material });
const live = () =>
	vi.mocked(mountAvatar).mock.results[0]?.value as {
		update: ReturnType<typeof vi.fn>;
		destroy: ReturnType<typeof vi.fn>;
	};
/** Looks handed to the scene on screen, in order, as state/mood. */
const looks = () =>
	live().update.mock.calls.flatMap(([options]) =>
		options.state === undefined
			? []
			: [`${typeof options.state === "string" ? options.state : options.state.id}/${options.mood ?? "same"}`],
	);

beforeEach(() => {
	vi.useFakeTimers();
	motion.less = false;
	vi.clearAllMocks();
	page = Object.assign(new EventTarget(), { hidden: false });
	vi.stubGlobal("document", page);
	vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw, FRAME_MS));
	vi.stubGlobal("cancelAnimationFrame", clearTimeout);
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
		expect(live().update).toHaveBeenCalledWith(expect.objectContaining({ state: STILL, still: false }));
		vi.advanceTimersByTime(FRAME_MS);
		expect(looks().at(-1)).toBe("working/neutral");
	});

	it("drops the still scene when the finish goes back to flat", () => {
		show("idle", "neutral", false, face.definition, fur);
		show("idle", "neutral", false, face.definition, "flat");
		expect(live().destroy).toHaveBeenCalledTimes(1);
		expect(element.innerHTML).toContain("<svg");
	});
});

describe("a face coming alive and going still", () => {
	it("wakes out of the drawing on screen, one frame before its look, and leaves that drawing until it is seen", () => {
		show("idle", "neutral", false);
		const drawing = element.innerHTML;
		show("working");
		expect(element.innerHTML).toBe(drawing);
		visibility([{ isIntersecting: true }]);
		expect(vi.mocked(mountAvatar).mock.calls[0]?.[1]).toMatchObject({ state: STILL, still: false });
		expect(looks()).toEqual([]);
		vi.advanceTimersByTime(FRAME_MS);
		expect(looks()).toEqual(["working/neutral"]);
	});

	it("starts a new scene with a material too, once it was off screen: nothing eases from what it did before", () => {
		const fur = { kind: "fur" } as unknown as AvatarMaterial;
		show("thinking", "neutral", true, face.definition, fur);
		visibility([{ isIntersecting: true }]);
		const first = live();
		visibility([{ isIntersecting: false }]);
		expect(first.destroy).toHaveBeenCalledTimes(1);
	});

	it("draws its look still when it is not on screen", () => {
		show("idle", "neutral", false);
		const drawing = element.innerHTML;
		show("waiting");
		visibility([{ isIntersecting: false }]);
		expect(element.innerHTML).not.toBe(drawing);
		expect(mountAvatar).not.toHaveBeenCalled();
	});

	it("lingers at rest, eases into its drawing's pose, then goes still with no scene, timer or observer left", () => {
		show("working");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(STATE_BEAT_MS.working);
		show("idle", "neutral", false);
		vi.advanceTimersByTime(LINGER_MS - 1);
		expect(looks()).toEqual(["idle/neutral"]);
		vi.advanceTimersByTime(1);
		expect(looks()).toEqual(["idle/neutral", "banda.still/same"]);
		expect(live().destroy).not.toHaveBeenCalled();
		vi.runAllTimers();
		expect(live().destroy).toHaveBeenCalledTimes(1);
		expect(element.innerHTML).toContain("<svg");
		expect(disconnect).toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("takes work that comes while it settles at once, and does not go still under it", () => {
		show("working");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(STATE_BEAT_MS.working);
		show("idle", "neutral", false);
		vi.advanceTimersByTime(LINGER_MS + 100);
		show("working");
		expect(looks().at(-1)).toBe("working/neutral");
		vi.advanceTimersByTime(LINGER_MS * 2);
		expect(live().destroy).not.toHaveBeenCalled();
	});

	// a face that follows the pointer is always animated: asked for idle, it lives on
	it.each([
		["the same face", face.color],
		["another face", "#56a875"],
	])("goes back to idle when %s asks for idle while it eases into the still pose", (_, color) => {
		show("done", "neutral", true, face.definition, "flat", "idle");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(FRAME_MS + STATE_BEAT_MS.done + LINGER_MS);
		expect(looks().at(-1)).toBe("banda.still/same");
		scene.show({
			definition: face.definition,
			color,
			size: 40,
			animated: true,
			state: "idle",
			mood: "neutral",
			material: "flat",
		});
		vi.runAllTimers();
		expect(looks().at(-1)).toBe("idle/neutral");
		expect(live().destroy).not.toHaveBeenCalled();
	});
});

describe("what cuts a beat short", () => {
	it("is what waits on the owner, and the answer to what they just did; never work or rest", () => {
		const all: Drawn[] = ["idle", "working", "thinking", "done", ASKING, FAILED, NOD];
		const rank = (look: Drawn) => (look === NOD ? 2 : look === ASKING || look === FAILED ? 1 : 0);
		fc.assert(
			fc.property(fc.constantFrom(...all), fc.constantFrom(...all), (first, next) => {
				fc.pre(first !== next && beatOf({ state: first, mood: "neutral" }) > 0);
				vi.mocked(mountAvatar).mockClear();
				const each = createFaceScene(host());
				const view = { definition: face.definition, color: face.color, size: 40, material: "flat" as const };
				each.show({ ...view, animated: true, state: first, mood: "neutral" });
				visibility([{ isIntersecting: true }]);
				each.show({ ...view, animated: true, state: next, mood: "neutral" });
				expect(looks().length).toBe(rank(next) > rank(first) ? 1 : 0);
				each.destroy();
			}),
			{ numRuns: pbtRuns(60) },
		);
	});
});

describe("a look that plays once", () => {
	const failure = () => show(FAILED, "neutral", true, face.definition, "flat", SLUMPED);

	it("does not play again when the face comes back on screen, nor for the same face refetched", () => {
		failure();
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(FRAME_MS + beat);
		expect(looks()).toEqual(["banda.failed/neutral", "banda.slumped/neutral"]);
		visibility([{ isIntersecting: false }]);
		show(FAILED, "neutral", true, { ...face.definition }, "flat", SLUMPED);
		visibility([{ isIntersecting: true }]);
		expect(vi.mocked(mountAvatar).mock.calls.at(-1)?.[1]).toMatchObject({ state: SLUMPED });
		expect(vi.getTimerCount()).toBe(0);
	});

	const beat = OWN_BEAT_MS.get(FAILED) ?? 0;
	const failing = {
		color: face.color,
		size: 40,
		animated: true,
		state: FAILED,
		mood: "neutral",
		rest: SLUMPED,
	} as const;

	it("comes to its rest though its face changes while it plays", () => {
		failure();
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(500);
		scene.show({ ...failing, definition: face.definition, material: "flat", color: "#56a875" });
		vi.advanceTimersByTime(beat);
		expect(looks().at(-1)).toBe("banda.slumped/neutral");
	});

	it("is not news again after a nod over it", () => {
		failure();
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(FRAME_MS + beat);
		show(NOD, "happy", true, face.definition, "flat", SLUMPED);
		vi.advanceTimersByTime(HAPPY_BEAT_MS);
		failure();
		vi.advanceTimersByTime(beat);
		expect(looks().filter((look) => look.startsWith("banda.failed")).length).toBeLessThanOrEqual(1);
		expect(looks().slice(-3)).toEqual(["banda.nod/happy", "banda.slumped/happy", "banda.slumped/neutral"]);
	});

	it("plays once for a chat, whichever of its faces comes next, and again once it was something else", () => {
		const view = { ...failing, definition: face.definition, material: "flat" as const, place: "a:mara" };
		scene.show(view);
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(FRAME_MS + beat);
		scene.destroy();
		const played = () => {
			vi.mocked(mountAvatar).mockClear();
			const header = createFaceScene(host());
			header.show(view);
			visibility([{ isIntersecting: true }]);
			vi.advanceTimersByTime(FRAME_MS);
			const seen = looks();
			header.show({ ...view, state: "working", rest: undefined });
			header.destroy();
			return seen;
		};
		expect(played()).toEqual([]);
		expect(played()).toEqual(["banda.failed/neutral"]);
	});

	it("plays again for a failure after work of its own", () => {
		failure();
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(FRAME_MS + beat);
		show("working");
		failure();
		expect(looks()).toEqual([
			"banda.failed/neutral",
			"banda.slumped/neutral",
			"working/neutral",
			"banda.failed/neutral",
		]);
	});

	it("celebrates for one beat, then rests and goes still for as long as it is asked for", () => {
		show("done", "neutral", true, face.definition, "flat", "idle");
		visibility([{ isIntersecting: true }]);
		vi.advanceTimersByTime(FRAME_MS);
		vi.advanceTimersByTime(STATE_BEAT_MS.done - 1);
		expect(looks()).toEqual(["done/neutral"]);
		vi.advanceTimersByTime(1);
		expect(looks()).toEqual(["done/neutral", "idle/neutral"]);
		show("done", "neutral", true, face.definition, "flat", "idle");
		vi.runAllTimers();
		expect(looks()).toEqual(["done/neutral", "idle/neutral", "banda.still/same"]);
		expect(live().destroy).toHaveBeenCalledTimes(1);
		visibility([{ isIntersecting: false }]);
		visibility([{ isIntersecting: true }]);
		expect(mountAvatar).toHaveBeenCalledTimes(1);
	});

	it("draws its rest when still", () => {
		show("done", "neutral", false, face.definition, "flat", "idle");
		expect(element.innerHTML).toContain("<svg");
		expect(mountAvatar).not.toHaveBeenCalled();
	});
});

describe("less motion", () => {
	it("is heeded the moment it is asked for, and the moment it no longer is", () => {
		const query = new EventTarget();
		vi.stubGlobal("matchMedia", () => query);
		show("working");
		visibility([{ isIntersecting: true }]);
		motion.less = true;
		query.dispatchEvent(new Event("change"));
		expect(live().destroy).toHaveBeenCalledTimes(1);
		expect(element.innerHTML).toContain("<svg");
		motion.less = false;
		query.dispatchEvent(new Event("change"));
		expect(mountAvatar).toHaveBeenCalledTimes(2);
	});

	it("never mounts a live scene when the owner asks for less motion: every look is a still drawing", () => {
		motion.less = true;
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
