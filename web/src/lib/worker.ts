/**
 * The app's service worker (`/sw.js`), and keeping the page on the build the daemon serves. The worker keeps the shell
 * for when the daemon cannot be reached; a new build is a new worker (its cache's name is stamped with the build), which
 * takes over at once (`skipWaiting`, `clients.claim`). The page asks for it whenever the daemon may have changed (it
 * came back, the page came back into view) and reloads once a new worker took over, so it never runs on a stale shell.
 * A lazy chunk of an older build that is gone (`vite:preloadError`) reloads it too, once.
 *
 * The worker also serves the app's pages (DESIGN.md "The app"): the app writes a page into `PAGES` before framing it,
 * and only while a worker controls the app.
 */

import { useSyncExternalStore } from "react";
import { PAGES } from "./artifacts.ts";
import { nativeShell } from "./transport.ts";

const RELOADED = "banda.reloaded";

/** Register the worker, in a built app only: a dev server serves no worker, and the phone's shell carries its files. */
export function registerWorker(): void {
	if (!import.meta.env.PROD || !("serviceWorker" in navigator) || nativeShell() !== undefined) return;
	// a page the worker already controlled reloads when a new one takes over; the first install changes nothing
	const controlled = navigator.serviceWorker.controller !== null;
	navigator.serviceWorker.addEventListener("controllerchange", () => {
		if (controlled) location.reload();
	});
	addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));
	addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") checkForUpdate();
	});
	addEventListener("vite:preloadError", (event) => {
		try {
			if (sessionStorage.getItem(RELOADED) === location.href) return;
			sessionStorage.setItem(RELOADED, location.href);
		} catch {
			// no storage: reload anyway; a second failure shows as the chunk's error
		}
		event.preventDefault();
		location.reload();
	});
}

/** Ask whether the daemon serves a new build: if it does, its worker installs, takes over, and the page reloads. */
export function checkForUpdate(): void {
	if (!import.meta.env.PROD || !("serviceWorker" in navigator) || nativeShell() !== undefined) return;
	void navigator.serviceWorker
		.getRegistration()
		.then((registration) => registration?.update())
		.catch(() => undefined);
}

const controlled = () => "serviceWorker" in navigator && navigator.serviceWorker.controller !== null;

function onControl(changed: () => void): () => void {
	if (!("serviceWorker" in navigator)) return () => undefined;
	navigator.serviceWorker.addEventListener("controllerchange", changed);
	return () => navigator.serviceWorker.removeEventListener("controllerchange", changed);
}

/**
 * Whether a service worker controls this page right now, and so answers its frames. A hard reload, a first load before
 * the worker took over, a browser without one and the phone's shell have none.
 */
export const useWorkerControl = () => useSyncExternalStore(onControl, controlled, () => false);

/** How many pages the cache keeps: the ones written last, since every framing writes its page again. */
const KEPT = 32;

/** Write a page's document where the worker answers `path` from, and let go of the oldest beyond `KEPT`. */
export async function storePage(path: string, document: string): Promise<void> {
	const pages = await caches.open(PAGES);
	await pages.put(path, new Response(document, { headers: { "content-type": "text/html; charset=utf-8" } }));
	const stored = await pages.keys();
	await Promise.all(stored.slice(0, -KEPT).map((old) => pages.delete(old)));
}
