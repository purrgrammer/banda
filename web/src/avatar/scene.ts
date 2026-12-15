/**
 * One face in the page: a still drawing, or a live scene while it moves. A change of state or mood goes to the scene
 * already on screen, so the library eases from the pose it holds. A still face on screen wakes out of the pose it was
 * drawn in, and one with nothing more to do eases back into it and goes still, so neither swap is seen.
 * A flat face at rest is an SVG; a face with a material at rest is the library's still canvas, since an SVG is flat.
 */
import {
	type AvatarDefinition,
	type AvatarMood,
	type AvatarState,
	DONE_TURN_S,
	getExample,
	MOOD_MS,
	renderAvatarSvg,
} from "open-bot-avatar";
import { type AvatarMaterial, mountAvatar, prefersReducedMotion } from "open-bot-avatar/dom";
import { GLASS_FILTER, glassColor } from "./glass.ts";
import { ASKING, type Drawn, FAILED, NOD, OWN_BEAT_MS, QUESTION, STILL } from "./states.ts";

export type FaceView = {
	readonly definition: AvatarDefinition;
	readonly color: string;
	readonly size: number;
	readonly animated: boolean;
	readonly state: Drawn;
	readonly mood: AvatarMood;
	/** Once its beat has played, the state it holds instead: a look that plays once. */
	readonly rest?: Drawn | undefined;
	readonly material: AvatarMaterial;
	/** The chat whose news it shows: every face of it remembers together which look has played. */
	readonly place?: string | undefined;
	/** Its eyes and body turn to the pointer, anywhere on the page. */
	readonly follows?: boolean;
};

export type FaceScene = { show(view: FaceView): void; destroy(): void };

/** One hop of the library's happy idle. */
const HOP_MS = 920;

/**
 * How long a state holds the face before another may replace it, counted from when it starts to ease in. The library's
 * states loop with no end of their own, so this is their end: a readable moment for thinking, working and blocked, done's
 * turn until its ribbons are gone; idle and waiting give way at once. A short run's look is still seen.
 */
export const STATE_BEAT_MS: Readonly<Record<AvatarState, number>> = {
	idle: 0,
	waiting: 0,
	thinking: MOOD_MS + 1080,
	working: MOOD_MS + 1080,
	blocked: MOOD_MS + 1500,
	done: DONE_TURN_S * 1000,
};

/** Happy holds two hops, whatever the face does meanwhile. */
export const HAPPY_BEAT_MS = MOOD_MS + 2 * HOP_MS;

type Look = { readonly state: Drawn; readonly mood: AvatarMood };

/** How long a look holds before another may replace it: its state's beat, the library's or banda's own, or happy's when longer. */
export const beatOf = (look: Look): number =>
	Math.max(
		typeof look.state === "string" ? STATE_BEAT_MS[look.state] : (OWN_BEAT_MS.get(look.state) ?? 0),
		look.mood === "happy" ? HAPPY_BEAT_MS : 0,
	);

const same = (a: Look, b: Look) => a.state === b.state && a.mood === b.mood;

/** The finish is glass, which a face only keeps its colour on when given more of it (glass.ts). */
const onGlass = (material: AvatarMaterial) => typeof material === "object" && material.id === "glass";

/** The colour a face is drawn in, on whatever it is drawn: on glass, its own hue deepened. */
const colourOn = (color: string, material: AvatarMaterial) => (onGlass(material) ? glassColor(color) : color);

/** How long a face that came to rest stays alive, looking about, before it goes still. */
export const LINGER_MS = 8000;

/**
 * What may cut a beat short: an answer to what the owner just did, then what waits on them. A beat lets a look be seen;
 * it never keeps the owner from news they act on, or a yes from being answered at once.
 */
const pressing = (state: Drawn): number =>
	state === NOD ? 2 : state === ASKING || state === QUESTION || state === FAILED ? 1 : 0;

const IDLE: Look = { state: "idle", mood: "neutral" };
const isIdle = (look: Look) => same(look, IDLE);

/** The face itself, whatever it does: the same one refetched as a new object is the same. */
const faceKey = (view: FaceView) => `${view.definition.body?.path}|${view.color}`;

/**
 * By chat, the look that has played there: a face comes and goes with its list, its header and its panel, and news that
 * played on one of them is not news on the next.
 */
const playedIn = new Map<string, Drawn>();

/** Stills do not subscribe to the shared clock. A scene moves only while its face is visible, and motion is welcome. */
export function createFaceScene(element: HTMLElement): FaceScene {
	let view: FaceView | undefined;
	let mounted: ReturnType<typeof mountAvatar> | undefined;
	/** The mount moves (it is not a material's still). */
	let live = false;
	/** What is on screen, drawn or moving; nothing before the first drawing. */
	let shown: Look | undefined;
	/** The look that has played, for a face of no chat (`playedIn` for the rest): asked for still, its rest shows. */
	let playedHere: Drawn | undefined;
	/** The nod it was asked for is over. Apart from `played`: a nod over old news does not make it new. */
	let nodded = false;
	let beat: ReturnType<typeof setTimeout> | undefined;
	/** Until a face at rest goes still: first the time it lingers, then the ease into the still pose. */
	let settling: ReturnType<typeof setTimeout> | undefined;
	/** It was sent into the still pose and is not yet drawn still. */
	let stilling = false;
	/** The frame after which a waking face may take its look. */
	let waking: number | undefined;
	let failed = false;
	/** On screen or not, once the observer has said; `undefined` until then. */
	let visible: boolean | undefined;
	let watching = false;
	let observer: IntersectionObserver | undefined;
	/** The owner's wish for less motion, which may change while the page is open. */
	let motion: MediaQueryList | undefined;

	const asked = (v: FaceView): Look => ({ state: v.state, mood: v.mood });
	const playedOf = (v: FaceView) => (v.place === undefined ? playedHere : playedIn.get(v.place));
	const setPlayed = (v: FaceView, state: Drawn | undefined) => {
		if (v.place === undefined) playedHere = state;
		else if (state === undefined) playedIn.delete(v.place);
		else playedIn.set(v.place, state);
	};
	/** The look to show now: the one asked for, or its rest once it has played. */
	const wanted = (v: FaceView): Look =>
		v.rest !== undefined && (v.state === NOD ? nodded : playedOf(v) === v.state)
			? { state: v.rest, mood: v.mood }
			: asked(v);
	/** It has something to move for: not at rest, nor come to rest in idle once its look played. */
	const moves = (v: FaceView) => v.animated && (isIdle(asked(v)) || !isIdle(wanted(v)));

	const endBeat = () => {
		clearTimeout(beat);
		beat = undefined;
	};
	const endSettling = () => {
		clearTimeout(settling);
		settling = undefined;
		stilling = false;
	};
	/** A settle given up while the scene stays: a face already easing into the still pose goes back to the look on screen. */
	const unsettle = () => {
		const back = stilling;
		endSettling();
		if (back && shown) {
			const look = shown;
			guarded(() => mounted?.update(look));
		}
	};
	const release = () => {
		endBeat();
		endSettling();
		if (waking !== undefined) cancelAnimationFrame(waking);
		waking = undefined;
		mounted?.destroy();
		mounted = undefined;
		live = false;
	};
	const fallback = () => {
		failed = true;
		release();
		// A malformed definition must not break the surrounding chat. Never retry it on visibility changes.
		element.textContent = "";
		try {
			const safe = getExample("chat");
			if (safe && view)
				element.innerHTML = renderAvatarSvg(safe, { color: "#8a9cc7", size: view.size, reducedMotion: true });
		} catch {
			// Even a renderer failure leaves an inert, empty face rather than an uncaught effect.
		}
	};
	const guarded = (act: () => void) => {
		try {
			act();
		} catch {
			fallback();
		}
	};
	const options = (v: FaceView, look: Look, still: boolean) => ({
		definition: v.definition,
		color: colourOn(v.color, v.material),
		...look,
		material: v.material,
		still,
		followPointer: v.follows ?? false,
		reducedMotion: "system" as const,
		label: "",
	});
	/** At rest: an SVG when flat, the library's painted still when a material needs a canvas. */
	const still = (v: FaceView) =>
		guarded(() => {
			const look = { state: v.rest ?? v.state, mood: v.mood };
			if (v.material === "flat") {
				release();
				element.innerHTML = renderAvatarSvg(v.definition, {
					color: v.color,
					size: v.size,
					...look,
					reducedMotion: true,
				});
			} else if (mounted) {
				endBeat();
				endSettling();
				mounted.update(options(v, look, true));
				live = false;
			} else {
				element.textContent = "";
				mounted = mountAvatar(element, options(v, look, true));
			}
			shown = look;
		});
	/** Once a face at rest has lingered, it eases into the pose of its still drawing, which then takes its place. */
	const settle = () => {
		settling = setTimeout(() => {
			stilling = true;
			guarded(() => mounted?.update({ state: STILL }));
			settling = setTimeout(() => {
				if (view) still(view);
				if (view && !moves(view)) unwatch();
			}, MOOD_MS + 50);
		}, LINGER_MS);
	};
	/** A look takes the scene on screen: its beat runs, or, at rest with nothing to come, it settles. */
	const begin = (v: FaceView, look: Look) => {
		shown = look;
		// a beat is for a look to be seen; its rest gives way at once
		const length = same(look, asked(v)) ? beatOf(look) : 0;
		if (length > 0)
			beat = setTimeout(() => {
				beat = undefined;
				if (view?.rest !== undefined && look.state === view.state) {
					if (look.state === NOD) nodded = true;
					else setPlayed(view, look.state);
				}
				advance();
			}, length);
		else if (!moves(v)) settle();
	};
	/** The look wanted now replaces the one on screen once its beat is over, or at once when it presses more. */
	const advance = () => {
		if (!mounted || !live || !view || waking !== undefined || shown === undefined) return;
		const next = wanted(view);
		if (beat !== undefined && pressing(next.state) <= pressing(shown.state)) return;
		if (same(next, shown)) {
			if (beat === undefined && settling === undefined && !moves(view)) settle();
			else if (moves(view)) unsettle();
			return;
		}
		endBeat();
		endSettling();
		const v = view;
		guarded(() => {
			mounted?.update(next);
			begin(v, next);
		});
	};
	const unwatch = () => {
		if (!watching) return;
		watching = false;
		visible = undefined;
		observer?.disconnect();
		observer = undefined;
		document.removeEventListener("visibilitychange", sync);
		motion?.removeEventListener("change", sync);
		motion = undefined;
	};
	/** The face comes alive out of what it was drawn in, which stays on screen until the scene's first frame replaces it. */
	const wake = (v: FaceView) => {
		const next = wanted(v);
		const from = shown === undefined ? next : isIdle(shown) ? { state: STILL, mood: shown.mood } : shown;
		if (mounted) mounted.update(options(v, from, false));
		else mounted = mountAvatar(element, options(v, from, false));
		live = true;
		if (same(from, next)) return begin(v, next);
		shown = from;
		// the library eases from what it has drawn, so the look follows one frame after the pose it starts from
		waking = requestAnimationFrame(() => {
			waking = undefined;
			advance();
		});
	};
	const sync = () => {
		const v = view;
		if (failed || !v) return;
		const onScreen = visible === true && !document.hidden && !prefersReducedMotion();
		if (live && !onScreen) {
			// the scene goes with its history: the next one starts from what is drawn, not from what it last did
			release();
			still(v);
		} else if (!live && onScreen && moves(v)) guarded(() => wake(v));
		// its look changed while nothing showed it move
		else if (!live && (shown === undefined || !same(shown, { state: v.rest ?? v.state, mood: v.mood }))) still(v);
		if (!live && !v.animated) unwatch();
	};
	const watch = () => {
		if (watching) return;
		watching = true;
		document.addEventListener("visibilitychange", sync);
		motion = typeof matchMedia === "undefined" ? undefined : matchMedia("(prefers-reduced-motion: reduce)");
		motion?.addEventListener("change", sync);
		if (typeof IntersectionObserver === "undefined") {
			visible = true;
			return;
		}
		// one call brings every change since the last, oldest first: the face is where the newest says
		observer = new IntersectionObserver((entries) => {
			visible = entries.at(-1)?.isIntersecting ?? false;
			sync();
		});
		observer.observe(element);
	};

	return {
		show(next) {
			const before = view;
			view = next;
			element.style.filter = onGlass(next.material) ? GLASS_FILTER : "";
			const redrawn =
				before !== undefined &&
				(before.definition !== next.definition ||
					before.color !== next.color ||
					before.size !== next.size ||
					before.material !== next.material);
			if (redrawn) failed = false;
			const another = before !== undefined && faceKey(before) !== faceKey(next);
			if (another) playedHere = undefined;
			// a look that gave way to another is news when it comes back; a nod over it changes nothing
			if (next.state !== NOD) {
				nodded = false;
				if (playedOf(next) !== next.state) setPlayed(next, undefined);
			}
			if (next.animated) watch();
			if (failed) return;
			if (live && mounted) {
				// The library rebuilds its scene only if the geometry itself differs.
				if (redrawn)
					guarded(() =>
						mounted?.update({
							definition: next.definition,
							color: colourOn(next.color, next.material),
							material: next.material,
						}),
					);
				// another face's beat is not this one's to wait for; the same look on it has a beat of its own
				if (another) {
					endBeat();
					if (waking === undefined && shown !== undefined && same(wanted(next), shown)) {
						unsettle();
						begin(next, shown);
						return;
					}
				}
				advance();
				return;
			}
			if (before !== undefined && (before.material === "flat") !== (next.material === "flat")) release();
			// About to move: the drawing on screen stays until the observer says whether to wake from it or redraw it.
			const pending = next.animated && visible !== false && shown !== undefined && !redrawn;
			if (!(pending && !document.hidden && !prefersReducedMotion())) still(next);
			if (visible !== undefined || !next.animated) sync();
		},
		destroy() {
			unwatch();
			release();
			view = undefined;
			shown = undefined;
			playedHere = undefined;
			element.textContent = "";
		},
	};
}
