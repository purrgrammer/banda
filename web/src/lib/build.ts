/** The build this app is, which web/vite.config.ts names: undefined where it named none (a test's run). */
declare const __BANDA_BUILD__: { version: string; commit: string | undefined } | undefined;

/** This app's build in words, as a report quotes it: "0.1.0 (abc1234)", or the version alone with no commit. */
export function appBuild(): string {
	if (typeof __BANDA_BUILD__ === "undefined") return "development";
	const { version, commit } = __BANDA_BUILD__;
	return commit === undefined ? version : `${version} (${commit})`;
}
