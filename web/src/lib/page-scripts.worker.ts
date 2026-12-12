/**
 * Reads a page's scripts (`pageScripts`) off the app's thread: a page parses in time that grows with how deep it is,
 * and the app must not wait on it. It first names the elements its parser knows (`ELEMENTS`), whose handlers the app
 * reads and hands over with the page.
 */
import type { Handlers } from "./artifacts.ts";
import { ELEMENTS, pageScripts } from "./page-scripts.ts";

self.postMessage(ELEMENTS);
self.onmessage = ({ data }: MessageEvent<{ page: string; handlers: Handlers }>) =>
	self.postMessage(pageScripts(data.page, data.handlers));
