/**
 * What the window may ask Electron for (Electron's word is "permission": notifications, the microphone, the
 * clipboard), from the daemon's own origin only, and granted to its main frame only: never to an artifact's frame,
 * whose document is at the daemon's address too. A check names no frame for some permissions (a `notifications`
 * check is made on behalf of no document), so only a request is held to the main frame. Pure, so it is tested
 * without Electron: main.ts hands these what its handlers are given.
 */

const PERMITTED = new Set(["notifications", "media", "clipboard-sanitized-write", "fullscreen"]);

/**
 * Whether an address is on the daemon's origin, compared as origins: Electron names one with a trailing slash. An
 * opaque origin ("null": a sandboxed frame, a `data:` address) is nobody's, so it never matches.
 */
export const onOrigin = (address: string, origin: string | undefined): boolean =>
	origin !== undefined && origin !== "null" && URL.canParse(address) && new URL(address).origin === origin;

/** A check: whether the page at `requestingOrigin` has `permission`, with the daemon at `origin`. */
export const checkAllowed = (permission: string, requestingOrigin: string, origin: string | undefined): boolean =>
	PERMITTED.has(permission) && onOrigin(requestingOrigin, origin);

/** A request: whether to grant `permission` to the frame at `requestingUrl`, with the daemon at `origin`. */
export const requestAllowed = (
	permission: string,
	isMainFrame: boolean,
	requestingUrl: string,
	origin: string | undefined,
): boolean => PERMITTED.has(permission) && isMainFrame && onOrigin(requestingUrl, origin);
