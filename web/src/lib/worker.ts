/**
 * The app's service worker (`/sw.js`), and keeping the page on the build the daemon serves. The worker keeps the shell
 * for when the daemon cannot be reached; a new build is a new worker (its cache's name is stamped with the build), which
 * takes over at once (`skipWaiting`, `clients.claim`). The page asks for it whenever the daemon may have changed (it
 * came back, the page came back into view) and reloads once a new worker took over, so it never runs on a stale shell.
 * A lazy chunk of an older build that is gone (`vite:preloadError`) reloads it too, once.
 *
 * The worker also serves the app's pages (DESIGN.md "The app"): the app writes a page into `PAGES` before framing it,
 * and only while a worker controls the app. The phone's shell has no worker: its web view answers the pages itself,
 * the same way, from what the app hands it (`storePage` and `pageServed` of `BandaPlugin`).
 */

import { useEffect, useState, useSyncExternalStore } from "react";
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

/** Whether the phone's shell answers this page's frames, which it does with no service worker. */
export const shellFrames = () => nativeShell() !== undefined;

/** Whether something answers this page's frames right now: the phone's shell, or a service worker that controls it. */
export const framesAnswered = () =>
	shellFrames() || ("serviceWorker" in navigator && navigator.serviceWorker.controller !== null);

function onControl(changed: () => void): () => void {
	if (!("serviceWorker" in navigator)) return () => undefined;
	navigator.serviceWorker.addEventListener("controllerchange", changed);
	return () => navigator.serviceWorker.removeEventListener("controllerchange", changed);
}

/**
 * `framesAnswered`, as it changes. A hard reload, a first load before the worker took over and a browser without one
 * have neither.
 */
export const useWorkerControl = () => useSyncExternalStore(onControl, framesAnswered, () => false);

/**
 * Whether a plain reload would have a worker serve the app's pages: one controls this window (were it unregistered
 * since, the app registers it again as it loads), or one is active for the app without controlling this window, which
 * is what a hard reload leaves. Asked of the browser, which alone tells that from a browser or a shell with no worker.
 */
export function useWorkerOnReload(): boolean {
	const served = useWorkerControl();
	const [ready, setReady] = useState(false);
	useEffect(() => {
		if (served || !("serviceWorker" in navigator)) return;
		let gone = false;
		void navigator.serviceWorker.getRegistration().then(
			(registration) => !gone && setReady(registration?.active != null),
			() => undefined,
		);
		return () => {
			gone = true;
		};
	}, [served]);
	return served || ready;
}

/** How many pages the cache keeps: the ones written last, since every framing writes its page again. */
const KEPT = 32;

/**
 * What a page's frame shows: the page inline where nothing answers its frames, or a load of the frame could not have
 * been the page; nothing until the page is stored where its frame is answered from; then the frame, never before.
 */
export const pageShown = (answered: boolean, stored: boolean, inline: boolean): "inline" | "nothing" | "frame" =>
	!answered || inline ? "inline" : stored ? "frame" : "nothing";

/** Write a page's document where the worker answers `path` from, and let go of the oldest beyond `KEPT`. */
export async function storePage(path: string, document: string): Promise<void> {
	const shell = nativeShell();
	if (shell !== undefined) return shell.storePage({ path, document });
	const pages = await caches.open(PAGES);
	await pages.put(path, new Response(document, { headers: { "content-type": "text/html; charset=utf-8" } }));
	const stored = await pages.keys();
	await Promise.all(stored.slice(0, -KEPT).map((old) => pages.delete(old)));
}

/**
 * Whether the worker can have answered a frame with the page at `path`: one is active for this app, and the page is
 * in its cache. Asked of the browser each time a frame loads, never remembered: a worker that was unregistered still
 * controls the app while the daemon answers its frames, and a page that reloads itself is answered from the cache
 * as it is by then.
 */
export async function pageServed(path: string): Promise<boolean> {
	const shell = nativeShell();
	if (shell !== undefined) return (await shell.pageServed({ path })).served;
	const registration = await navigator.serviceWorker.getRegistration();
	if (registration?.active == null) return false;
	return (await (await caches.open(PAGES)).match(path)) !== undefined;
}
