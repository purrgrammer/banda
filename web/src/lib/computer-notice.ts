/**
 * The band's computer as the chat says it (DESIGN.md "The app": while the box starts, the chat says so): nothing while
 * it is up and its browser is not busy, else one notice in the owner's words, with how far a download is and the one
 * thing the owner can do. Settings shows the same state at length (`Computer`); this is its line where the owner is.
 * Pure: no DOM, so it is unit-tested.
 */
import type { ComputerView } from "../../../src/server/api.ts";
import { browserStatus } from "./browser-status.ts";

export type ComputerNotice = {
	/** What the computer is doing, one line: "Sancho's computer is starting…". */
	readonly title: string;
	/** Why, and what that means for the chat, when there is more to say. */
	readonly detail?: string;
	/** A download under way: bytes for the progress bar, and "x of y MB". */
	readonly download?: { readonly received: number; readonly total: number; readonly words: string };
	/** The one thing the owner can do: retry the browser, or read and act on the computer in Settings. */
	readonly action?: "retry" | "settings";
	/** Whether it is a fault (off, failed) rather than a wait. */
	readonly fault: boolean;
};

/**
 * Whether the computer can do what it is for now: open pages, run commands, keep files. Not known yet (the stream has
 * not said, or an older banda never does) counts as ready, so the app never says it is off when it may not be.
 */
export const computerReady = (computer: Pick<ComputerView, "state"> | undefined): boolean =>
	computer === undefined || computer.state === "up";

/**
 * The notice for `computer`, said of `who` ("Sancho"; "the band" in a group or the band's list), or undefined when
 * there is nothing to say.
 */
export function computerNotice(
	computer: Pick<ComputerView, "state" | "why" | "browser"> | undefined,
	who: string,
): ComputerNotice | undefined {
	if (computer === undefined) return undefined;
	const whose = `${who}'s`;
	const Whose = whose.charAt(0).toUpperCase() + whose.slice(1);
	const meanwhile = (until: string) =>
		`Until it ${until}, ${who} can talk, but can't open pages, run commands or keep files.`;
	switch (computer.state) {
		case "starting":
			return { title: `${Whose} computer is starting…`, fault: false };
		case "building":
			return {
				title: `${Whose} computer is being prepared…`,
				detail: `The first run takes several minutes. ${meanwhile("is ready")}`,
				fault: false,
			};
		case "offline":
			return {
				title: `${Whose} computer is off`,
				detail: [computer.why?.trim(), `${meanwhile("starts")} banda keeps trying.`]
					.filter((each) => each !== undefined && each !== "")
					.join("\n"),
				action: "settings",
				fault: true,
			};
		case "up":
			break;
		default: {
			const exhaustive: never = computer.state;
			return exhaustive;
		}
	}
	const { browser } = computer;
	if (browser.state === "preparing") {
		const { download } = browserStatus(computer, 0, false);
		return {
			title: download === undefined ? `${Whose} browser is starting…` : `Downloading ${whose} browser…`,
			...(download === undefined ? {} : { detail: "Once, on first use.", download }),
			fault: false,
		};
	}
	if (browser.state === "failed")
		return {
			title: `${Whose} browser isn't ready`,
			detail: browserStatus(computer, 0, false).detail,
			action: "retry",
			fault: true,
		};
	return undefined;
}
