/**
 * The app's content security policy (DESIGN.md "The app"), here alone so the Vite config can import it. The daemon
 * serves the app with `APP_POLICY` as a header; the build also writes it into `index.html` as a `<meta>`, so the app
 * holds to it where no daemon serves it: the phone's shell loads the bundled files from its own local server. A meta
 * policy cannot say `frame-ancestors`, so the header adds it.
 *
 * What the app's frames may load is `FRAME_POLICY`: its own origin. A page is framed at `/page/<artifact>/<version>`,
 * which the app's service worker answers with a document that sandboxes itself (`web/public/sw.js`); every other frame
 * request, from the worker or from the daemon where none answers, and `/page/*` however it is asked for, gets
 * `INERT_POLICY`. Where no worker controls the app it frames a sandboxed `srcdoc` instead, which no request loads.
 */
export const FRAME_POLICY = "frame-src 'self'";

/** What answers a frame request that is not a page the worker holds: a sandboxed document that runs and loads nothing. */
export const INERT_POLICY = "sandbox; default-src 'none'";

/**
 * The headers a frame is answered with under `policy`, wherever it is answered: the app's service worker and the phone's
 * shell (`FRAMES`, web/vite.config.ts), and the daemon's inert answer.
 */
export const frameHeaders = (policy: string) => ({
	"content-type": "text/html; charset=utf-8",
	"content-security-policy": policy,
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"cache-control": "no-store",
});

/** The policy the app holds to wherever it runs. */
export const APP_POLICY = [
	"default-src 'self'",
	"img-src 'self' data: blob: https:",
	// audio and video play from the bytes the page fetched with the token, as an object URL
	"media-src 'self' blob:",
	// the page reads back what it made itself (a file attached in the composer, as a blob: URL); nothing else
	"connect-src 'self' blob:",
	"style-src 'self' 'unsafe-inline'",
	"object-src 'none'",
	"base-uri 'none'",
	FRAME_POLICY,
].join("; ");

/** What the daemon sends: the app's policy, and that no other page may frame the app. */
export const SERVED_POLICY = `${APP_POLICY}; frame-ancestors 'none'`;

/**
 * The app's policy on an origin of its own (web/vercel.json), where it is a device through a browser's Iroh endpoint
 * (`web/src/lib/browser-shell.ts`): the app's policy, and no more than that endpoint needs. It is WebAssembly, so the
 * page may compile it; and it reaches n0's relays, and n0's lookup of where an endpoint is, which the page may connect
 * to. A daemon reached through a relay of the owner's own needs a build whose policy names that relay.
 */
export const HOSTED_POLICY = APP_POLICY.replace(
	"default-src 'self'",
	"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
).replace("connect-src 'self' blob:", "connect-src 'self' blob: https://*.iroh.link wss://*.iroh.link");

/** What the app's own origin sends: that policy, and that no other page may frame the app. */
export const HOSTED_SERVED_POLICY = `${HOSTED_POLICY}; frame-ancestors 'none'`;
