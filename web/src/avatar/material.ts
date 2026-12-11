/**
 * A finish's name, as the device keeps it, to the library's material, which is code: loaded only once a device picks
 * it, so a flat face costs nothing. Until it arrives, and where it cannot load, the face is flat.
 */
import type { AvatarMaterial } from "open-bot-avatar/dom";
import { useEffect, useState } from "react";
import { type Finish, useFinish } from "../lib/prefs.ts";

const loaded = new Map<Finish, AvatarMaterial>([["flat", "flat"]]);

export function loadMaterial(name: Finish): Promise<AvatarMaterial> {
	const known = loaded.get(name);
	if (known !== undefined) return Promise.resolve(known);
	const load =
		name === "fluffy"
			? import("open-bot-avatar/materials/fluffy").then((module) => module.fluffy)
			: import("open-bot-avatar/materials/glass").then((module) => module.glass);
	return load.then(
		(material) => {
			loaded.set(name, material);
			return material;
		},
		(): AvatarMaterial => "flat",
	);
}

/** The material a face draws with: this device's finish, or the one asked for (a preview), once loaded. */
export function useMaterial(asked?: Finish): AvatarMaterial {
	const device = useFinish();
	const name = asked ?? device;
	const [material, setMaterial] = useState<AvatarMaterial>(() => loaded.get(name) ?? "flat");
	useEffect(() => {
		let current = true;
		void loadMaterial(name).then((next) => {
			if (current) setMaterial(next);
		});
		return () => {
			current = false;
		};
	}, [name]);
	return material;
}
