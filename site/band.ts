// The hero's band: each face is mounted live, follows the pointer, and drifts between banda's looks at its own random
// pace. Asked for less motion, each stands still in its picture's look and follows nothing.
import { getExample, renderAvatarSvg } from "open-bot-avatar";
import { mountAvatar } from "open-bot-avatar/dom";
import { beatOf } from "../web/src/avatar/scene.ts";
import { lookOf, stillOf } from "../web/src/chat/face-words.ts";
import type { FaceState } from "../web/src/chat/types.ts";
import { BAND, GAP, HEIGHT } from "./band-layout.ts";

/** What the hero shows the band doing: mostly at ease, at times at work, waiting on you, back with news, or glad. */
const DRIFT: readonly { readonly look: FaceState; readonly glad?: true }[] = [
	{ look: "idle" },
	{ look: "idle" },
	{ look: "working" },
	{ look: "waiting" },
	{ look: "said" },
	{ look: "idle", glad: true },
];
const pick = <T>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)] as T;
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Every `.band` on the page draws it: the hero at full size, a step at `data-scale`, or only `data-only`'s member.
for (const row of document.querySelectorAll<HTMLElement>(".band")) {
	const scale = Number(row.dataset.scale ?? 1);
	const members = row.dataset.only ? BAND.filter((member) => member.name === row.dataset.only) : BAND;
	row.style.gap = `${GAP * scale}px`;
	const tallest = row.dataset.only ? Math.max(...members.map((member) => member.size + member.lift)) : HEIGHT;
	row.style.height = `${tallest * scale}px`;
	members.forEach((member, index) => {
		const definition = getExample(member.shape);
		if (!definition) return;
		const host = document.createElement("span");
		host.style.cssText = `--size: ${member.size * scale}px; --lift: ${member.lift * scale}px; --tilt: ${member.tilt}deg; animation-delay: ${index * 60}ms`;
		row.append(host);
		if (lessMotion) {
			const pose = stillOf(lookOf(member.still.look, member.still.glad));
			host.innerHTML = renderAvatarSvg(definition, { color: member.color, ...pose, reducedMotion: true });
			return;
		}
		const avatar = mountAvatar(host, { definition, color: member.color, followPointer: true, label: "" });
		const drift = () => {
			const next = pick(DRIFT);
			const look = lookOf(next.look, next.glad);
			avatar.update({ state: look.state, mood: look.mood });
			// as in the app: a look plays whole, and news is celebrated once, then rests
			const beat = beatOf(look);
			const { rest } = look;
			if (rest !== undefined) setTimeout(() => avatar.update({ state: rest }), beat);
			setTimeout(drift, beat + 1800 + Math.random() * 4200);
		};
		setTimeout(drift, Math.random() * 2500);
	});
}
