// A `download` event in Vercel Web Analytics for every install link clicked, naming the platform and the release:
// one listener on the document, so the hero's shortcut, the platform row, the downloads section and the footer all
// count, whichever is clicked. The analytics script and the `va` queue are index.html's; nothing else is sent.
import { downloadOf } from "./downloads.ts";

declare global {
	interface Window {
		va?: (...args: unknown[]) => void;
	}
}

document.addEventListener("click", (event) => {
	const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
	if (!(anchor instanceof HTMLAnchorElement)) return;
	const download = downloadOf(anchor.href, anchor.dataset.file);
	if (download) window.va?.("event", { name: "download", data: download });
});
