/**
 * Reads a page's scripts (`pageScripts`) off the app's thread: a page parses in time that grows with how deep it is,
 * and the app must not wait on it.
 */
import { type Handlers, pageScripts } from "./artifacts.ts";

self.onmessage = ({ data }: MessageEvent<{ page: string; handlers: Handlers }>) =>
	self.postMessage(pageScripts(data.page, data.handlers));
