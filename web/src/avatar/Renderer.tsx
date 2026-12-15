import type { AvatarDefinition, AvatarMood } from "open-bot-avatar";
import { useEffect, useRef } from "react";
import type { Finish } from "../lib/prefs.ts";
import { useMaterial } from "./material.ts";
import { createFaceScene, type FaceScene } from "./scene.ts";
import type { Drawn } from "./states.ts";

/** A change of state reaches the scene on screen; it never mounts the face again. */
export function AvatarRenderer({
	definition,
	color,
	size,
	animated = false,
	state = "idle",
	mood = "neutral",
	rest,
	finish,
	place,
	follows = false,
	fill = false,
}: {
	definition: AvatarDefinition;
	color: string;
	size: number;
	animated?: boolean;
	state?: Drawn;
	mood?: AvatarMood;
	/** The state it settles into once its look has played (face-words LOOKS). */
	rest?: Drawn | undefined;
	/** A finish to preview; else this device's. */
	finish?: Finish;
	/** The chat whose news it shows (`Seen.place`). */
	place?: string | undefined;
	/** Looks at the pointer, and stays alive at rest. */
	follows?: boolean;
	/** Fill the box around it instead of `size` pixels: a face sized from the text it sits in. */
	fill?: boolean;
}) {
	const host = useRef<HTMLSpanElement>(null);
	const scene = useRef<FaceScene | undefined>(undefined);
	const material = useMaterial(finish);
	useEffect(() => {
		const element = host.current;
		if (!element) return;
		scene.current ??= createFaceScene(element);
		scene.current.show({
			definition,
			color,
			size,
			animated: animated || follows,
			state,
			mood,
			rest,
			material,
			follows,
			place,
		});
	}, [definition, color, size, animated, state, mood, rest, material, follows, place]);
	useEffect(() => {
		return () => {
			scene.current?.destroy();
			scene.current = undefined;
		};
	}, []);
	return fill ? (
		<span
			ref={host}
			aria-hidden="true"
			className="block size-full [&_svg]:block [&_svg]:size-full [&_canvas]:size-full"
		/>
	) : (
		<span ref={host} aria-hidden="true" className="inline-block shrink-0" style={{ width: size, height: size }} />
	);
}
