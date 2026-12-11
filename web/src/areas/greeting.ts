/**
 * The lead's greeting in the app (DESIGN.md "The app"): how it stands, read when first run shows it and again every two
 * seconds while one runs, as the providers are read on that screen; asking for one, and entering without one. First
 * run ends once the daemon says it is answered or skipped; a failure waits for the owner, with nothing to poll for.
 */
import { useEffect, useSyncExternalStore } from "react";
import { api, type GreetingView } from "../lib/api.ts";

let greeting: GreetingView | undefined;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();

function show(next: GreetingView) {
	greeting = next;
	for (const listener of listeners) listener();
}

/** Read the greeting again; one read at a time. A failed read leaves what was shown. */
export function readGreeting(): Promise<void> {
	reading ??= api<GreetingView>("/greeting")
		.then(show, () => {})
		.finally(() => {
			reading = undefined;
		});
	return reading;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	if (listeners.size === 1) void readGreeting();
	return () => listeners.delete(listener);
}

/** The greeting, once read; read again every two seconds while one runs, so its end shows. */
export function useGreeting(): GreetingView | undefined {
	const view = useSyncExternalStore(subscribe, () => greeting);
	const running = view?.state === "running";
	useEffect(() => {
		if (!running) return;
		const timer = setInterval(() => void readGreeting(), 2000);
		return () => clearInterval(timer);
	}, [running]);
	return view;
}

/** Ask for the greeting: the daemon starts one unless one runs, answered or was skipped; the greeting as it is after. */
export async function requestGreeting(): Promise<GreetingView> {
	const view = await api<GreetingView>("/greeting", { method: "POST" });
	show(view);
	return view;
}

/** Enter without a greeting: one under way is stopped; the greeting as it is after. */
export async function skipGreeting(): Promise<GreetingView> {
	const view = await api<GreetingView>("/greeting/skip", { method: "POST" });
	show(view);
	return view;
}
