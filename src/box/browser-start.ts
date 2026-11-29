import { readFileSync } from "node:fs";

export const BROWSER_UID = 65533;

const PREFERENCES = JSON.stringify({
	credentials_enable_service: false,
	credentials_enable_autosignin: false,
	profile: { password_manager_enabled: false },
	autofill: { enabled: false, profile_enabled: false, credit_card_enabled: false },
	session: { restore_on_startup: 5 },
	signin: { allowed: false },
	browser: { enable_spellchecking: false },
	search: { suggest_enabled: false },
});

const bandaVersion = (): string =>
	(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;

/**
 * The browser says what it is (DESIGN.md "The browser"): Chromium's own desktop Linux user agent without "Headless", so it
 * agrees with the client hints Chromium sends (which never say headless), and a `banda/<version>` token naming the agent.
 * `chromium` is the major version of the Chromium installed, read at start (`CHROMIUM_MAJOR`), so a new pin of Debian's
 * package in box/Dockerfile needs no change here.
 */
export function userAgent(chromium: string, banda: string = bandaVersion()): string {
	if (!/^[0-9A-Za-z.+-]+$/.test(banda)) throw new Error("Invalid banda version");
	return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromium}.0.0.0 Safari/537.36 banda/${banda}`;
}

/**
 * Shell: the major version of the Chromium installed, from its Debian package (the pin in box/Dockerfile,
 * "156.0.8078.73-1~deb12u1"): a tenth of a second, where asking `chromium --version` takes one and a half.
 */
export const CHROMIUM_MAJOR = `dpkg-query -W -f='\${Version}' chromium 2>/dev/null | sed -n 's/^\\([0-9][0-9]*\\)\\..*/\\1/p'`;

/**
 * Whether the browser offers a page's own tools (WebMCP, a prototype, off unless the daemon's environment says
 * `BANDA_WEBMCP=1`): Chromium started with its experimental `WebMCP` feature, the declarative (form) half kept off.
 * Without `toolId` in the browser's DevTools (no binary at hand has it), `1` only lists them. `unsafe-by-name`, for a
 * developer's spike alone, also calls by name: whatever is registered under it when the browser gets the command runs,
 * which may not be the registration listed.
 */
export function webmcpSetting(env: NodeJS.ProcessEnv = process.env): { readonly byName: boolean } | undefined {
	const value = env.BANDA_WEBMCP;
	if (value === "1") return { byName: false };
	if (value === "unsafe-by-name") return { byName: true };
	return undefined;
}

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** Chromium's private UID imports the proxy CA and exposes CDP only on its inherited pipe. */
export function browserStart({
	agent,
	proxy,
	trust,
	webmcp = webmcpSetting() !== undefined,
}: {
	readonly agent: string;
	readonly proxy: string;
	readonly trust: string;
	readonly webmcp?: boolean;
}): string {
	if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(agent)) throw new Error("Invalid browser agent id");
	const root = `/browser/agents/${agent}`;
	const profile = `${root}/profile`;
	const mine = `tr '\\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -qF -- "--user-data-dir=${profile} "`;
	return [
		"set -e",
		"export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"umask 077",
		`export HOME=${root}/home`,
		`for i in 1 2 3 4 5 6 7 8 9 10; do found=; for pid in $(pgrep -x chromium || true); do if ${mine}; then kill "$pid" 2>/dev/null || true; found=1; fi; done; [ -n "$found" ] || break; sleep 0.3; done`,
		`mkdir -p ${profile}/Default "$HOME/.pki/nssdb"`,
		`rm -f ${profile}/Singleton*`,
		`prefs=${profile}/Default/Preferences`,
		`if [ -s "$prefs" ] && jq -e . "$prefs" >/dev/null 2>&1; then jq '. * ${PREFERENCES}' "$prefs" > "$prefs.new"; else echo '${PREFERENCES}' > "$prefs.new"; fi`,
		'mv "$prefs.new" "$prefs"',
		'[ -f "$HOME/.pki/nssdb/cert9.db" ] || certutil -d "sql:$HOME/.pki/nssdb" -N --empty-password',
		'certutil -d "sql:$HOME/.pki/nssdb" -D -n banda >/dev/null 2>&1 || true',
		`certutil -d "sql:$HOME/.pki/nssdb" -A -n banda -t C,, -i ${quote(trust)}`,
		`major=$(${CHROMIUM_MAJOR})`,
		'[ -n "$major" ] || { echo "banda: no Chromium version" >&2; exit 1; }',
		"exec 3<&0 4>&1 1>&2",
		[
			"exec chromium --headless=new --remote-debugging-pipe --no-sandbox --disable-dev-shm-usage",
			`--user-data-dir=${profile} --proxy-server=${quote(`http://${proxy}`)} --no-first-run --no-default-browser-check`,
			"--disable-background-networking --disable-component-update --disable-sync --disable-breakpad",
			// one --disable-features only: Chromium keeps the last of a switch given twice
			`--disable-features=IsolateOrigins,site-per-process,Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,AccountConsistency${webmcp ? ",DeclarativeWebMCP --enable-features=WebMCP" : ""}`,
			"--disable-site-isolation-trials --password-store=basic --use-mock-keychain --window-size=1280,800",
			"--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows",
			`--hide-scrollbars --mute-audio --user-agent="${userAgent("$major")}" about:blank`,
		].join(" "),
	].join("\n");
}
