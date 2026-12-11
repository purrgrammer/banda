/**
 * Which agents are glad right now: for one beat after something the owner did that the agent would be glad of (the owner
 * approved its draft). Kept in the page, never stored: gladness is a moment, not a fact about the agent.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HAPPY_BEAT_MS } from "../avatar/scene.ts";

/** Until when each agent is glad (epoch ms). */
const until = new Map<string, number>();
const listeners = new Set<() => void>();
const tell = () => {
	for (const listener of listeners) listener();
};

/** Glad now, by the moments it was gladdened: pure, for the hook and its test. */
export const gladAt = (moments: ReadonlyMap<string, number>, agent: string | undefined, now: number): boolean =>
	agent !== undefined && (moments.get(agent) ?? Number.NEGATIVE_INFINITY) > now;

/** The agent is glad for one beat, from now. */
export function gladden(agent: string | undefined, now = Date.now()): void {
	if (agent === undefined) return;
	until.set(agent, now + HAPPY_BEAT_MS);
	tell();
	setTimeout(() => {
		if ((until.get(agent) ?? 0) <= Date.now()) until.delete(agent);
		tell();
	}, HAPPY_BEAT_MS);
}

/** For a yes of the owner's, once it went through: its agent is glad, and the result passes on unchanged. */
export const gladOnYes =
	(agent: string | undefined) =>
	<T>(result: T): T => {
		gladden(agent);
		return result;
	};

export function useGlad(agent: string | undefined): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => gladAt(until, agent, Date.now()),
		() => false,
	);
}

/** A face of its own glad for one beat each time `cheer` is called: a preview whose face was just chosen. */
export function useGladBeat(): readonly [boolean, () => void] {
	const [glad, setGlad] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => {
		return () => clearTimeout(timer.current);
	}, []);
	const cheer = useCallback(() => {
		clearTimeout(timer.current);
		setGlad(true);
		timer.current = setTimeout(() => setGlad(false), HAPPY_BEAT_MS);
	}, []);
	return [glad, cheer];
}
