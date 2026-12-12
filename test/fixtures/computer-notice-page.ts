/**
 * The chat's computer notice on a page of its own, for a browser test to drive (test/computer-notice.browser.test.ts):
 * the daemon's state is what the test sets, each press of Start it waits until the test answers it, and every text the
 * line shows is noted with its time, so a line that came and went between two looks is still seen.
 */
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ComputerView } from "../../src/server/api.ts";
import { ComputerNotice } from "../../web/src/chat/ComputerNotice.tsx";
import { Refused } from "../../web/src/lib/refusals.ts";

type Computer = Pick<ComputerView, "state" | "problem">;

export function mount(first: Computer) {
	let set: (computer: Computer) => void = () => {};
	const presses: { answer: (view: ComputerView) => void; refuse: (error: unknown) => void }[] = [];
	const seen: { at: number; text: string }[] = [];
	function Page() {
		const [computer, setComputer] = useState(first);
		set = setComputer;
		return createElement(ComputerNotice, {
			computer,
			reachable: true,
			onStart: () => new Promise<ComputerView>((answer, refuse) => presses.push({ answer, refuse })),
		});
	}
	const host = document.createElement("div");
	host.dataset.drivenNotice = "";
	document.body.prepend(host);
	createRoot(host).render(createElement(Page));
	const status = () => host.querySelector("[role=status]");
	const note = () => {
		const text = status()?.textContent ?? "";
		if (seen.at(-1)?.text !== text) seen.push({ at: performance.now(), text });
	};
	new MutationObserver(note).observe(host, { subtree: true, childList: true, characterData: true });
	return {
		presses,
		seen,
		/** The daemon says `computer`, as its stream would; returns when it was said. */
		set: (computer: Computer) => {
			set(computer);
			return performance.now();
		},
		/** The oldest unanswered press comes back with the computer as `computer`. */
		answer: (computer: Computer) =>
			presses.shift()?.answer({ ...computer, box: "microvm", network: "guarded", browser: { state: "idle" } }),
		/** The oldest unanswered press is refused: in the daemon's words, or (`said` false) with none. */
		refuse: (message: string, status: number, said = true) =>
			presses.shift()?.refuse(new Refused(message, status, said)),
		line: () => status()?.textContent ?? "",
		alert: () => host.querySelector("[role=alert]")?.textContent ?? null,
		button: () => host.querySelector("button"),
	};
}
