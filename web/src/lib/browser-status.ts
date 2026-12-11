/**
 * The computer's browser as Settings shows it: what it is doing in words, how far its download is, how many pages run,
 * and whether the owner may prepare it (or retry). Pure: no DOM, so it is unit-tested.
 */
import type { ComputerView } from "../../../src/server/api.ts";

type Browser = ComputerView["browser"];

const PROBLEMS = {
	"download-unavailable": "The browser download is unavailable. Try again later.",
	"download-failed": "The browser download could not finish. Try again.",
	integrity: "The browser download could not be verified. Try again.",
	startup: "The browser could not start. Try again.",
} satisfies Record<Extract<Browser, { state: "failed" }>["problem"], string>;

function detailOf(browser: Browser): string {
	switch (browser.state) {
		case "unavailable":
			return "Not available on this computer.";
		case "idle":
			return "Prepared on first use, or prepare it now.";
		case "failed":
			return PROBLEMS[browser.problem];
		case "preparing":
			return browser.phase === "checking"
				? "Checking browser files…"
				: browser.phase === "starting"
					? "Starting the browser…"
					: "Downloading browser…";
		case "ready":
			return "Available when needed.";
		default: {
			const exhaustive: never = browser;
			return exhaustive;
		}
	}
}

export type BrowserStatus = {
	readonly detail: string;
	/** The download under way: bytes for the progress bar, and "x of y MB". */
	readonly download: { readonly received: number; readonly total: number; readonly words: string } | undefined;
	/** How many pages run, in words; none where the browser is not there to run any. */
	readonly pages: string | undefined;
	/** The button the owner may press: preparing runs only when asked, never on its own. */
	readonly action: "Prepare browser" | "Retry" | undefined;
};

/** The browser's row, for a computer `computer` with `running` pages open; `canPrepare` when Settings can ask. */
export function browserStatus(
	computer: Pick<ComputerView, "state" | "browser">,
	running: number,
	canPrepare: boolean,
): BrowserStatus {
	const { browser } = computer;
	const available = computer.state === "up";
	const downloading =
		available && browser.state === "preparing" && browser.phase === "downloading" ? browser : undefined;
	const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
	return {
		detail: available
			? detailOf(browser)
			: computer.state === "offline"
				? "Not available while the band's computer is off."
				: "Waiting for the band's computer to start.",
		download:
			downloading === undefined
				? undefined
				: {
						received: downloading.received,
						total: downloading.total,
						words: `${mb(downloading.received)} of ${mb(downloading.total)} MB`,
					},
		pages:
			!available || browser.state === "unavailable"
				? undefined
				: running === 0
					? "No browser pages running."
					: `${running} ${running === 1 ? "browser page" : "browser pages"} running.`,
		action:
			available && canPrepare && (browser.state === "idle" || browser.state === "failed")
				? browser.state === "failed"
					? "Retry"
					: "Prepare browser"
				: undefined,
	};
}
