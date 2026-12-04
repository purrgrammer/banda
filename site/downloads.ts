// What a link on the landing page installs, from its address alone: the platform a `download` event names and, for a
// release file, the release it came from. scripts/site-downloads.ts writes the release links into index.html, each
// tagged `data-file="kind/os/arch/ext"`; the hero button copies one of those addresses without the tag; the release
// pages on GitHub count as "github", the web app as "web" and Zapstore as "zapstore".

const RELEASES = "https://github.com/purrgrammer/banda/releases";
const OTHERS: Record<string, string> = {
	"https://app.banda.rocks/": "web",
	"https://zapstore.dev/apps/app.banda": "zapstore",
};

export type Download = { platform: string; version?: string };

export function downloadOf(href: string, file?: string): Download | undefined {
	const other = OTHERS[href];
	if (other) return { platform: other };
	if (!href.startsWith(RELEASES)) return undefined;
	const asset = /^\/download\/([^/]+)\/([^/?#]+)$/.exec(href.slice(RELEASES.length));
	if (!asset) return { platform: "github" };
	const [, version = "", name = ""] = asset;
	const platform = file?.split("/")[1] ?? /-(mac|win|linux|android)-/.exec(name)?.[1] ?? "github";
	return { platform, version };
}
