/**
 * Which agents are glad right now: for one beat after something the owner did that the agent would be glad of (the owner
 * approved its draft). Kept in the page, never stored: gladness is a moment, not a fact about the agent.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HAPPY_BEAT_MS } from "../avatar/scene.ts";
import type { Glad } from "../chat/face-words.ts";

/** Until when each agent is glad (epoch ms), and how: glad, or nodding after a yes of the owner's. */
const until = new Map<string, { readonly at: number; readonly glad: "glad" | "nod" }>();
const listeners = new Set<() => void>();
const tell = () => {
	for (const listener of listeners) listener();
};

/** Glad now, by the moments it was gladdened: pure, for the hook and its test. */
export const gladAt = (
	moments: ReadonlyMap<string, { readonly at: number; readonly glad: "glad" | "nod" }>,
	agent: string | undefined,
	now: number,
): Glad => {
	const moment = agent === undefined ? undefined : moments.get(agent);
	if (moment === undefined || moment.at <= now) return false;
	return moment.glad === "nod" ? "nod" : true;
};

/** The agent is glad for one beat, from now. */
export function gladden(agent: string | undefined, glad: "glad" | "nod" = "glad", now = Date.now()): void {
	if (agent === undefined) return;
	until.set(agent, { at: now + HAPPY_BEAT_MS, glad });
	tell();
	setTimeout(() => {
		if ((until.get(agent)?.at ?? 0) <= Date.now()) until.delete(agent);
		tell();
	}, HAPPY_BEAT_MS);
}

/** For a yes of the owner's, once it went through: its agent nods, glad, and the result passes on unchanged. */
export const gladOnYes =
	(agent: string | undefined) =>
	<T>(result: T): T => {
		gladden(agent, "nod");
		return result;
	};

export function useGlad(agent: string | undefined): Glad {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => gladAt(until, agent, Date.now()),
		() => false,
	);
}

/**
 * A face of its own glad for one beat each time `cheer` is called: a preview whose face was just chosen. `met`: glad as
 * it first shows, too, as an agent is that meets the owner.
 */
export function useGladBeat(met = false): readonly [boolean, () => void] {
	const [glad, setGlad] = useState(met);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => {
		if (met) timer.current = setTimeout(() => setGlad(false), HAPPY_BEAT_MS);
		return () => clearTimeout(timer.current);
	}, [met]);
	const cheer = useCallback(() => {
		clearTimeout(timer.current);
		setGlad(true);
		timer.current = setTimeout(() => setGlad(false), HAPPY_BEAT_MS);
	}, []);
	return [glad, cheer];
}
