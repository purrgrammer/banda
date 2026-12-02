// The hero's band: each face is mounted live, follows the pointer, and drifts between its moods at its own random pace.
import { type AvatarMotion, getExample } from "open-bot-avatar";
import { mountAvatar } from "open-bot-avatar/dom";
import { BAND, GAP, HEIGHT } from "./band-layout.ts";

const MOODS: AvatarMotion[] = ["idle", "idle", "thinking", "happy"];
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)] as T;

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
		const avatar = mountAvatar(host, { definition, color: member.color, mood: "idle", followPointer: true, label: "" });
		const drift = () => {
			avatar.update({ mood: pick(MOODS) });
			setTimeout(drift, 1800 + Math.random() * 4200);
		};
		setTimeout(drift, Math.random() * 2500);
	});
}
