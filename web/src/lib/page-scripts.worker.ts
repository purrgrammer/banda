/**
 * Reads a page's scripts (`pageScripts`) off the app's thread: a page parses in time that grows with how deep it is,
 * and the app must not wait on it. It names the elements of the page that may have handlers, whose handlers the app
 * reads and hands over, then answers.
 */
import type { Handlers } from "./artifacts.ts";
import { pageScripts } from "./page-scripts.ts";

let read: ReturnType<typeof pageScripts> | undefined;
self.onmessage = ({ data }: MessageEvent<{ page: string } | { handlers: Handlers }>) => {
	if ("page" in data) {
		read = pageScripts(data.page);
		self.postMessage(read.elements);
	} else self.postMessage(read?.scripts(data.handlers));
};
