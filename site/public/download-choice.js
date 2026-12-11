// The hero's download shortcut, chosen from the device alone: the links are published in the HTML by
// scripts/site-downloads.ts, and this only picks one of them, or the platform chooser. A classic script, not a module,
// so it runs in the page's order, before the inline script that calls it and before the page's modules (band.ts and
// page.ts), whatever happens to them; test/download-choice.test.ts runs it in Node.
((root) => {
	const CHOOSER = { href: "#downloads", label: "Choose your platform" };
	// an iPhone or an iPad has no app to install: the web app is the way in
	const WEB_APP = { href: "https://app.banda.rocks/", label: "Open the web app" };
	const RELEASES = { href: "https://github.com/purrgrammer/banda/releases", label: "View releases" };
	const NAMES = { mac: "macOS (Apple silicon)", linux: "Linux (Debian, Ubuntu, x64)", android: "Android" };
	const EXTENSIONS = { mac: "dmg", linux: "deb", android: "apk" };

	/** Whether a device is an iPhone or an iPad, which reports itself as a Mac with touch. */
	const isIos = (device) =>
		/iPhone|iPad/.test(device.ua) || (/mac/.test(device.platform.toLowerCase()) && device.maxTouchPoints > 1);

	/** The system a device runs, by its user agent and platform: "mac", "linux", "android", or null for any other. */
	function systemOf(device) {
		const ua = device.ua;
		const platform = device.platform.toLowerCase();
		const os =
			/mac/.test(platform) || /Mac OS X/.test(ua) ? "mac" : /linux/.test(platform) || /Linux/.test(ua) ? "linux" : null;
		if (/Android/.test(ua)) return "android";
		if (isIos(device)) return null;
		return os;
	}

	/**
	 * The shortcut for `device` ({ ua, platform, maxTouchPoints, architecture? }), `find` giving the href published for a
	 * file key ("desktop/linux/x64/deb"), or undefined: that file, else the chooser; on Linux x64 with no Debian desktop
	 * published, the releases; on an iPhone or an iPad, the web app. The high-entropy `architecture`, once known, decides a desktop's, never a phone's.
	 * A file names its `system`, so the page can tell a Mac's download from the others.
	 */
	function chooseDownload(device, find) {
		const os = systemOf(device);
		if (!os) return isIos(device) ? WEB_APP : CHOOSER;
		const platform = device.platform.toLowerCase();
		let arch =
			os === "mac" || os === "android"
				? "arm64"
				: /aarch64|arm64|armv[5-8]/i.test(`${platform} ${device.ua}`)
					? "arm64"
					: "x64";
		if (device.architecture && os !== "android") arch = device.architecture === "arm" ? "arm64" : "x64";
		const href = find(`${os === "android" ? "phone" : "desktop"}/${os}/${arch}/${EXTENSIONS[os]}`);
		if (!href) return os === "linux" && arch === "x64" ? RELEASES : CHOOSER;
		return { href: href, label: `Download for ${NAMES[os]}`, system: os };
	}

	root.bandaDownload = { systemOf: systemOf, chooseDownload: chooseDownload };
})(typeof window === "undefined" ? globalThis : window);
