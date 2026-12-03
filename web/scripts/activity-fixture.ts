/** Opt-in private specimen data. Never bundled or copied into web/dist. The source is a fork's recorded data. */
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

/** Who may read the private data: a page of the dev server itself, on this computer, never another origin. */
export const sameDevOrigin = (host: string, origin: string | undefined): boolean =>
	/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) && (!origin || origin === `http://${host}`);

/** The dev server's answer for `/__specimen/activity`: the recorded file at `path`, to the dev server's own pages only. */
export function activityHandler(path: string | undefined): (req: IncomingMessage, res: ServerResponse) => void {
	return (req, res) => {
		if (!sameDevOrigin(req.headers.host ?? "", req.headers.origin)) {
			res.statusCode = 403;
			res.end();
			return;
		}
		res.setHeader("cache-control", "no-store");
		res.setHeader("cross-origin-resource-policy", "same-origin");
		res.setHeader("content-type", "application/json");
		if (!path || req.method !== "GET") {
			res.statusCode = 404;
			res.end(JSON.stringify({ error: "No private conversation loaded in this preview." }));
			return;
		}
		void readFile(path).then(
			(data) => res.end(data),
			() => {
				res.statusCode = 404;
				res.end(JSON.stringify({ error: "The private conversation is unavailable." }));
			},
		);
	};
}

export function activityFixture(path: string | undefined): Plugin {
	return {
		name: "banda:private-activity-specimen",
		apply: "serve",
		configureServer(server) {
			server.middlewares.use("/__specimen/activity", activityHandler(path));
		},
	};
}
