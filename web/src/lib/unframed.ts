/**
 * The app's first module: it runs only as a window of its own. Nothing frames the app (the daemon and the app's own
 * origin say `frame-ancestors 'none'`, which a meta policy cannot), so the app inside a frame is a page that navigated
 * its frame to it: it stops here, before any module reads the token or the app's storage.
 */
if (window.top !== window.self) {
	document.documentElement.replaceChildren();
	throw new Error("banda runs in a window of its own, never in a frame");
}
