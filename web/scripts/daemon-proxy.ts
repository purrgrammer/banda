import type { Plugin, ProxyOptions } from "vite";

/** What the dev server passes to the daemon on `port`: the API, and the icons it derives from the first agent's face. */
export function daemonProxy(port: string | number): Record<string, ProxyOptions> {
	const target = `http://127.0.0.1:${port}`;
	return {
		// the daemon checks Host and Origin, so the proxy speaks as the daemon's own origin
		"/api": { target, changeOrigin: true, headers: { origin: target } },
		"^/(?:icon(?:-maskable)?\\.svg|icon-(?:192|512|maskable-512)\\.png|apple-touch-icon\\.png|manifest\\.webmanifest)$":
			{
				target,
				changeOrigin: true,
			},
	};
}

/** With no daemon named, the API says so: never a guess at the default port, where the owner's own banda runs. */
export const noDaemon = (): Plugin => ({
	name: "no-daemon",
	apply: "serve",
	configureServer(server) {
		if (server.config.server.proxy?.["/api"] !== undefined) return;
		server.middlewares.use("/api", (_req, res) => {
			res.writeHead(502, { "content-type": "application/json" });
			res.end(JSON.stringify({ error: "No daemon: set BANDA_PORT to the one this page should talk to." }));
		});
	},
});
