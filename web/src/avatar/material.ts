/**
 * A finish's name, as the device keeps it, to the library's material, which is code: loaded only once a device picks
 * it, so a flat face costs nothing. Until it arrives, and where it cannot load, the face is flat.
 */
import type { AvatarMaterial, CanvasMaterial } from "open-bot-avatar/dom";
import { useEffect, useState } from "react";
import { type Finish, useFinish } from "../lib/prefs.ts";

const loaded = new Map<Finish, AvatarMaterial>([["flat", "flat"]]);
/** Under way, so the faces that ask together are given one material: the library keeps what it drew per material. */
const loading = new Map<Finish, Promise<AvatarMaterial>>();

/**
 * The material with its image taken one pixel further in on every side. The library renders every face in a corner of
 * one shared canvas and copies it from there; turned, the copy blends its edge with the pixels beside it, another
 * face's, which showed as a hairline next to a face at work. The image's own outermost pixels are always empty (the
 * library keeps room around a body), so nothing of the face is lost, and what is kept lands exactly where it did.
 * Harmless once the library does it itself (0.5.2 does not), and then to be removed.
 */
export function withoutSeam(material: CanvasMaterial): CanvasMaterial {
	return {
		...material,
		render(...args) {
			const image = material.render(...args);
			if (image === null) return null;
			const { x, y, size, radius } = image;
			return { ...image, x: x + 1, y: y + 1, size: size - 2, radius: (radius * (size - 2)) / size };
		},
	};
}

export function loadMaterial(name: Finish): Promise<AvatarMaterial> {
	const known = loaded.get(name);
	if (known !== undefined) return Promise.resolve(known);
	const under = loading.get(name);
	if (under !== undefined) return under;
	const load = (
		name === "fluffy"
			? import("open-bot-avatar/materials/fluffy").then((module) => withoutSeam(module.fluffy))
			: import("open-bot-avatar/materials/glass").then((module) => withoutSeam(module.glass))
	).then(
		(material): AvatarMaterial => {
			loaded.set(name, material);
			return material;
		},
		(): AvatarMaterial => {
			// asked for again, it is tried again
			loading.delete(name);
			return "flat";
		},
	);
	loading.set(name, load);
	return load;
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
