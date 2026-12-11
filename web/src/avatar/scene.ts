/**
 * One face in the page: a still drawing, or a live scene while it moves. A change of state or mood goes to the scene
 * already on screen, so the library eases from the pose it holds; the scene is only replaced when it leaves the screen.
 * A flat face at rest is an SVG; a face with a material at rest is the library's still canvas, since an SVG is flat.
 */
import {
	type AvatarDefinition,
	type AvatarMood,
	type AvatarState,
	DONE_CYCLE_S,
	getExample,
	MOOD_MS,
	renderAvatarSvg,
} from "open-bot-avatar";
import { type AvatarMaterial, mountAvatar } from "open-bot-avatar/dom";
import { GLASS_FILTER, glassColor } from "./glass.ts";
import { type Drawn, OWN_BEAT_MS } from "./states.ts";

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
};

export type FaceScene = { show(view: FaceView): void; destroy(): void };

/** One hop of the library's happy idle. */
const HOP_MS = 920;

/**
 * How long a state holds the face before another may replace it, counted from when it starts to ease in. The library's
 * states loop with no end of their own, so this is their end: a readable moment for thinking, working and blocked, one
 * whole celebration for done; idle and waiting give way at once. A short run's look is still seen.
 */
export const STATE_BEAT_MS: Readonly<Record<AvatarState, number>> = {
	idle: 0,
	waiting: 0,
	thinking: MOOD_MS + 1080,
	working: MOOD_MS + 1080,
	blocked: MOOD_MS + 1500,
	done: DONE_CYCLE_S * 1000,
};

/** Happy holds two hops, whatever the face does meanwhile. */
export const HAPPY_BEAT_MS = MOOD_MS + 2 * HOP_MS;

type Look = { readonly state: Drawn; readonly mood: AvatarMood };

/** How long a look holds before another may replace it: its state's beat (none for banda's own), or happy's when longer. */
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

/** The owner asked for less motion: every face is a still drawing of its look, never a live scene. */
const lessMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Stills do not subscribe to the shared clock. A scene moves only while its face is visible, and motion is welcome. */
export function createFaceScene(element: HTMLElement): FaceScene {
	let view: FaceView | undefined;
	let mounted: ReturnType<typeof mountAvatar> | undefined;
	/** The mount moves (it is not a material's still). */
	let live = false;
	let shown: Look = { state: "idle", mood: "neutral" };
	/** The look last asked for and started: `shown` is it, or its rest once it played. */
	let asked: Look = shown;
	let beat: ReturnType<typeof setTimeout> | undefined;
	let failed = false;
	let visible = false;
	let watching = false;
	let observer: IntersectionObserver | undefined;

	const endBeat = () => {
		if (beat !== undefined) clearTimeout(beat);
		beat = undefined;
	};
	const startBeat = () => {
		const length = beatOf(shown);
		if (length > 0)
			beat = setTimeout(() => {
				beat = undefined;
				advance();
			}, length);
	};
	const release = () => {
		endBeat();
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
	const options = (v: FaceView, still: boolean) => ({
		definition: v.definition,
		color: colourOn(v.color, v.material),
		state: v.state,
		mood: v.mood,
		material: v.material,
		still,
		reducedMotion: "system" as const,
		label: "",
	});
	/** At rest: an SVG when flat, the library's painted still when a material needs a canvas. */
	const still = () => {
		if (!view) return;
		try {
			if (view.material === "flat") {
				release();
				element.innerHTML = renderAvatarSvg(view.definition, {
					color: view.color,
					size: view.size,
					state: view.rest ?? view.state,
					mood: view.mood,
					reducedMotion: true,
				});
			} else if (mounted) {
				endBeat();
				mounted.update(options(view, true));
				live = false;
			} else {
				element.textContent = "";
				mounted = mountAvatar(element, options(view, true));
			}
			shown = { state: view.state, mood: view.mood };
			asked = shown;
		} catch {
			fallback();
		}
	};
	/**
	 * Once the beat on screen is over: the newly asked-for look replaces it, or, when the same look is still asked for
	 * and plays once, it settles into its rest.
	 */
	const advance = () => {
		if (!mounted || !live || !view || beat !== undefined) return;
		const next: Look = { state: view.state, mood: view.mood };
		try {
			if (same(next, asked)) {
				if (view.rest === undefined || shown.state === view.rest) return;
				shown = { state: view.rest, mood: view.mood };
				mounted.update(shown);
				return;
			}
			asked = next;
			shown = next;
			mounted.update(next);
			startBeat();
		} catch {
			fallback();
		}
	};
	const unwatch = () => {
		if (!watching) return;
		watching = false;
		visible = false;
		observer?.disconnect();
		observer = undefined;
		document.removeEventListener("visibilitychange", sync);
	};
	const sync = () => {
		if (failed || !view) return;
		const onScreen = visible && !document.hidden && !lessMotion();
		try {
			if (live && !onScreen) {
				release();
				still();
			} else if (!live && onScreen && view.animated) {
				if (mounted) mounted.update(options(view, false));
				else {
					element.textContent = "";
					mounted = mountAvatar(element, options(view, false));
				}
				live = true;
				shown = { state: view.state, mood: view.mood };
				asked = shown;
				startBeat();
			}
		} catch {
			fallback();
			return;
		}
		// A scene that came to rest stays live while on screen: going still would swap the drawing and jump the pose.
		if (!live && !view.animated) unwatch();
	};
	const watch = () => {
		if (watching) return;
		watching = true;
		document.addEventListener("visibilitychange", sync);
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
			const identity =
				view !== undefined &&
				(view.definition !== next.definition ||
					view.color !== next.color ||
					view.size !== next.size ||
					view.material !== next.material);
			if (identity) failed = false;
			const flatChanged = view !== undefined && (view.material === "flat") !== (next.material === "flat");
			view = next;
			element.style.filter = onGlass(next.material) ? GLASS_FILTER : "";
			if (next.animated) watch();
			if (failed) return;
			if (flatChanged && !live) release();
			if (live && mounted) {
				try {
					// The library rebuilds its scene only if the geometry itself differs.
					if (identity)
						mounted.update({
							definition: next.definition,
							color: colourOn(next.color, next.material),
							material: next.material,
						});
				} catch {
					fallback();
					return;
				}
				advance();
			} else still();
			sync();
		},
		destroy() {
			unwatch();
			release();
			view = undefined;
			element.textContent = "";
		},
	};
}
